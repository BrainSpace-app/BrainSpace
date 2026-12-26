import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CALENDAR_SETTING, readCalendarEvents, type CalendarEvent } from '../../shared/calendar'
import { shownExam, type ExamModule } from '../../shared/exam'
import { findFolder } from '../../shared/folders'
import { readSpaces, type Space } from '../../shared/spaces'
import { Store } from '../db'
import { writeDeckFile } from '../deckFile'
import { MediaStore } from '../media'
import { Notes } from '../notes'
import { PdfAnnotations } from '../pdfAnnotations'
import { Service } from '../service'
import { applySpaceFile, packFolder, readSpaceFile } from '../spaceFile'

let dir: string
interface Side {
  store: Store
  service: Service
  notes: Notes
  media: MediaStore
}
const side = (name: string): Side => {
  const store = new Store(join(dir, `${name}.db`))
  return {
    store,
    service: new Service(store),
    notes: new Notes(join(dir, `${name}-notes`)),
    media: new MediaStore(join(dir, `${name}-media`))
  }
}
let a: Side
let b: Side

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'brainspace-space-file-'))
  a = side('a')
  b = side('b')
})
afterEach(() => {
  a.store.close()
  b.store.close()
  rmSync(dir, { recursive: true, force: true })
})

/** A space "Italian" with a deck, a note, a file, a picture module and an empty folder. */
function build(): { deckId: number } {
  a.notes.createFolder('', 'Italian')
  a.notes.createFolder('Italian', 'Week 1')
  a.notes.createFolder('Italian', 'Empty')
  a.notes.createNote('Italian/Week 1', 'Verbs')
  a.notes.write('Italian/Week 1/Verbs.md', '# Verbs\nessere')
  writeFileSync(a.notes.absolute('Italian/Week 1/Slides.pdf'), 'pdf bytes')
  writeFileSync(a.notes.absolute('Italian/.hidden'), 'secret')
  const deck = a.service.createDeck('Verbs').id
  a.service.addCard({ deckId: deck, front: 'essere', back: 'to be', tags: 'verb' })
  a.service.moveDeckToFolder(deck, 'Italian/Week 1', a.notes.tree())
  const picture = a.media.saveImage('map.png', new Uint8Array([1, 2, 3]))
  const space: Space = {
    color: 'mint',
    pattern: 'grid',
    icon: 'Languages',
    groups: [
      {
        id: 'g',
        title: 'Lessons',
        collapsed: false,
        modules: [
          { id: 'm1', kind: 'deck', deckId: deck, w: 1, collapsed: false },
          { id: 'm2', kind: 'note', path: 'Italian/Week 1/Verbs.md', w: 2, collapsed: false },
          { id: 'm3', kind: 'file', path: 'Italian/Week 1/Slides.pdf', w: 1, collapsed: true },
          { id: 'm4', kind: 'image', image: picture, size: 'large', w: 2, collapsed: false },
          { id: 'm5', kind: 'text', html: '<p>hi</p>', w: 2, collapsed: false },
          { id: 'm6', kind: 'folder', path: 'Other/Elsewhere', w: 2, collapsed: false }
        ]
      }
    ]
  }
  a.service.setSetting('spaces', { Italian: space })
  return { deckId: deck }
}

/** Where the zip's directory lists the entry. */
function centralEntry(zip: Uint8Array, name: string): number {
  const bytes = Buffer.from(zip.buffer, zip.byteOffset, zip.length)
  for (let at = bytes.indexOf('PK\x01\x02', 0, 'latin1'); at >= 0; at = bytes.indexOf('PK\x01\x02', at + 4, 'latin1')) {
    if (bytes.toString('utf8', at + 46, at + 46 + bytes.readUInt16LE(at + 28)) === name) return at
  }
  throw new Error(`${name} is not in the zip`)
}

/** The zip with another size for the entry in its directory. */
function claimSize(zip: Uint8Array, name: string, size: number, field: 'packed' | 'unpacked' = 'unpacked'): Uint8Array {
  new DataView(zip.buffer, zip.byteOffset).setUint32(centralEntry(zip, name) + (field === 'packed' ? 20 : 24), size, true)
  return zip
}

