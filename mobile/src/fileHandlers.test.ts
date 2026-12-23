import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sqlite3InitModule, { type Sqlite3Static } from '@sqlite.org/sqlite-wasm'
import Database from 'better-sqlite3'
import { strToU8, zipSync } from 'fflate'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { DeckFileChoices, DeckFilePreview, DeckFileResult, DeckFileInfo, ImportProgress, ImportResult } from '../../src/shared/api'
import { Store } from '../../src/main/db'
import { planImport, readDeckFile, writeDeckFile } from '../../src/main/deckFile'
import { MediaStore } from '../../src/main/media'
import { Service } from '../../src/main/service'
import type { Handlers } from '../../src/main/serviceHandlers'
import { fileHandlers, type MediaHost, type PackedDeck } from './fileHandlers'
import { wasmCollection } from './sqliteWasm'

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4])
const NONE: DeckFileChoices = { progress: false, deleteRemoved: [], takeTheirs: [] }

/** The window's media folder, in memory. */
function memoryHost(files = new Map<string, Uint8Array>()): MediaHost & { files: Map<string, Uint8Array>; reads: string[] } {
  const reads: string[] = []
  return {
    files,
    reads,
    list: () => Promise.resolve(new Map([...files].map(([name, data]) => [name, data.length]))),
    read: (names) => {
      reads.push(...names)
      return Promise.resolve(new Map(names.filter((n) => files.has(n)).map((n) => [n, files.get(n)!])))
    },
    write: (written) => {
      for (const [name, data] of written) files.set(name, data)
      return Promise.resolve()
    }
  }
}

let sqlite3: Sqlite3Static
let dir: string
let desktop: { store: Store; media: MediaStore; service: Service }
let phone: { store: Store; service: Service; host: ReturnType<typeof memoryHost>; events: [string, unknown][]; handlers: Handlers }

const call = <T>(channel: string, ...args: unknown[]): Promise<T> => Promise.resolve(phone.handlers[channel](...(args as never[])) as T)

beforeAll(async () => {
  sqlite3 = await sqlite3InitModule()
})
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'brainspace-mobile-files-'))
  const desktopStore = new Store(join(dir, 'desktop.db'))
  desktop = { store: desktopStore, media: new MediaStore(join(dir, 'media')), service: new Service(desktopStore) }
  const store = new Store(join(dir, 'phone.db'))
  const service = new Service(store)
  const host = memoryHost()
  const events: [string, unknown][] = []
  const handlers = fileHandlers({ service, store, host, emit: (e, p) => events.push([e, p]), openCollection: wasmCollection(sqlite3) })
  phone = { store, service, host, events, handlers }
})
afterEach(() => {
  desktop.store.close()
  phone.store.close()
  rmSync(dir, { recursive: true, force: true })
})

/** A deck on the desktop with a card that shows an image. */
function desktopDeck(): number {
  const deckId = desktop.service.createDeck('Biology', null).id
  const image = desktop.media.saveImage('cell.png', PNG)
  desktop.service.addCard({ deckId, front: 'What is this?', back: `<img src="${image}"> A cell`, tags: '' })
  return deckId
}

async function importOnPhone(bytes: Uint8Array): Promise<DeckFileResult> {
  const preview = await call<DeckFilePreview>('mobile:openDeckFile', bytes, 'Biology.bsdeck')
  expect(preview).toMatchObject({ fileName: 'Biology.bsdeck', name: 'Biology', cards: 1 })
  return call<DeckFileResult>('data:importDeckFile', preview.token, NONE)
}

describe('deck files in the mobile app', () => {
  it('imports a deck file from the desktop with its images', async () => {
    const bytes = writeDeckFile(desktop.service.packDeck(desktop.media, desktopDeck(), { progress: false }, '0.1.0'))
    const result = await importOnPhone(bytes)
    expect(result).toMatchObject({ added: 1, images: 1 })
    const [[name, data]] = [...phone.host.files]
    expect(data).toEqual(PNG)
    expect(phone.service.searchCards('cell', null)[0].back).toContain(`<img src="${name}">`)
    expect(phone.events.some(([event]) => event === 'deckFile:progress')).toBe(true)
  })

  it('shares a deck that the desktop takes for the same one', async () => {
    const deckId = desktopDeck()
    const { deckId: phoneDeck } = await importOnPhone(writeDeckFile(desktop.service.packDeck(desktop.media, deckId, { progress: false }, '')))
    const packed = await call<PackedDeck>('mobile:packDeck', phoneDeck, { progress: false }, '1.0')
    expect(packed).toMatchObject({ count: 1, deckName: 'Biology' })
    // the image's content goes into the card's hash: the phone loaded it from its folder
    expect(phone.host.reads).toHaveLength(1)
    const back = readDeckFile(packed.bytes).file
    expect(back.images.size).toBe(1)
    expect(planImport(desktop.store, desktop.media, back)).toMatchObject({ update: true, cards: { add: 0, update: 0, unchanged: 1 }, conflicts: [] })
  })

  it('tells the size of the file to share', async () => {
    const { deckId } = await importOnPhone(writeDeckFile(desktop.service.packDeck(desktop.media, desktopDeck(), { progress: false }, '')))
    expect(await call<DeckFileInfo>('data:deckFileInfo', deckId, { progress: false })).toMatchObject({ cards: 1, decks: 1, images: 1 })
  })

  it('imports only the deck file it opened last', async () => {
    const bytes = writeDeckFile(desktop.service.packDeck(desktop.media, desktopDeck(), { progress: false }, ''))
    const { token } = await call<DeckFilePreview>('mobile:openDeckFile', bytes, 'a.bsdeck')
    await call('mobile:openDeckFile', bytes, 'b.bsdeck')
    await expect(call('data:importDeckFile', token, NONE)).rejects.toThrow('Open the deck file again')
  })

  it('takes the import back when its images cannot be saved', async () => {
    const bytes = writeDeckFile(desktop.service.packDeck(desktop.media, desktopDeck(), { progress: false }, ''))
    phone.host.write = () => Promise.reject(new Error('No space left'))
    const { token } = await call<DeckFilePreview>('mobile:openDeckFile', bytes, 'Biology.bsdeck')
    await expect(call('data:importDeckFile', token, NONE)).rejects.toThrow('No space left')
    expect(phone.service.searchCards('cell', null)).toEqual([])
  })
})

