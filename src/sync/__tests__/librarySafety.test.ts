import { lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Store } from '../../main/db'
import { DiskLibrary } from '../../main/library'
import { Notes } from '../../main/notes'
import { Service } from '../../main/service'
import { newGroup, newModule, readSpaces, type Space } from '../../shared/spaces'
import { SyncEngine } from '../engine'
import { MemoryTransport, type Pulled, type SyncMedia } from '../transport'

let dir: string
let now: number
let target: TestTransport
let devices: Device[]
let syncing: Device | null = null

class TestTransport extends MemoryTransport {
  refusePush = false
  hook: { device: Device; run: () => void } | null = null
  hide: Device | null = null
  override push(doc: string, update: Uint8Array): Promise<void> {
    if (this.refusePush) return Promise.reject(new Error('The storage is full.'))
    return super.push(doc, update)
  }
  override async getMedia(doc: string, hash: string): Promise<Uint8Array | null> {
    const data = await super.getMedia(doc, hash)
    const hook = this.hook
    if (hook && syncing === hook.device) {
      this.hook = null
      hook.run()
    }
    return data
  }
  override pull(doc: string, cursor: string | null): Promise<Pulled> {
    if (this.hide !== null && syncing === this.hide) return Promise.resolve({ updates: [], cursor })
    return super.pull(doc, cursor)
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
function put(d: Device, path: string, content: string | Uint8Array): void {
  const file = join(d.root, path)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, content)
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
      return lstatSync(join(d.root, path)).isDirectory() ? [`${path}/`, ...visit(path)] : [path]
    })
  return visit('').sort()
}
const sync = async (d: Device): Promise<boolean> => {
  syncing = d
  try {
    return (await d.engine.sync(target)).changed
  } finally {
    syncing = null
  }
}
const trySync = async (d: Device): Promise<void> => {
  try {
    await sync(d)
  } catch (e) {
    if ((e as Error).message !== 'The storage is full.') throw e
  }
}
async function settle(...list: Device[]): Promise<void> {
  for (let round = 0; round < 6; round++) for (const d of list) await sync(d)
}
const spaces = (d: Device): Record<string, Space> => readSpaces(d.service.settings().spaces)
const page = (...modules: Parameters<typeof newModule>[0][]): Space => ({ color: 'plain', pattern: 'none', groups: [{ ...newGroup('Things', modules.map((m) => newModule(m))), id: 'g' }] })
const renamesSpace = (d: Device, from: string, to: string): void => {
  const all = spaces(d)
  d.service.setSetting('spaces', Object.fromEntries(Object.entries(all).map(([path, space]): [string, Space] => [path === from ? to : path, space])))
  const favorites = d.service.settings().favoriteSpaces
  if (Array.isArray(favorites)) d.service.setSetting('favoriteSpaces', (favorites as string[]).map((path) => (path === from ? to : path)))
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'brainspace-library-safety-'))
  now = Date.UTC(2026, 11, 21)
  target = new TestTransport()
  devices = []
  syncing = null
})
afterEach(() => {
  vi.restoreAllMocks()
  for (const d of devices) d.store.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('a folder renamed or made on the downloading device during a download', () => {
  it('follows a rename made while a file downloads, with its space and favourite', async () => {
    const [a, b] = [device('a'), device('b')]
    mkdirSync(join(a.root, 'Math'), { recursive: true })
    put(a, 'Math/one.md', 'one')
    a.service.setSetting('spaces', { Math: page({ kind: 'note', path: 'Math/one.md' }, { kind: 'text', html: 'hello' }) })
    a.service.setSetting('favoriteSpaces', ['Math'])
    await settle(a, b)
    put(a, 'slides.pdf', new Uint8Array([1, 2, 3]))
    await sync(a)
    target.hook = {
      device: b,
      run: () => {
        rename(b, 'Math', 'Maths')
        renamesSpace(b, 'Math', 'Maths')
      }
    }
    await settle(b, a)
    for (const d of [a, b]) {
      expect(tree(d)).toEqual(['Maths/', 'Maths/one.md', 'slides.pdf'])
      expect(Object.keys(spaces(d))).toEqual(['Maths'])
      expect(spaces(d).Maths.groups[0].modules).toMatchObject([
        { kind: 'note', path: 'Maths/one.md' },
        { kind: 'text', html: 'hello' }
      ])
      expect(d.service.settings().favoriteSpaces).toEqual(['Maths'])
    }
    expect(a.trashed).toEqual([])
    expect(b.trashed).toEqual([])
  })

  it('keeps a folder and its space made on the downloading device during the download', async () => {
    const [a, b] = [device('a'), device('b')]
    await settle(a, b)
    put(a, 'slides.pdf', new Uint8Array([1, 2, 3]))
    await sync(a)
    target.hook = {
      device: b,
      run: () => {
        mkdirSync(join(b.root, 'New'), { recursive: true })
        put(b, 'New/inside.md', 'inside')
        b.service.setSetting('spaces', { ...spaces(b), New: page({ kind: 'note', path: 'New/inside.md' }) })
      }
    }
    await settle(b, a)
    for (const d of [a, b]) {
      expect(tree(d)).toEqual(['New/', 'New/inside.md', 'slides.pdf'])
      expect(Object.keys(spaces(d))).toEqual(['New'])
      expect(spaces(d).New.groups[0].modules).toMatchObject([{ kind: 'note', path: 'New/inside.md' }])
    }
    expect(a.trashed).toEqual([])
    expect(b.trashed).toEqual([])
  })

  it('puts a file that downloads inside the renamed folder, without bringing the old name back', async () => {
    const [a, b] = [device('a'), device('b')]
    mkdirSync(join(a.root, 'Math'), { recursive: true })
    put(a, 'Math/one.md', 'one')
    a.service.setSetting('spaces', { Math: page({ kind: 'note', path: 'Math/one.md' }) })
    a.service.setSetting('favoriteSpaces', ['Math'])
    await settle(a, b)
    put(a, 'Math/slides.pdf', new Uint8Array([1, 2, 3]))
    await sync(a)
    target.hook = {
      device: b,
      run: () => {
        rename(b, 'Math', 'Maths')
        renamesSpace(b, 'Math', 'Maths')
      }
    }
    await settle(b, a)
    for (const d of [a, b]) {
      expect(tree(d)).toEqual(['Maths/', 'Maths/one.md', 'Maths/slides.pdf'])
      expect(Object.keys(spaces(d))).toEqual(['Maths'])
      expect(spaces(d).Maths.groups[0].modules).toMatchObject([{ kind: 'note', path: 'Maths/one.md' }])
      expect(d.service.settings().favoriteSpaces).toEqual(['Maths'])
    }
    expect(a.trashed).toEqual([])
    expect(b.trashed).toEqual([])
  })
})

describe('linked folders', () => {
  it.skipIf(process.platform === 'win32')('does not sync through a link and keeps the real folder on the other device', async () => {
    const outside = join(dir, 'outside')
    mkdirSync(outside, { recursive: true })
    const [a, b] = [device('a'), device('b')]
    symlinkSync(outside, join(b.root, 'Uni'))
    put(a, 'Uni/one.md', 'one')
    put(a, 'Uni/two.md', 'two')
    await settle(a, b)
    await settle(b, a)
    expect(tree(a)).toEqual(['Uni/', 'Uni/one.md', 'Uni/two.md'])
    expect(tree(b)).toEqual(['Uni'])
    expect(a.trashed).toEqual([])
    expect(b.trashed).toEqual([])
    expect(readdirSync(outside)).toEqual([])
    expect(lstatSync(join(b.root, 'Uni')).isSymbolicLink()).toBe(true)
    expect(b.engine.libraryStatus().left.map((p) => p.path)).toContain('Uni')
  })

  it.skipIf(process.platform === 'win32')('keeps a synced folder on a when b replaces it with a link to its moved copy', async () => {
    const moved = join(dir, 'moved')
    mkdirSync(moved, { recursive: true })
    const [a, b] = [device('a'), device('b')]
    put(a, 'Uni/one.md', 'one')
    await settle(a, b)
    expect(tree(b)).toEqual(['Uni/', 'Uni/one.md'])
    renameSync(join(b.root, 'Uni'), join(moved, 'Uni'))
    symlinkSync(join(moved, 'Uni'), join(b.root, 'Uni'))
    await settle(a, b)
    await settle(b, a)
    expect(tree(a)).toEqual(['Uni/', 'Uni/one.md'])
    expect(tree(b)).toEqual(['Uni'])
    expect(a.trashed).toEqual([])
    expect(b.trashed).toEqual([])
    expect(lstatSync(join(b.root, 'Uni')).isSymbolicLink()).toBe(true)
    expect(readdirSync(join(moved, 'Uni'))).toEqual(['one.md'])
    expect(b.engine.libraryStatus().left.map((p) => p.path)).toContain('Uni')
  })
})

describe('an edit whose push failed, and a deletion on the other device', () => {
  it('keeps the edited note on both devices', async () => {
    const [a, b] = [device('a'), device('b')]
    put(a, 'note.md', 'one')
    await settle(a, b)
    put(a, 'note.md', 'ONE')
    target.refusePush = true
    await trySync(a)
    target.refusePush = false
    rmSync(join(b.root, 'note.md'))
    await sync(b)
    await settle(a, b)
    for (const d of [a, b]) {
      expect(tree(d)).toEqual(['note.md'])
      expect(text(d, 'note.md')).toBe('ONE')
    }
    expect(a.trashed).toEqual([])
    expect(b.trashed).toEqual([])
  })

  it('keeps the edited file on both devices', async () => {
    const [a, b] = [device('a'), device('b')]
    put(a, 'slides.pdf', new Uint8Array([1]))
    await settle(a, b)
    put(a, 'slides.pdf', new Uint8Array([2, 2]))
    target.refusePush = true
    await trySync(a)
    target.refusePush = false
    rmSync(join(b.root, 'slides.pdf'))
    await sync(b)
    await settle(a, b)
    for (const d of [a, b]) {
      expect(tree(d)).toEqual(['slides.pdf'])
      expect([...readFileSync(join(d.root, 'slides.pdf'))]).toEqual([2, 2])
    }
    expect(a.trashed).toEqual([])
    expect(b.trashed).toEqual([])
  })

  it('keeps the renamed note on both devices', async () => {
    const [a, b] = [device('a'), device('b')]
    put(a, 'note.md', 'one')
    await settle(a, b)
    rename(a, 'note.md', 'renamed.md')
    target.refusePush = true
    await trySync(a)
    target.refusePush = false
    rmSync(join(b.root, 'note.md'))
    await sync(b)
    await settle(a, b)
    for (const d of [a, b]) {
      expect(tree(d)).toEqual(['renamed.md'])
      expect(text(d, 'renamed.md')).toBe('one')
    }
    expect(a.trashed).toEqual([])
    expect(b.trashed).toEqual([])
  })

  it('keeps both copies of a note two devices made before their first sync, in either id order', async () => {
    for (const [run, first] of [
      ['1', 'a'],
      ['2', 'b']
    ] as const) {
      target = new TestTransport()
      const a = device(`a${run}`)
      const b = device(`b${run}`)
      const small = first === 'a' ? a : b
      let n = 0
      vi.spyOn(crypto, 'randomUUID').mockImplementation(() => {
        n += 1
        const tail = String(n).padStart(12, '0')
        return syncing === small ? `00000000-0000-4000-8000-${tail}` : `ffffffff-ffff-4fff-8fff-${tail}`
      })
      put(a, 'note.md', 'one')
      put(b, 'note.md', 'one')
      put(a, 'note.md', 'from a')
      target.refusePush = true
      await trySync(a)
      target.refusePush = false
      await sync(b)
      target.hide = a
      await sync(a)
      target.hide = null
      await settle(a, b)
      for (const d of [a, b]) {
        const files = tree(d)
        expect(files).toHaveLength(2)
        expect(files).toContain('note.md')
        expect(files.map((p) => text(d, p)).sort()).toEqual(['from a', 'one'])
      }
      expect(a.trashed).toEqual([])
      expect(b.trashed).toEqual([])
      vi.restoreAllMocks()
    }
  })

  it('keeps an edit of a copy that the other device joined with its own meanwhile, in either id order', async () => {
    for (const first of ['a', 'b']) {
      target = new TestTransport()
      const a = device(`a-${first}`)
      const b = device(`b-${first}`)
      const small = first === 'a' ? a : b
      let n = 0
      vi.spyOn(crypto, 'randomUUID').mockImplementation(() => `${syncing === small ? '0' : 'f'}0000000-0000-4000-8000-${String(++n).padStart(12, '0')}`)
      put(a, 'note.md', 'old')
      put(b, 'note.md', 'old')
      await sync(a)
      target.hide = b
      await sync(b)
      target.hide = a
      put(a, 'note.md', 'edited')
      target.refusePush = true
      await trySync(a)
      target.refusePush = false
      target.hide = null
      await sync(b)
      await settle(a, b)
      expect(tree(a)).toEqual(tree(b))
      for (const d of [a, b]) expect(tree(d).map((path) => text(d, path))).toContain('edited')
      vi.restoreAllMocks()
    }
  })

  it('keeps an edit that only one of two targets has when the other one brings the deletion', async () => {
    const [a, b] = [device('a'), device('b')]
    const second = new MemoryTransport()
    put(a, 'note.md', 'one')
    await settle(a, b)
    for (const d of [a, b]) await d.engine.sync(second, 'second')
    put(a, 'note.md', 'ONE')
    await sync(a)
    rmSync(join(b.root, 'note.md'))
    await b.engine.sync(second, 'second')
    await a.engine.sync(second, 'second')
    await settle(a, b)
    for (const d of [a, b]) expect(text(d, 'note.md')).toBe('ONE')
    expect(a.trashed).toEqual([])
  })
})

describe('a note saved as a new file', () => {
  it('stays the same note when its folder is renamed before the next sync', async () => {
    const [a, b] = [device('a'), device('b')]
    put(a, 'Math/Algebra/note.md', 'one')
    await settle(a, b)
    put(b, 'Math/Algebra/new.md', 'ONE')
    rename(b, 'Math/Algebra/new.md', 'Math/Algebra/note.md')
    rename(b, 'Math', 'Maths')
    await settle(b, a)
    for (const d of [a, b]) {
      expect(tree(d)).toEqual(['Maths/', 'Maths/Algebra/', 'Maths/Algebra/note.md'])
      expect(text(d, 'Maths/Algebra/note.md')).toBe('ONE')
      expect(d.trashed).toEqual([])
    }
  })
})

describe('a file that could not be written', () => {
  it('arrives with a later sync', async () => {
    const [a, b] = [device('a'), device('b')]
    put(a, 'slides.pdf', new Uint8Array([1]))
    await sync(a)
    const write = vi.spyOn(b.library, 'write').mockImplementation(() => {
      throw new Error('no space left')
    })
    await sync(b)
    expect(b.engine.libraryStatus().left).toEqual([{ path: 'slides.pdf', reason: 'no space left' }])
    write.mockRestore()
    await sync(b)
    expect(tree(b)).toEqual(['slides.pdf'])
    expect(b.engine.libraryStatus().left).toEqual([])
  })
})

describe('a deletion after the edit was pushed', () => {
  it('removes the note on a when b deletes it after a pushed edit', async () => {
    const [a, b] = [device('a'), device('b')]
    put(a, 'note.md', 'one')
    await settle(a, b)
    put(a, 'note.md', 'ONE')
    await sync(a)
    await sync(b)
    rmSync(join(b.root, 'note.md'))
    await sync(b)
    await settle(a, b)
    expect(tree(a)).toEqual([])
    expect(tree(b)).toEqual([])
    expect(a.trashed).toEqual(['note.md'])
    expect(b.trashed).toEqual([])
  })

  it('removes the note on a when b deletes it after an edit that first failed to push', async () => {
    const [a, b] = [device('a'), device('b')]
    put(a, 'note.md', 'one')
    await settle(a, b)
    put(a, 'note.md', 'ONE')
    target.refusePush = true
    await trySync(a)
    target.refusePush = false
    await sync(a)
    await sync(b)
    rmSync(join(b.root, 'note.md'))
    await sync(b)
    await settle(a, b)
    expect(tree(a)).toEqual([])
    expect(tree(b)).toEqual([])
    expect(a.trashed).toEqual(['note.md'])
    expect(b.trashed).toEqual([])
  })
})
