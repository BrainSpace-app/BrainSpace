import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { ImportResult } from '../../shared/api'
import { writeDeckFile } from '../deckFile'
import { Store } from '../db'
import { importFromStream, importIntoFolder } from '../importInto'
import { MediaStore } from '../media'
import { Notes } from '../notes'
import { Service } from '../service'
import { packFolder } from '../spaceFile'

let dir: string
let service: Service
let notes: Notes
let media: MediaStore
let stores: Store[] = []
const openService = (name: string): Service => {
  const store = new Store(join(dir, name))
  stores.push(store)
  return new Service(store)
}
const noAnki = (): Promise<never> => Promise.reject(new Error('no anki here'))

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'brainspace-import-into-'))
  service = openService('test.db')
  notes = new Notes(join(dir, 'notes'))
  media = new MediaStore(join(dir, 'media'))
})
afterEach(() => {
  for (const store of stores) store.close()
  stores = []
  rmSync(dir, { recursive: true, force: true })
})

let made = 0
const deckFile = (): string => {
  const other = openService(`other${++made}.db`)
  const deck = other.createDeck('Nouns').id
  other.addCard({ deckId: deck, front: 'casa', back: 'house', tags: '' })
  const path = join(dir, `nouns${made}.bsdeck`)
  writeFileSync(path, writeDeckFile(other.packDeck(media, deck, { progress: false }, '1')))
  return path
}

it('puts the deck of a deck file in the folder, and at the top level when there is none', async () => {
  notes.createFolder('', 'Italian')
  const into = await importIntoFolder({ path: deckFile(), into: 'Italian', service, media, notes, importAnki: noAnki })
  expect(into).toMatchObject({ kind: 'deck', name: 'Nouns', into: 'Italian', cards: 1 })
  expect(service.decks().find((d) => d.name === 'Nouns')?.folderPath).toBe('Italian')
  service.undoChange(into.undoToken!)
  expect(service.decks().some((d) => d.name === 'Nouns')).toBe(false)
  await importIntoFolder({ path: deckFile(), into: '', service, media, notes, importAnki: noAnki })
  expect(service.decks().find((d) => d.name === 'Nouns')?.folderPath).toBeNull()
})

it('leaves a deck that is here already in its folder, and undo does not move it either', async () => {
  for (const folder of ['Italian', 'Other']) notes.createFolder('', folder)
  const path = deckFile()
  const first = await importIntoFolder({ path, into: 'Italian', service, media, notes, importAnki: noAnki })
  const folderOf = (): string | null | undefined => service.decks().find((d) => d.id === first.deckIds[0])?.folderPath
  const again = await importIntoFolder({ path, into: 'Other', service, media, notes, importAnki: noAnki })
  expect(again).toMatchObject({ deckIds: first.deckIds, stayed: 1, cards: 0 })
  expect(folderOf()).toBe('Italian')
  service.undoChange(again.undoToken!)
  expect(folderOf()).toBe('Italian')
})

it('makes a folder of a space file, and files the decks an Anki package makes', async () => {
  const other = { service: openService('o.db'), notes: new Notes(join(dir, 'o-notes')), media: new MediaStore(join(dir, 'o-media')) }
  other.notes.createFolder('', 'Course')
  other.notes.createNote('Course', 'Intro')
  const { bytes } = packFolder({ ...other, root: 'Course', app: '' })
  const file = join(dir, 'course.bsspace')
  writeFileSync(file, bytes)
  const made = await importIntoFolder({ path: file, into: 'Uni', service, media, notes, importAnki: noAnki })
  expect(made).toMatchObject({ kind: 'space', folder: 'Uni/Course' })
  expect(notes.read('Uni/Course/Intro.md')).toBe('')

  const apkg = join(dir, 'cards.apkg')
  writeFileSync(apkg, 'x')
  const importAnki = (): Promise<{ added: number; updated: number; duplicates: number; skipped: number; decksCreated: number }> => {
    const id = service.createDeck('From Anki').id
    service.addCard({ deckId: id, front: 'q', back: 'a', tags: '' })
    return Promise.resolve({ added: 1, updated: 0, duplicates: 0, skipped: 0, decksCreated: 1 })
  }
  const anki = await importIntoFolder({ path: apkg, into: 'Uni', service, media, notes, importAnki })
  expect(anki).toMatchObject({ kind: 'anki', cards: 1 })
  expect(service.decks().find((d) => d.name === 'From Anki')?.folderPath).toBe('Uni')
})

it('keeps the hierarchy of an Anki package, also with the same deck name in two places', async () => {
  const apkg = join(dir, 'uni.apkg')
  writeFileSync(apkg, 'x')
  notes.createFolder('', 'Semester 1')
  const importAnki = (): Promise<ImportResult> => {
    for (const name of ['Uni::Math::Week 1', 'Uni::Physics::Week 1']) service.addCard({ deckId: service.createDeck(name).id, front: name, back: 'a', tags: '' })
    return Promise.resolve({ added: 2, updated: 0, duplicates: 0, skipped: 0, decksCreated: 5 })
  }
  await importIntoFolder({ path: apkg, into: 'Semester 1', service, media, notes, importAnki })
  await service.foldersFromSubdecks(notes)
  const folders = service.decks().flatMap((d) => (d.name.startsWith('Week 1') ? [d.folderPath] : []))
  expect(folders.sort()).toEqual(['Semester 1/Uni/Math', 'Semester 1/Uni/Physics'])
})

it('imports a file that arrives as a stream, and refuses other kinds', async () => {
  const stream = Readable.from([Buffer.from(deckFileBytes())])
  const result = await importFromStream({ name: 'dropped.bsdeck', into: '', body: stream, service, media, notes, importAnki: noAnki })
  expect(result).toMatchObject({ kind: 'deck', name: 'Nouns' })
  await expect(importFromStream({ name: 'notes.txt', into: '', body: Readable.from([Buffer.from('x')]), service, media, notes, importAnki: noAnki })).rejects.toThrow('cannot import')
  await expect(importIntoFolder({ path: join(dir, 'x.pdf'), into: '', service, media, notes, importAnki: noAnki })).rejects.toThrow('cannot import')
})

function deckFileBytes(): Uint8Array {
  const path = deckFile()
  return new Uint8Array(readFileSync(path))
}