describe('packing and unpacking a space', () => {
  it('packs a deck filed in the folder of the images, and keeps that folder in the window', () => {
    a.notes.createFolder('Italian', 'attachments')
    const deck = a.service.createDeck('Verbs').id
    a.service.moveDeckToFolder(deck, 'Italian/attachments', a.notes.tree())
    a.notes.createNote('Italian', 'Intro')
    a.notes.saveImage('Italian/Intro.md', 'image/png', new Uint8Array([1]))
    const attachments = (): unknown => findFolder(a.notes.treeWithoutImageFolders(a.service.foldersInUse()), 'Italian/attachments')
    expect(packFolder({ service: a.service, media: a.media, notes: a.notes, root: 'Italian', app: 'test' }).manifest.decks).toBe(1)
    expect(attachments()).toBeDefined()

    a.service.moveDeckToFolder(deck, null, a.notes.tree())
    expect(attachments()).toBeUndefined()

    a.service.setSetting('spaces', { 'Italian/attachments': { color: 'mint', pattern: 'grid', groups: [] } })
    expect(attachments()).toBeDefined()
  })

  it('moves a space with its decks, notes, files, empty folders, pictures and page to another install', async () => {
    build()
    const { bytes, manifest } = packFolder({ ...a, root: 'Italian', app: '1.2.3', now: () => 5 })
    expect(manifest).toMatchObject({ kind: 'space', name: 'Italian', decks: 1, notes: 1, files: 1, app: '1.2.3', exportedAt: 5 })

    const result = await applySpaceFile({ file: readSpaceFile(bytes), into: 'Courses', ...b })
    expect(result).toMatchObject({ folder: 'Courses/Italian', isSpace: true, cards: 1, skipped: [] })
    expect(b.notes.read('Courses/Italian/Week 1/Verbs.md')).toBe('# Verbs\nessere')
    expect(readFileSync(b.notes.absolute('Courses/Italian/Week 1/Slides.pdf'), 'utf8')).toBe('pdf bytes')
    expect(() => b.notes.read('Courses/Italian/.hidden')).toThrow()
    expect(b.notes.tree().length).toBe(1)
    const empty = b.notes.absolute('Courses/Italian/Empty')
    expect(readdirSync(empty)).toEqual([])

    const deck = b.service.decks().find((d) => d.name === 'Verbs')!
    expect(deck.folderPath).toBe('Courses/Italian/Week 1')
    expect(b.service.searchCards('essere', deck.id, 5)).toHaveLength(1)

    const space = readSpaces(b.service.settings().spaces)['Courses/Italian']
    expect(space).toMatchObject({ color: 'mint', pattern: 'grid', icon: 'Languages' })
    const modules = space.groups[0].modules
    expect(modules.map((m) => m.kind)).toEqual(['deck', 'note', 'file', 'image', 'text'])
    expect(modules[0]).toMatchObject({ deckId: deck.id })
    expect(modules[1]).toMatchObject({ path: 'Courses/Italian/Week 1/Verbs.md', w: 2 })
    expect(modules[2]).toMatchObject({ path: 'Courses/Italian/Week 1/Slides.pdf', collapsed: true })
    const image = modules[3] as { image: string | null }
    expect(image.image).toBeTruthy()
    expect(readFileSync(b.media.path(image.image!)!)).toEqual(Buffer.from([1, 2, 3]))
  })

  it('leaves out what is only for the user in a shared space, but packs that folder when it is chosen itself', () => {
    build()
    a.notes.createFolder('Italian', 'Private')
    a.notes.createNote('Italian/Private', 'Diary')
    writeFileSync(a.notes.absolute('Italian/Private/Exam.pdf'), 'mine too')
    new PdfAnnotations(a.notes).add('Italian/Private/Exam.pdf', { page: 1, kind: 'highlight', color: 'yellow', rects: [{ x: 0, y: 0, w: 1, h: 0.1 }], quote: '', comment: 'mine' })
    const kept = a.service.createDeck('Kept').id
    a.service.moveDeckToFolder(kept, 'Italian/Private', a.notes.tree())
    const spaces = readSpaces(a.service.settings().spaces)
    spaces.Italian.groups[0].modules.push(
      { id: 'p1', kind: 'note', path: 'Italian/Private/Diary.md', w: 1, collapsed: false },
      { id: 'p2', kind: 'deck', deckId: kept, w: 1, collapsed: false }
    )
    spaces.Italian.groups[0].modules.push({ id: 'p3', kind: 'text', html: 'SECRET widget', w: 1, collapsed: false, private: true })
    spaces.Italian.groups.push({ id: 'gp', title: 'SECRET group', collapsed: false, private: true, modules: [{ id: 'p4', kind: 'text', html: 'SECRET inside', w: 1, collapsed: false }] })
    a.service.setSetting('spaces', { ...spaces, 'Italian/Private': { ...spaces.Italian, groups: [] } })
    expect(packFolder({ ...a, root: 'Italian', app: '' }).manifest).toMatchObject({ decks: 2, notes: 2, files: 2 })

    a.service.setSetting('sharedSpaces', { 's-00000000': 'Italian' })
    const { bytes, manifest } = packFolder({ ...a, root: 'Italian', app: '' })
    expect(manifest).toMatchObject({ decks: 1, notes: 1, files: 1 })
    const zip = unzipSync(bytes)
    expect(Object.keys(zip).filter((name) => name.includes('Private'))).toEqual([])
    for (const name of ['dirs.json', 'spaces.json', 'decks.json']) expect(strFromU8(zip[name])).not.toMatch(/Private|SECRET/)
    expect(zip['annotations.json']).toBeUndefined()

    expect(packFolder({ ...a, root: 'Italian/Private', app: '' }).manifest).toMatchObject({ decks: 1, notes: 1, files: 1 })
  })

  it('imports twice side by side, the second under a free name', async () => {
    build()
    const { bytes } = packFolder({ ...a, root: 'Italian', app: '' })
    await applySpaceFile({ file: readSpaceFile(bytes), into: '', ...b })
    const again = await applySpaceFile({ file: readSpaceFile(bytes), into: '', ...b })
    expect(again.folder).toBe('Italian 2')
    expect(again.stayed).toBe(1)
    const deck = b.service.decks().find((d) => d.name === 'Verbs')!
    expect(deck.folderPath).toBe('Italian/Week 1')
    expect(readSpaces(b.service.settings().spaces)['Italian 2'].groups[0].modules[0]).toMatchObject({ kind: 'deck', deckId: deck.id })
    b.service.undoChange(again.undoToken!)
    expect(b.service.decks().find((d) => d.id === deck.id)?.folderPath).toBe('Italian/Week 1')
    expect(Object.keys(readSpaces(b.service.settings().spaces))).toEqual(['Italian'])
  })

  it('takes back many decks, their folders and the page with one undo, and nothing that changed since', async () => {
    build()
    for (let i = 0; i < 52; i++) a.service.moveDeckToFolder(a.service.createDeck(`Deck ${i}`).id, 'Italian/Week 1', a.notes.tree())
    const { bytes } = packFolder({ ...a, root: 'Italian', app: '' })
    const before = b.service.decks().map((d) => d.name)
    const result = await applySpaceFile({ file: readSpaceFile(bytes), into: '', ...b })
    expect(result.deckIds).toHaveLength(53)

    b.notes.createFolder('', 'Mine')
    const mine = b.service.createDeck('Mine').id
    b.service.moveDeckToFolder(mine, 'Mine', b.notes.tree())
    const spaces = readSpaces(b.service.settings().spaces)
    b.service.setSetting('spaces', { ...spaces, Mine: spaces.Italian })

    b.service.undoChange(result.undoToken!)
    expect(b.service.decks().map((d) => d.name).sort()).toEqual([...before, 'Mine'].sort())
    expect(b.service.settings().deckFolders).toEqual({ [mine]: 'Mine' })
    expect(Object.keys(readSpaces(b.service.settings().spaces))).toEqual(['Mine'])
  })

  it('brings the pages of spaces inside the folder, of a space and of a plain folder', async () => {
    const { deckId } = build()
    const page: Space = { color: 'sun', pattern: 'dots', groups: [{ id: 'g', title: 'Week', collapsed: false, modules: [
      { id: 'd', kind: 'deck', deckId, w: 1, collapsed: false },
      { id: 'n', kind: 'note', path: 'Italian/Week 1/Verbs.md', w: 1, collapsed: false }
    ] }] }
    const spaces = readSpaces(a.service.settings().spaces)
    a.service.setSetting('spaces', { ...spaces, 'Italian/Week 1': page, Other: page })
    const inSpace = await applySpaceFile({ file: readSpaceFile(packFolder({ ...a, root: 'Italian', app: '' }).bytes), into: 'Uni', ...b })
    expect(inSpace.isSpace).toBe(true)
    const here = readSpaces(b.service.settings().spaces)
    expect(Object.keys(here).sort()).toEqual(['Uni/Italian', 'Uni/Italian/Week 1'])
    expect(here['Uni/Italian/Week 1']).toMatchObject({ color: 'sun', groups: [{ modules: [{ deckId: inSpace.deckIds[0] }, { path: 'Uni/Italian/Week 1/Verbs.md' }] }] })

    a.service.setSetting('spaces', { 'Italian/Week 1': page })
    const { bytes, manifest } = packFolder({ ...a, root: 'Italian', app: '' })
    expect(manifest.kind).toBe('folder')
    const inFolder = await applySpaceFile({ file: readSpaceFile(bytes), into: 'Plain', ...b })
    expect(inFolder.isSpace).toBe(false)
    expect(Object.keys(readSpaces(b.service.settings().spaces))).toContain('Plain/Italian/Week 1')
  })

  it('keeps the modules at their decks when a deck of the file is left out', async () => {
    const { deckId } = build()
    const first = a.service.createDeck('Adverbs').id
    a.service.moveDeckToFolder(first, 'Italian', a.notes.tree())
    const zip = unzipSync(packFolder({ ...a, root: 'Italian', app: '' }).bytes)
    const listed = JSON.parse(strFromU8(zip['decks.json'])) as { file: string; folder: string }[]
    const left = listed.findIndex((d) => d.folder === '')
    listed[left].folder = '../up'
    const result = await applySpaceFile({ file: readSpaceFile(zipSync({ ...zip, 'decks.json': strToU8(JSON.stringify(listed)) })), into: '', ...b })
    expect(result.deckIds).toHaveLength(1)
    const modules = readSpaces(b.service.settings().spaces).Italian.groups[0].modules
    expect(a.service.decks().find((d) => d.id === deckId)?.name).toBe('Verbs')
    expect(modules.find((m) => m.kind === 'deck')).toMatchObject({ deckId: b.service.decks().find((d) => d.name === 'Verbs')!.id })
  })

  it('gives folders and files with names that are not allowed here a safe one, everywhere the same', async () => {
    const manifest = { format: 'brainspace-space', version: 1, compatible: 1, name: 'Aux', path: 'Old/Aux' }
    const deck = a.service.createDeck('Verbs').id
    const chip = (path: string): string => `<span data-pdf-ref="pdf:${path}#page=1">p. 1</span>`
    a.service.addCard({ deckId: deck, front: chip('Old/Aux/What?/S:1.pdf'), back: 'essere', tags: '' })
    const module = (id: string, kind: string, path: string): object => ({ id, kind, path, w: 1, collapsed: false })
    const page = { color: 'sky', pattern: 'dots', groups: [{ id: 'g', title: '', collapsed: false, modules: [module('f', 'folder', 'What?'), module('n', 'note', 'What?/etc./con.md'), module('x', 'note', 'Gone.md')] }] }
    const bytes = zipSync({
      'manifest.json': strToU8(JSON.stringify(manifest)),
      'dirs.json': strToU8(JSON.stringify(['What?', 'What-', 'What?/etc.', 'nul'])),
      'decks.json': strToU8(JSON.stringify([{ file: 'decks/0.bsdeck', folder: 'What?/etc.' }])),
      'decks/0.bsdeck': writeDeckFile(a.service.packDeck(a.media, deck, { progress: true }, '')),
      'spaces.json': strToU8(JSON.stringify([{ folder: '', space: page }, { folder: 'What?', space: page }])),
      'files/What?/etc./con.md': strToU8('con'),
      'files/What?/S:1.pdf': strToU8('pdf'),
      'files/What?/links.md': strToU8('[[con]] [[Old/Aux/What?/etc./con]] [[pdf:Old/Aux/What?/S:1.pdf#page=1]]'),
      'files/What?/a:b.txt': strToU8('1'),
      'files/What?/a*b.txt': strToU8('2'),
      'files/What?/a-b.txt': strToU8('3'),
      'files/What?/A-B.txt': strToU8('4'),
      'files/What-/ok.txt': strToU8('ok')
    })
    const result = await applySpaceFile({ file: readSpaceFile(bytes), into: '', ...b })
    expect(result).toMatchObject({ folder: 'Aux-', skipped: [] })
    const read = (path: string): string => readFileSync(b.notes.absolute(path), 'utf8')
    expect(read('Aux-/What-/ok.txt')).toBe('ok')
    expect(read('Aux-/What- 2/etc/con-.md')).toBe('con')
    expect(readdirSync(b.notes.absolute('Aux-')).sort()).toEqual(['What-', 'What- 2', 'nul-'])
    expect(read('Aux-/What- 2/a-b.txt')).toBe('3')
    const copies = readdirSync(b.notes.absolute('Aux-/What- 2')).filter((n) => n.endsWith('.txt'))
    expect(copies.map((n) => read(`Aux-/What- 2/${n}`)).sort()).toEqual(['1', '2', '3', '4'])
    expect(read('Aux-/What- 2/links.md')).toBe('[[con-]] [[Aux-/What- 2/etc/con-]] [[pdf:Aux-/What- 2/S-1.pdf#page=1]]')
    expect(b.service.searchCards('essere', null, 5)[0].front).toBe(chip('Aux-/What- 2/S-1.pdf'))
    expect(b.service.decks().find((d) => d.name === 'Verbs')?.folderPath).toBe('Aux-/What- 2/etc')
    const spaces = readSpaces(b.service.settings().spaces)
    expect(Object.keys(spaces).sort()).toEqual(['Aux-', 'Aux-/What- 2'])
    expect(spaces['Aux-'].groups[0].modules.map((m) => ('path' in m ? m.path : ''))).toEqual(['Aux-/What- 2', 'Aux-/What- 2/etc/con-.md'])
  })

  it('brings what was marked in PDFs, and points the references of the import, and only those, at the PDFs here', async () => {
    const pdf = 'Uni/Math/Slides.pdf'
    mkdirSync(a.notes.absolute('Uni/Math'), { recursive: true })
    writeFileSync(a.notes.absolute(pdf), 'pdf')
    const mark = new PdfAnnotations(a.notes).add(pdf, { page: 2, kind: 'highlight', color: 'green', rects: [{ x: 0, y: 0, w: 1, h: 0.1 }], quote: 'q', comment: 'c' })
    const link = (path: string): string => `[[pdf:${path}#page=2&ann=${mark.id}|p. 2]]`
    const chip = (path: string): string => `<span data-pdf-ref="pdf:${path}#page=2&amp;ann=${mark.id}">p. 2</span>`
    writeFileSync(a.notes.absolute('Uni/Why.md'), 'why')
    writeFileSync(a.notes.absolute('Uni/Note.md'), `${link(pdf)} ${link('Other/Slides.pdf')} [[Why]] [[Uni/Why]]`)
    const deck = a.service.createDeck('Math').id
    a.service.addCard({ deckId: deck, front: chip(pdf), back: 'shared', tags: '' })
    a.service.moveDeckToFolder(deck, 'Uni', a.notes.tree())

    b.notes.createFolder('', 'Uni')
    b.notes.createNote('', 'Mine')
    b.notes.write('Mine.md', link(pdf))
    const mine = b.service.createDeck('Mine').id
    b.service.addCard({ deckId: mine, front: chip(pdf), back: 'mine', tags: '' })

    const bytes = packFolder({ ...a, root: 'Uni', app: '' }).bytes
    const result = await applySpaceFile({ file: readSpaceFile(bytes), into: '', ...b })
    expect(result).toMatchObject({ folder: 'Uni 2', skipped: [] })
    const here = 'Uni 2/Math/Slides.pdf'
    expect(new PdfAnnotations(b.notes).list(here)).toEqual([mark])
    expect(b.notes.read('Uni 2/Note.md')).toBe(`${link(here)} ${link('Other/Slides.pdf')} [[Why]] [[Uni 2/Why]]`)
    expect(b.notes.read('Mine.md')).toBe(link(pdf))
    const front = (back: string): string => b.service.searchCards(back, null, 5)[0].front
    expect(front('shared')).toBe(chip(here))
    expect(front('mine')).toBe(chip(pdf))

    // the cards are here already now, so a second import leaves their references alone
    await applySpaceFile({ file: readSpaceFile(bytes), into: '', ...b })
    expect(front('shared')).toBe(chip(here))
    expect(b.notes.read('Uni 3/Note.md')).toContain(link('Uni 3/Math/Slides.pdf'))
  })

  it('leaves out annotations that are not whole', () => {
    const manifest = strToU8(JSON.stringify({ format: 'brainspace-space', version: 1, compatible: 1, name: 'X' }))
    const good = { id: 'a', page: 1, kind: 'note', color: 'blue', rects: [], quote: '', comment: 'c', createdAt: 1, updatedAt: 1 }
    const list = [{ pdf: 'a.pdf', annotations: [good, null, { ...good, comment: 5 }, { ...good, rects: [null] }] }, { pdf: '../b.pdf', annotations: [good] }]
    const file = readSpaceFile(zipSync({ 'manifest.json': manifest, 'annotations.json': strToU8(JSON.stringify(list)) }))
    expect(file.annotations).toEqual([{ pdf: 'a.pdf', annotations: [good] }])
    expect(file.skipped).toEqual(['annotations of a.pdf', 'annotations of ../b.pdf'])
  })

  it('packs a plain folder without a page, and refuses the notes folder itself or a missing folder', async () => {
    a.notes.createFolder('', 'Plain')
    a.notes.createNote('Plain', 'One')
    const { bytes, manifest } = packFolder({ ...a, root: 'Plain', app: '' })
    expect(manifest.kind).toBe('folder')
    const result = await applySpaceFile({ file: readSpaceFile(bytes), into: '', ...b })
    expect(result).toMatchObject({ isSpace: false, folder: 'Plain' })
    expect(() => packFolder({ ...a, root: '', app: '' })).toThrow('notes folder itself')
    expect(() => packFolder({ ...a, root: 'Ghost', app: '' })).toThrow('no folder')
  })

  it('refuses what is not a space file, a newer one, and leaves out unsafe paths', async () => {
    expect(() => readSpaceFile(new Uint8Array([1, 2, 3]))).toThrow('not a zip')
    expect(() => readSpaceFile(zipSync({ 'a.txt': strToU8('x') }))).toThrow('manifest.json is missing')
    expect(() => readSpaceFile(zipSync({ 'manifest.json': strToU8('{"format":"other"}') }))).toThrow('not a BrainSpace space file')
    expect(() => readSpaceFile(zipSync({ 'manifest.json': strToU8(JSON.stringify({ format: 'brainspace-space', version: 9, compatible: 9 })) }))).toThrow('newer BrainSpace')
    const hostile = zipSync({
      'manifest.json': strToU8(JSON.stringify({ format: 'brainspace-space', version: 1, compatible: 1, name: '../Evil' })),
      'files/../escape.txt': strToU8('x'),
      'files/ok.txt': strToU8('fine'),
      'dirs.json': strToU8(JSON.stringify(['../up', 'good']))
    })
    const parsed = readSpaceFile(hostile)
    expect([...parsed.files.keys()]).toEqual(['ok.txt'])
    expect(parsed.dirs).toEqual(['good'])
    expect(parsed.skipped.length).toBe(2)
    const result = await applySpaceFile({ file: parsed, into: '', ...b })
    expect(result.folder).toBe('-Evil')
    expect(readFileSync(b.notes.absolute('-Evil/ok.txt'), 'utf8')).toBe('fine')
  })

  it('leaves out a picture it cannot save, and says so', async () => {
    build()
    const file = readSpaceFile(packFolder({ ...a, root: 'Italian', app: '' }).bytes)
    const [name, data] = [...file.media][0]
    const page = JSON.stringify(file.spaces).replaceAll(name, 'photo.heic')
    const result = await applySpaceFile({ file: { ...file, spaces: JSON.parse(page) as typeof file.spaces, media: new Map([['photo.heic', data]]) }, into: '', ...b })
    expect(result.skipped).toEqual([expect.stringContaining('photo.heic')])
    const modules = readSpaces(b.service.settings().spaces).Italian.groups[0].modules
    expect(modules.find((m) => m.kind === 'image')).toMatchObject({ image: null })
  })

  it('takes back what it made when the import fails', async () => {
    build()
    const { bytes } = packFolder({ ...a, root: 'Italian', app: '' })
    const decks = b.service.decks().map((d) => d.name)
    const setSetting = b.service.setSetting.bind(b.service)
    vi.spyOn(b.service, 'setSetting').mockImplementation((key, value) => {
      if (key === 'spaces' && Object.keys(value as object).length) throw new Error('disk full')
      setSetting(key, value)
    })
    await expect(applySpaceFile({ file: readSpaceFile(bytes), into: '', ...b })).rejects.toThrow('disk full')
    expect(b.notes.tree()).toEqual([])
    expect(b.service.decks().map((d) => d.name)).toEqual(decks)
    expect(b.service.settings().deckFolders).toEqual({})
  })

  it('refuses a file that unpacks to too much, by itself or with its deck files, before it unpacks it', () => {
    const manifest = strToU8(JSON.stringify({ format: 'brainspace-space', version: 1, compatible: 1, name: 'Big' }))
    const gigabyte = 1024 ** 3
    const big = (entry: string, size: number, field?: 'packed'): Uint8Array => claimSize(zipSync({ 'manifest.json': manifest, [entry]: strToU8('x') }), entry, size, field)
    expect(() => readSpaceFile(big('files/zeros.bin', 3 * gigabyte))).toThrow('too large to import')
    expect(() => readSpaceFile(big('files/zeros.bin', 3 * gigabyte, 'packed'))).toThrow('too large to import')
    expect(() => readSpaceFile(big('dirs.json', 60 * 1024 ** 2))).toThrow('dirs.json is too large')

    const deck = claimSize(zipSync({ 'media/a.png': strToU8('x') }), 'media/a.png', 1.5 * gigabyte)
    const decks = (count: number): Uint8Array => {
      const names = Array.from({ length: count }, (_, i) => `decks/${i}.bsdeck`)
      return zipSync({ 'manifest.json': manifest, 'decks.json': strToU8(JSON.stringify(names.map((file) => ({ file, folder: '' })))), ...Object.fromEntries(names.map((n) => [n, deck])) })
    }
    expect(readSpaceFile(decks(1)).decks).toHaveLength(1)
    expect(() => readSpaceFile(decks(2))).toThrow('too large to import')
  })

  it('does not unpack entries it does not know', () => {
    const zip = zipSync({ 'manifest.json': strToU8(JSON.stringify({ format: 'brainspace-space', version: 1, compatible: 1, name: 'New' })), 'future/x.bin': strToU8('x') })
    // an unknown way of packing fails when it is unpacked
    const at = centralEntry(zip, 'future/x.bin')
    new DataView(zip.buffer, zip.byteOffset).setUint16(at + 10, 99, true)
    expect(readSpaceFile(zip).manifest.name).toBe('New')
  })

  it('refuses to export more entries than a zip can list', () => {
    build()
    const entries = Object.keys(unzipSync(packFolder({ ...a, root: 'Italian', app: '' }).bytes)).length
    expect(() => packFolder({ ...a, root: 'Italian', app: '', maxEntries: entries })).not.toThrow()
    expect(() => packFolder({ ...a, root: 'Italian', app: '', maxEntries: entries - 1 })).toThrow('too many files')
  })

  it('keeps going past a deck that cannot be read', async () => {
    build()
    const { bytes } = packFolder({ ...a, root: 'Italian', app: '' })
    const zip = readSpaceFile(bytes)
    zip.decks[0].bytes = new Uint8Array([9, 9, 9])
    const result = await applySpaceFile({ file: zip, into: '', ...b })
    expect(result.deckIds).toEqual([])
    expect(result.skipped.join(' ')).toContain('decks/0.bsdeck')
    expect(b.notes.read('Italian/Week 1/Verbs.md')).toContain('essere')
    const space = readSpaces(b.service.settings().spaces).Italian
    expect(space.groups[0].modules.map((m) => m.kind)).not.toContain('deck')
  })

  describe('the exams of a space', () => {
    const exam = (id: string, title: string, date: string, time: string | null, room: string, space: string | null): CalendarEvent => ({ id, kind: 'exam', title, date, time, room, space })
    const calendarOf = (side: Side): CalendarEvent[] => readCalendarEvents(side.service.settings()[CALENDAR_SETTING])
    const examsIn = (side: Side, space: string): CalendarEvent[] => calendarOf(side).filter((e) => e.kind === 'exam' && e.space === space)
    const widgets = (side: Side, space: string): ExamModule[] => readSpaces(side.service.settings().spaces)[space].groups.flatMap((g) => g.modules).filter((m): m is ExamModule => m.kind === 'exam')
    const shownBy = (side: Side, space: string, m: ExamModule) => shownExam(m, space, calendarOf(side), '2099-01-01')

    function buildExams(path: string): void {
      a.notes.createFolder('', 'Uni')
      a.notes.createFolder('Uni', 'Math')
      const page: Space = {
        color: 'sky',
        pattern: 'dots',
        groups: [
          {
            id: 'g',
            title: 'Exams',
            collapsed: false,
            modules: [
              { id: 'w1', kind: 'exam', title: 'Midterm', date: null, eventId: 'e1', w: 2, collapsed: false },
              { id: 'w2', kind: 'exam', title: 'Final', date: '2099-02-01', w: 2, collapsed: false }
            ]
          }
        ]
      }
      a.service.setSetting('spaces', { [path]: page })
      a.service.setSetting(CALENDAR_SETTING, [
        exam('e1', 'Midterm', '2099-01-10', '09:00', 'A1', path),
        exam('exam-w2', 'Final', '2099-02-01', null, '', path),
        exam('e3', 'Oral', '2099-03-01', '14:30', 'B2', path),
        exam('e4', 'Elsewhere', '2099-04-01', null, '', 'Other'),
        { id: 'l1', kind: 'lecture', title: 'Lecture', date: '2099-01-05', time: '10:00', minutes: 90, room: 'H1', repeat: null, space: path }
      ])
    }

    const expectAllBack = (side: Side, space: string, ids: string[]): void => {
      const events = examsIn(side, space)
      expect(events.map((e) => [e.title, e.date, e.time, 'room' in e && e.room]).sort()).toEqual(
        [['Final', '2099-02-01', null, ''], ['Midterm', '2099-01-10', '09:00', 'A1'], ['Oral', '2099-03-01', '14:30', 'B2']].sort()
      )
      expect(events.some((e) => ids.includes(e.id))).toBe(false)
      expect(calendarOf(side).some((e) => e.kind === 'lecture' && e.space === space)).toBe(false)
      const [midterm, final] = widgets(side, space)
      expect([midterm.date, final.date]).toEqual([null, null])
      for (const widget of [midterm, final]) expect(shownBy(side, space, widget)).toMatchObject({ inCalendar: true, event: { title: widget.title } })
      expect(midterm.eventId).toBe(events.find((e) => e.title === 'Midterm')!.id)
      expect(final.eventId).toBe(events.find((e) => e.title === 'Final')!.id)
    }

    it('go with a nested space into a folder of another name, in the calendar and at their widgets', async () => {
      buildExams('Uni/Math')
      const { bytes } = packFolder({ ...a, root: 'Uni/Math', app: '' })
      await applySpaceFile({ file: readSpaceFile(bytes), into: 'Courses', ...b })
      expectAllBack(b, 'Courses/Math', ['e1', 'exam-w2', 'e3'])
      expect(calendarOf(b).filter((e) => e.space === 'Other')).toEqual([])

      const nested = packFolder({ ...a, root: 'Uni', app: '' })
      b.service.setSetting(CALENDAR_SETTING, [])
      const second = await applySpaceFile({ file: readSpaceFile(nested.bytes), into: 'Deep/Down', ...b })
      expectAllBack(b, `${second.folder}/Math`, ['e1', 'exam-w2', 'e3'])
    })

    it('are new events with their own ids when the file comes back into the app it came from', async () => {
      buildExams('Uni/Math')
      const before = calendarOf(a)
      const { bytes } = packFolder({ ...a, root: 'Uni/Math', app: '' })
      const result = await applySpaceFile({ file: readSpaceFile(bytes), into: 'Copy', ...a })
      expectAllBack(a, 'Copy/Math', ['e1', 'exam-w2', 'e3'])
      expect(calendarOf(a).filter((e) => before.some((o) => o.id === e.id))).toEqual(before)
      expect(examsIn(a, 'Uni/Math')).toHaveLength(3)
      const original = widgets(a, 'Uni/Math')
      expect(original.map((m) => shownBy(a, 'Uni/Math', m)!.event.id)).toEqual(['e1', 'exam-w2'])
      const imported = widgets(a, 'Copy/Math')
      expect(imported.map((m) => m.id)).toEqual(original.map((m) => m.id))
      expect(new Set(imported.map((m) => shownBy(a, 'Copy/Math', m)!.event.id)).size).toBe(2)

      a.service.undoChange(result.undoToken!)
      expect(calendarOf(a)).toEqual(before)
    })

    it('are not added again for the same space, title, date and time', async () => {
      buildExams('Uni/Math')
      const { bytes } = packFolder({ ...a, root: 'Uni/Math', app: '' })
      await applySpaceFile({ file: readSpaceFile(bytes), into: 'Courses', ...b })
      rmSync(b.notes.absolute('Courses/Math'), { recursive: true })
      await applySpaceFile({ file: readSpaceFile(bytes), into: 'Courses', ...b })
      expectAllBack(b, 'Courses/Math', [])
    })

    it('still import from older files without exams, and with a widget that only has a date', async () => {
      buildExams('Uni/Math')
      const zip = unzipSync(packFolder({ ...a, root: 'Uni/Math', app: '' }).bytes)
      const listed = JSON.parse(strFromU8(zip['spaces.json'])) as { folder: string; space: { groups: { modules: object[] }[] }; exams?: unknown }[]
      delete listed[0].exams
      listed[0].space.groups[0].modules = [{ id: 'w2', kind: 'exam', title: 'Final', date: '2099-02-01', w: 2, collapsed: false }]
      const old = zipSync({ ...zip, 'spaces.json': strToU8(JSON.stringify(listed)) })
      await applySpaceFile({ file: readSpaceFile(old), into: 'Courses', ...b })
      expect(calendarOf(b)).toEqual([])
      expect(widgets(b, 'Courses/Math')).toMatchObject([{ id: 'w2', date: '2099-02-01' }])
      expect(shownBy(b, 'Courses/Math', widgets(b, 'Courses/Math')[0])).toMatchObject({ inCalendar: false })
    })
  })
})
