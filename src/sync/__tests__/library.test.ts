import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import * as Y from 'yjs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Store } from '../../main/db'
import { DiskLibrary } from '../../main/library'
import { Notes } from '../../main/notes'
import { PdfAnnotations } from '../../main/pdfAnnotations'
import { Service } from '../../main/service'
import { newGroup, newModule, readSpaces, type Space } from '../../shared/spaces'
import { SyncEngine, unwrapUpdate, USER_DOC } from '../engine'
import { MemoryTransport, type SyncMedia } from '../transport'

let dir: string
let now: number
let target: CountingTransport
let devices: Device[]

class CountingTransport extends MemoryTransport {
  puts = 0
  refuse = false
  override putMedia(doc: string, hash: string, data: Uint8Array): Promise<void> {
    if (this.refuse) return Promise.reject(new Error('The storage is full.'))
    this.puts++
    return super.putMedia(doc, hash, data)
  }
}

interface Device {
  root: string
  store: Store
  service: Service
  notes: Notes
  library: DiskLibrary
  engine: SyncEngine
  media: Map<string, Uint8Array>
  trashed: string[]
}

function device(name: string, root = join(dir, name)): Device {
  mkdirSync(root, { recursive: true })
  const store = new Store(join(dir, `${name}.db`))
  const service = new Service(store, () => now)
  const media = new Map<string, Uint8Array>()
  const images: SyncMedia = { has: (n) => media.has(n), read: (n) => media.get(n) ?? null, write: (n, data) => void media.set(n, data) }
  const trashed: string[] = []
  const d = { root, store, service, media, trashed, notes: new Notes(root) } as Device
  const bin = join(dir, `${name}-trash`)
  mkdirSync(bin)
  d.library = new DiskLibrary({
    service,
    notes: () => d.notes,
    trash: (file) => {
      trashed.push(file.slice(d.root.length + 1))
      renameSync(file, join(bin, `${trashed.length}-${basename(file)}`))
      return Promise.resolve()
    }
  })
  d.engine = new SyncEngine({ store, device: name, clock: () => now, media: images, library: d.library })
  devices.push(d)
  return d
}

let edits = 0
function put(d: Device, path: string, text: string | Uint8Array): void {
  const file = join(d.root, path)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, text)
  const at = new Date(1_700_000_000_000 + ++edits * 1000)
  utimesSync(file, at, at)
}
const text = (d: Device, path: string): string => readFileSync(join(d.root, path), 'utf8')
const rename = (d: Device, from: string, to: string): void => renameSync(join(d.root, from), join(d.root, to))
const tree = (d: Device): string[] => {
  const visit = (folder: string): string[] =>
    readdirSync(join(d.root, folder)).flatMap((name) => {
      if (name.startsWith('.')) return []
      const path = folder ? `${folder}/${name}` : name
      return statSync(join(d.root, path)).isDirectory() ? [`${path}/`, ...visit(path)] : [path]
    })
  return visit('').sort()
}
const sync = async (d: Device): Promise<boolean> => (await d.engine.sync(target)).changed
async function settle(...list: Device[]): Promise<void> {
  for (let round = 0; round < 4; round++) for (const d of list) await sync(d)
}
const spaces = (d: Device): Record<string, Space> => readSpaces(d.service.settings().spaces)
const folderOf = (d: Device, deck: string): string | null => d.service.decks().find((x) => x.name === deck)!.folderPath ?? null
const deckId = (d: Device, deck: string): number => d.service.decks().find((x) => x.name === deck)!.id
const page = (...modules: Parameters<typeof newModule>[0][]): Space => ({ color: 'plain', pattern: 'none', groups: [{ ...newGroup('Things', modules.map((m) => newModule(m))), id: 'g' }] })
const annotations = (d: Device): PdfAnnotations => new PdfAnnotations(d.notes)
const highlight = { page: 1, kind: 'highlight', color: 'yellow', rects: [], quote: 'quote', comment: 'mine' } as const