/** An Anki package with one note that shows an image, as apkg.test.ts builds them. */
function ankiPackage(walMode = false): Uint8Array {
  const db = new Database(':memory:')
  try {
    db.exec(`
      CREATE TABLE col (crt INTEGER NOT NULL DEFAULT 0, decks TEXT);
      CREATE TABLE notes (id INTEGER, flds TEXT, tags TEXT);
      CREATE TABLE cards (id INTEGER, nid INTEGER, did INTEGER, ord INTEGER NOT NULL DEFAULT 0, type INTEGER NOT NULL DEFAULT 0,
        queue INTEGER NOT NULL DEFAULT 0, due INTEGER NOT NULL DEFAULT 0, ivl INTEGER NOT NULL DEFAULT 0, factor INTEGER NOT NULL DEFAULT 0,
        reps INTEGER NOT NULL DEFAULT 0, lapses INTEGER NOT NULL DEFAULT 0, left INTEGER NOT NULL DEFAULT 0,
        odue INTEGER NOT NULL DEFAULT 0, odid INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE revlog (id INTEGER, cid INTEGER, ease INTEGER, ivl INTEGER, lastIvl INTEGER, time INTEGER, type INTEGER);`)
    db.prepare('INSERT INTO col (decks) VALUES (?)').run(JSON.stringify({ 1: { name: 'Languages::French' } }))
    db.prepare('INSERT INTO notes VALUES (1, ?, ?)').run('<img src="chat.png">\x1fCat', 'animals')
    db.exec('INSERT INTO cards (id, nid, did) VALUES (10, 1, 1)')
    const collection = new Uint8Array(db.serialize())
    // as a file saved in WAL mode says in its header
    if (walMode) collection[18] = collection[19] = 2
    return zipSync({ 'collection.anki2': collection, media: strToU8(JSON.stringify({ 0: 'chat.png' })), 0: PNG })
  } finally {
    db.close()
  }
}

describe('Anki packages in the mobile app', () => {
  it('imports the cards and images with SQLite-WASM', async () => {
    const result = await call<ImportResult>('mobile:importApkg', ankiPackage())
    expect(result).toMatchObject({ added: 1, decksCreated: 2 })
    expect(phone.host.files).toEqual(new Map([['chat.png', PNG]]))
    expect(phone.service.searchCards('Cat', null)[0]).toMatchObject({ front: '<img src="chat.png">', back: 'Cat' })
    const phases = phone.events.filter(([e]) => e === 'import:progress').map(([, p]) => (p as ImportProgress).phase)
    expect(phases).toContain('images')
    expect(phases.at(-1)).toBe('done')
  })

  it('reads a collection saved in WAL mode', async () => {
    expect(await call<ImportResult>('mobile:importApkg', ankiPackage(true))).toMatchObject({ added: 1 })
  })

  it('keeps a different image of the same name', async () => {
    phone.host.files.set('chat.png', new Uint8Array([1, 2, 3]))
    await call('mobile:importApkg', ankiPackage())
    const [name] = [...phone.host.files.keys()].filter((n) => n !== 'chat.png')
    expect(name).toMatch(/^chat-[0-9a-f]{8}\.png$/)
    expect(phone.service.searchCards('Cat', null)[0].front).toBe(`<img src="${name}">`)
  })

  it('keeps a different image of the same name and size', async () => {
    phone.host.files.set('chat.png', PNG.map((b) => b ^ 1))
    await call('mobile:importApkg', ankiPackage())
    expect(phone.host.reads).toEqual(['chat.png'])
    const [name] = [...phone.host.files.keys()].filter((n) => n !== 'chat.png')
    expect(phone.service.searchCards('Cat', null)[0].front).toBe(`<img src="${name}">`)
  })

  it('takes the same image of the same name for the one there', async () => {
    phone.host.files.set('chat.png', PNG)
    await call('mobile:importApkg', ankiPackage())
    expect([...phone.host.files.keys()]).toEqual(['chat.png'])
  })

  it('imports one package at a time', async () => {
    const first = call('mobile:importApkg', ankiPackage())
    await expect(call('mobile:importApkg', ankiPackage())).rejects.toThrow('being imported already')
    await first
  })
})