async function quiet(...list: Device[]): Promise<void> {
  const before = [...target.docs.values()].flat().length
  for (const d of list) expect(await sync(d)).toBe(false)
  expect([...target.docs.values()].flat()).toHaveLength(before)
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'brainspace-library-'))
  now = Date.UTC(2026, 11, 21)
  target = new CountingTransport()
  devices = []
})
afterEach(() => {
  for (const d of devices) d.store.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('folders and spaces', () => {
  it('arrive with the decks in them and their pages, and follow a rename', async () => {
    const [a, b] = [device('a'), device('b')]
    mkdirSync(join(a.root, 'Semester/Math'), { recursive: true })
    a.service.createDeck('Analysis')
    a.service.moveDeckToFolder(deckId(a, 'Analysis'), 'Semester/Math', a.notes.tree())
    a.service.setFolderOptions('Semester', { newPerDay: 5, reviewsPerDay: null })
    a.media.set('pic.png', new Uint8Array([1, 2]))
    a.service.setSetting('spaces', { Semester: page({ kind: 'deck', deckId: deckId(a, 'Analysis') }, { kind: 'folder', path: 'Semester/Math' }, { kind: 'image', image: 'pic.png', size: 'small' }) })
    a.service.setSetting('favoriteSpaces', ['Semester'])
    a.service.setSetting('calendar', [{ id: 'e', title: 'Exam', date: '2027-02-01', space: 'Semester', kind: 'exam', time: null, room: '' }])
    b.service.createDeck('Something else')
    await settle(a, b)

    expect(tree(b)).toEqual(['Semester/', 'Semester/Math/'])
    expect(folderOf(b, 'Analysis')).toBe('Semester/Math')
    expect(b.service.getFolderOptions('Semester').newPerDay).toBe(5)
    expect(b.service.settings().favoriteSpaces).toEqual(['Semester'])
    expect(b.service.settings().calendar).toMatchObject([{ id: 'e', space: 'Semester' }])
    expect(spaces(b).Semester.groups[0].modules).toMatchObject([{ kind: 'deck', deckId: deckId(b, 'Analysis') }, { kind: 'folder', path: 'Semester/Math' }, { kind: 'image', image: 'pic.png' }])
    expect(b.media.get('pic.png')).toEqual(new Uint8Array([1, 2]))
    await quiet(a, b)

    rename(b, 'Semester', 'Winter')
    await settle(b, a)
    expect(tree(a)).toEqual(['Winter/', 'Winter/Math/'])
    for (const d of [a, b]) {
      expect(folderOf(d, 'Analysis')).toBe('Winter/Math')
      expect(Object.keys(spaces(d))).toEqual(['Winter'])
      expect(spaces(d).Winter.groups[0].modules[1]).toMatchObject({ path: 'Winter/Math' })
      expect(d.service.settings().calendar).toMatchObject([{ space: 'Winter' }])
    }
    await quiet(a, b)
  })

  it('of two devices become one at the first sync, without losing any', async () => {
    const [a, b] = [device('a'), device('b')]
    for (const [d, own] of [[a, 'OnlyA'], [b, 'OnlyB']] as const) {
      mkdirSync(join(d.root, 'Math'))
      mkdirSync(join(d.root, own))
      d.service.createDeck(own)
      d.service.moveDeckToFolder(deckId(d, own), 'Math', d.notes.tree())
      d.service.setSetting('spaces', { Math: page({ kind: 'text', html: own }, { kind: 'stats' }), [own]: page({ kind: 'stats' }) })
    }
    await settle(a, b)
    for (const d of [a, b]) {
      expect(tree(d)).toEqual(['Math/', 'OnlyA/', 'OnlyB/'])
      expect([folderOf(d, 'OnlyA'), folderOf(d, 'OnlyB')]).toEqual(['Math', 'Math'])
      expect(Object.keys(spaces(d)).sort()).toEqual(['Math', 'OnlyA', 'OnlyB'])
      const modules = spaces(d).Math.groups.flatMap((g) => g.modules)
      expect(modules.map((m) => (m.kind === 'text' ? m.html : m.kind))).toEqual(['OnlyA', 'stats', 'OnlyB'])
    }
    await quiet(a, b)
  })

  it('keep changes to different modules of one page', async () => {
    const [a, b] = [device('a'), device('b')]
    mkdirSync(join(a.root, 'Math'))
    a.service.setSetting('spaces', { Math: page({ kind: 'text', html: 'one' }, { kind: 'text', html: 'two' }) })
    await settle(a, b)
    const edit = (d: Device, index: number, html: string): void => {
      const all = spaces(d)
      Object.assign(all.Math.groups[0].modules[index], { html })
      d.service.setSetting('spaces', all)
    }
    edit(a, 0, 'ONE')
    edit(b, 1, 'TWO')
    await settle(a, b)
    for (const d of [a, b]) expect(spaces(d).Math.groups[0].modules).toMatchObject([{ html: 'ONE' }, { html: 'TWO' }])
  })

  it('go when they are deleted, and a deck that was in one stays', async () => {
    const [a, b] = [device('a'), device('b')]
    mkdirSync(join(a.root, 'Math'))
    a.service.createDeck('Analysis')
    a.service.moveDeckToFolder(deckId(a, 'Analysis'), 'Math', a.notes.tree())
    a.service.setSetting('spaces', { Math: page({ kind: 'stats' }) })
    await settle(a, b)
    rmSync(join(a.root, 'Math'), { recursive: true })
    a.service.relocateDeckFolders('Math', null)
    a.service.setSetting('spaces', {})
    await settle(a, b)
    expect(tree(b)).toEqual([])
    expect(folderOf(b, 'Analysis')).toBeNull()
    expect(spaces(b)).toEqual({})
    await quiet(a, b)
  })

  it('merge when both devices make the same one at the same time', async () => {
    const [a, b] = [device('a'), device('b')]
    await settle(a, b)
    put(a, 'New/a.md', 'a')
    put(b, 'New/b.md', 'b')
    const push = target.push.bind(target)
    const held: [string, Uint8Array][] = []
    target.push = (doc, update) => Promise.resolve(void held.push([doc, update]))
    await sync(a)
    await sync(b)
    target.push = push
    for (const [doc, update] of held) await push(doc, update)
    await settle(a, b)
    for (const d of [a, b]) expect(tree(d)).toEqual(['New/', 'New/a.md', 'New/b.md'])
    await quiet(a, b)
  })
})

describe('notes and files', () => {
  it('arrive, and follow changes, renames and moves made outside the app', async () => {
    const [a, b] = [device('a'), device('b')]
    put(a, 'Math/Intro.md', '# Intro\n')
    put(a, 'Math/slides.pdf', new Uint8Array([1, 2, 3]))
    annotations(a).add('Math/slides.pdf', { ...highlight, rects: [] })
    await settle(a, b)
    expect(tree(b)).toEqual(['Math/', 'Math/Intro.md', 'Math/slides.pdf'])
    expect(text(b, 'Math/Intro.md')).toBe('# Intro\n')
    expect(annotations(b).list('Math/slides.pdf')).toMatchObject([{ comment: 'mine' }])
    await quiet(a, b)

    put(b, 'Math/Intro.md', '# Intro\nmore\n')
    mkdirSync(join(b.root, 'Archive'))
    rename(b, 'Math/slides.pdf', 'Archive/old.pdf')
    const { puts } = target
    await settle(b, a)
    expect(tree(a)).toEqual(['Archive/', 'Archive/old.pdf', 'Math/', 'Math/Intro.md'])
    expect(text(a, 'Math/Intro.md')).toBe('# Intro\nmore\n')
    for (const d of [a, b]) {
      expect(annotations(d).list('Archive/old.pdf')).toMatchObject([{ comment: 'mine' }])
      expect(annotations(d).list('Math/slides.pdf')).toEqual([])
    }
    expect(target.puts).toBe(puts)
    expect(a.trashed).toEqual([])
    await quiet(a, b)
  })

  it('merge different passages, and keep both versions of the same one', async () => {
    const [a, b] = [device('a'), device('b')]
    put(a, 'N.md', 'one\ntwo\nthree\n')
    await settle(a, b)
    put(a, 'N.md', 'ONE\ntwo\nthree\n')
    put(b, 'N.md', 'one\ntwo\nTHREE\n')
    await settle(a, b)
    for (const d of [a, b]) expect(text(d, 'N.md')).toBe('ONE\ntwo\nTHREE\n')

    put(a, 'N.md', 'ONE\nfrom a\nTHREE\n')
    put(b, 'N.md', 'ONE\nfrom b\nTHREE\n')
    await settle(a, b)
    for (const d of [a, b]) {
      expect(tree(d)).toEqual(['N (conflict 2026-12-21).md', 'N.md'])
      expect(text(d, 'N.md')).toBe('ONE\nfrom a\nTHREE\n')
      expect(text(d, 'N (conflict 2026-12-21).md')).toBe('ONE\nfrom b\nTHREE\n')
    }
    await quiet(a, b)
  })

  it('keep both versions of a file changed on two devices', async () => {
    const [a, b] = [device('a'), device('b')]
    put(a, 'f.pdf', new Uint8Array([1]))
    await settle(a, b)
    put(a, 'f.pdf', new Uint8Array([2, 2]))
    put(b, 'f.pdf', new Uint8Array([3, 3, 3]))
    await settle(a, b)
    for (const d of [a, b]) {
      expect(tree(d)).toEqual(['f (conflict 2026-12-21).pdf', 'f.pdf'])
      expect(readFileSync(join(d.root, 'f.pdf'))).toHaveLength(2)
      expect(readFileSync(join(d.root, 'f (conflict 2026-12-21).pdf'))).toHaveLength(3)
    }
  })

  it('go to the Trash when another device deleted them, as one folder, and a change beats that', async () => {
    const [a, b] = [device('a'), device('b')]
    for (const path of ['Gone/1.md', 'Gone/2.md', 'Kept/3.md', 'Kept/4.md', '5.md']) put(a, path, path)
    await settle(a, b)
    rmSync(join(a.root, 'Gone'), { recursive: true })
    rmSync(join(a.root, 'Kept'), { recursive: true })
    put(b, 'Kept/3.md', 'edited meanwhile')
    await settle(a, b)
    expect(b.trashed.sort()).toEqual(['Gone', 'Kept/4.md'])
    for (const d of [a, b]) {
      expect(tree(d)).toEqual(['5.md', 'Kept/', 'Kept/3.md'])
      expect(text(d, 'Kept/3.md')).toBe('edited meanwhile')
    }
    await quiet(a, b)
  })

  it('are not deleted elsewhere when the notes folder is missing or suddenly empty', async () => {
    const [a, b] = [device('a'), device('b')]
    for (let n = 1; n <= 6; n++) put(a, `${n}.md`, `${n}`)
    await settle(a, b)
    rename(a, '', '../a-away')
    await settle(a, b)
    expect(a.engine.libraryStatus().missing).toBe(true)
    expect(existsSync(a.root)).toBe(false)
    expect(tree(b)).toHaveLength(6)
    mkdirSync(a.root)
    await settle(a, b)
    expect(tree(a)).toEqual(tree(b))
    expect(tree(b)).toHaveLength(6)
    expect(a.engine.libraryStatus().missing).toBe(false)
  })

  it('are not deleted elsewhere when the app makes the missing folder again, however few there are', async () => {
    const [a, b] = [device('a'), device('b')]
    put(a, 'Math/one.md', 'one')
    await settle(a, b)
    rename(a, '', '../a-away')
    a.notes.tree()
    await settle(a, b)
    expect(b.trashed).toEqual([])
    expect(tree(a)).toEqual(['Math/', 'Math/one.md'])
  })

  it('follow a rename right after the first sync made the notes folder', async () => {
    const [a, b] = [device('a'), device('b')]
    rmSync(b.root, { recursive: true })
    put(a, 'Math/one.md', 'one')
    await sync(a)
    await sync(b)
    rename(b, 'Math', 'Maths')
    await settle(b, a)
    for (const d of [a, b]) expect(tree(d)).toEqual(['Maths/', 'Maths/one.md'])
  })

  it('are all in the new folder when another notes folder is chosen, with their highlights', async () => {
    const [a, b] = [device('a'), device('b')]
    put(a, 'Math/f.pdf', new Uint8Array([1]))
    annotations(a).add('Math/f.pdf', { ...highlight, rects: [] })
    a.service.setSetting('spaces', { Math: page({ kind: 'file', path: 'Math/f.pdf' }) })
    await settle(a, b)
    b.root = join(dir, 'b-other')
    b.notes = new Notes(b.root)
    put(b, 'Own.md', 'own')
    await settle(b, a)
    for (const d of [a, b]) {
      expect(tree(d)).toEqual(['Math/', 'Math/f.pdf', 'Own.md'])
      expect(annotations(d).list('Math/f.pdf')).toHaveLength(1)
      expect(spaces(d).Math.groups[0].modules).toMatchObject([{ kind: 'file', path: 'Math/f.pdf' }])
    }
  })

  it('stay one when another tool syncs the same folder', async () => {
    const shared = join(dir, 'shared')
    const [a, b] = [device('a', shared), device('b', shared)]
    put(a, 'Math/Intro.md', 'hello')
    await settle(a, b)
    put(b, 'Math/Intro.md', 'hello\nagain')
    rename(b, 'Math', 'Maths')
    await settle(a, b)
    expect(tree(a)).toEqual(['Maths/', 'Maths/Intro.md'])
    expect(text(a, 'Maths/Intro.md')).toBe('hello\nagain')
    expect([...a.trashed, ...b.trashed]).toEqual([])
    await quiet(a, b)
  })

  it('stay on the device when the switch is off, while folders are synced', async () => {
    const [a, b] = [device('a'), device('b')]
    a.service.setSetting('syncFiles', false)
    put(a, 'Math/Intro.md', 'hello')
    put(b, 'Bio/Cells.md', 'cells')
    await settle(a, b)
    expect(tree(a)).toEqual(['Bio/', 'Math/', 'Math/Intro.md'])
    expect(tree(b)).toEqual(['Bio/', 'Bio/Cells.md', 'Math/'])
    rmSync(join(b.root, 'Math'), { recursive: true })
    await settle(b, a)
    expect(tree(b)).toEqual(['Bio/', 'Bio/Cells.md'])
    expect(tree(a)).toEqual(['Bio/', 'Math/', 'Math/Intro.md'])
    await quiet(a, b)
    a.service.setSetting('syncFiles', true)
    await settle(a, b)
    expect(tree(a)).toEqual(['Bio/', 'Bio/Cells.md', 'Math/', 'Math/Intro.md'])
    expect(tree(b)).toEqual(tree(a))
  })

  it('swap their names', async () => {
    const [a, b] = [device('a'), device('b')]
    put(a, 'x/1.md', 'one')
    put(a, 'y/2.md', 'two')
    await settle(a, b)
    rename(a, 'x', 'z')
    await sync(a)
    rename(a, 'y', 'x')
    await sync(a)
    rename(a, 'z', 'y')
    await settle(a, b)
    expect(tree(b)).toEqual(['x/', 'x/2.md', 'y/', 'y/1.md'])
    expect(tree(a)).toEqual(tree(b))
    expect(b.trashed).toEqual([])
  })

  it('that are too large or cannot be sent are named, and the cards sync all the same', async () => {
    const [a, b] = [device('a'), device('b')]
    put(a, 'long.md', 'x'.repeat(2 * 1024 * 1024 + 1))
    put(a, 'f.pdf', new Uint8Array([1]))
    a.service.createDeck('Analysis')
    target.refuse = true
    await settle(a, b)
    expect(a.engine.libraryStatus().left).toEqual([
      { path: 'long.md', reason: 'larger than 2 MB' },
      { path: 'f.pdf', reason: 'The storage is full.' }
    ])
    expect(b.service.decks().map((d) => d.name)).toContain('Analysis')
    expect(tree(b)).toEqual([])
    target.refuse = false
    await settle(a, b)
    expect(tree(b)).toEqual(['f.pdf'])
  })

  it('that grew too large after they were synced are left alone', async () => {
    const [a, b] = [device('a'), device('b')]
    put(a, 'N.md', 'short')
    await settle(a, b)
    put(a, 'N.md', 'x'.repeat(2 * 1024 * 1024 + 1))
    rmSync(join(b.root, 'N.md'))
    await settle(a, b)
    expect(text(a, 'N.md')).toHaveLength(2 * 1024 * 1024 + 1)
    expect(a.trashed).toEqual([])
  })

  it('never leave the notes folder, whatever a document says', async () => {
    const [a, b] = [device('a'), device('b')]
    await settle(a, b)
    const doc = new Y.Doc()
    for (const update of target.docs.get(USER_DOC)!) Y.applyUpdate(doc, unwrapUpdate(update).update)
    for (const [i, name] of ['../out.md', '..', '.hidden.md', 'a/b.md', 'a\\b.md'].entries()) {
      const entry = new Y.Map<unknown>()
      doc.getMap('files').set(`bad-${i}`, entry)
      for (const [key, value] of Object.entries({ kind: 'note', name, parent: '', text: new Y.Text('x') })) entry.set(key, value)
    }
    await target.push(USER_DOC, Y.encodeStateAsUpdate(doc))
    await settle(a, b)
    expect(readdirSync(b.root)).toEqual([])
    expect(existsSync(join(dir, 'out.md'))).toBe(false)
  })

  it('are the same everywhere after many random changes on three devices', async () => {
    let seed = 42
    const random = (n: number): number => Math.floor(((seed = (seed * 48271) % 2147483647) / 2147483647) * n)
    const all = [device('a'), device('b'), device('c')]
    for (let step = 0; step < 150; step++) {
      const d = all[random(3)]
      const paths = tree(d)
      const pick = paths[random(paths.length)]?.replace(/\/$/, '')
      const folder = paths.filter((p) => p.endsWith('/'))[random(4)] ?? ''
      const action = random(5)
      const to = `${folder}${'pqrstuv'[random(7)]}${step}`
      if (action === 0 || !pick) put(d, `${folder}n${random(4)}.md`, `line ${step}\n`)
      else if (action === 1) mkdirSync(join(d.root, to))
      else if (action === 2 && !to.startsWith(`${pick}/`)) rename(d, pick, pick.endsWith('.md') ? `${to}.md` : to)
      else if (action === 3 && random(3) === 0) rmSync(join(d.root, pick), { recursive: true })
      else if (pick.endsWith('.md')) put(d, pick, `${text(d, pick)}line ${step}\n`)
      if (random(2)) await sync(all[random(3)])
    }
    await settle(...all)
    const contents = (d: Device): string[][] => tree(d).map((p) => (p.endsWith('/') ? [p] : [p, text(d, p)]))
    expect(contents(all[1])).toEqual(contents(all[0]))
    expect(contents(all[2])).toEqual(contents(all[0]))
    expect(tree(all[0]).length).toBeGreaterThan(5)
    await quiet(...all)
  })
})
