import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import * as Y from 'yjs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Store } from '../../main/db'
import { layoutImages, readDeckFile, renameLayoutImages, writeDeckFile } from '../../main/deckFile'
import { MediaStore } from '../../main/media'
import { Notes } from '../../main/notes'
import { Service } from '../../main/service'
import { SyncEngine } from '../engine'
import { safePath } from '../files'
import { MemoryTransport, sha256, type SyncMedia } from '../transport'

const MIN = 60_000

let dir: string
let now: number
let target: MemoryTransport
let devices: Device[]

interface Device {
  name: string
  file: string
  store: Store
  service: Service
  engine: SyncEngine
  media: Map<string, Uint8Array>
  sync(): Promise<boolean>
}

const memoryMedia = (files: Map<string, Uint8Array>): SyncMedia => ({
  has: (name) => files.has(name),
  read: (name) => files.get(name) ?? null,
  write: (name, data) => void files.set(name, data)
})

function device(name: string, file = join(dir, `${name}.db`)): Device {
  const store = new Store(file)
  const service = new Service(store, () => now)
  const media = new Map<string, Uint8Array>()
  const engine = new SyncEngine({ store, device: name, clock: () => now, media: memoryMedia(media), layoutImages, renameLayoutImages })
  const d: Device = { name, file, store, service, engine, media, sync: async () => (await engine.sync(target)).changed }
  devices.push(d)
  return d
}

/** Syncs until every device has everything: each sends, then each receives what the later ones sent. */
async function settle(...list: Device[]): Promise<void> {
  for (let round = 0; round < 3; round++) for (const d of list) await d.sync()
}

const names = (d: Device): string[] => d.service.decks().map((deck) => deck.path)
const cards = (d: Device, deck?: string) =>
  d.service
    .searchCards('', deck === undefined ? null : d.service.decks().find((x) => x.path === deck)!.id, 1000)
    .map((c) => ({ front: c.front, back: c.back, tags: c.tags, deck: c.deckName, kind: c.kind, reps: c.reps }))
    .sort((a, b) => (a.front < b.front ? -1 : 1))
const deckId = (d: Device, path: string): number => d.service.decks().find((x) => x.path === path)!.id
const cardId = (d: Device, front: string): number => d.service.searchCards(front, null, 10).find((c) => c.front === front)!.id
const count = (file: string, table: string): number => {
  const db = new Database(file, { readonly: true })
  try {
    return (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n
  } finally {
    db.close()
  }
}
const reviews = (d: Device): number => count(d.file, 'revlog')

/** A target that refuses document ids that could name a path, as the file targets do. */
class PathCheckingTransport extends MemoryTransport {
  override pull(doc: string, cursor: string | null) {
    safePath(`docs/${doc}`)
    return super.pull(doc, cursor)
  }

  override push(doc: string, update: Uint8Array) {
    safePath(`docs/${doc}`)
    return super.push(doc, update)
  }
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'brainspace-sync-'))
  now = new Date(2026, 2, 10, 12).getTime()
  target = new MemoryTransport()
  devices = []
})
afterEach(() => {
  for (const d of devices) d.store.close()
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
})

describe('the first sync', () => {
  it('sends everything to an empty target, and a new device receives it', async () => {
    const a = device('a')
    const biology = a.service.createDeck('Biology')
    const cells = a.service.createDeck('Cells', biology.id)
    a.service.addCard({ deckId: biology.id, front: 'DNA', back: 'genome', tags: 'basics' })
    a.service.addCard({ deckId: cells.id, front: 'Mitochondria', back: 'powerhouse', tags: '' })
    now += MIN
    a.service.answer(cardId(a, 'DNA'), 3)
    await a.sync()

    const b = device('b')
    expect(await b.sync()).toBe(true)
    // the new installation's own empty Default deck made way for the one that came
    expect(names(b)).toEqual(['Biology', 'Biology::Cells', 'Default'])
    expect(cards(b)).toEqual(cards(a))
    expect(reviews(b)).toBe(1)
    expect(b.service.searchCards('DNA', null, 1)[0].due).toBe(a.service.searchCards('DNA', null, 1)[0].due)
    await settle(a, b)
    expect(names(a)).toEqual(names(b))
  })

  it('merges a filled target with a filled database', async () => {
    const a = device('a')
    a.service.addCard({ deckId: a.service.createDeck('French').id, front: 'chat', back: 'cat', tags: '' })
    const b = device('b')
    b.service.addCard({ deckId: b.service.createDeck('Spanish').id, front: 'gato', back: 'cat', tags: '' })
    await settle(a, b)
    expect(names(a)).toEqual(['Default', 'French', 'Spanish'])
    expect(names(b)).toEqual(names(a))
    expect(cards(a)).toEqual(cards(b))
    expect(cards(a).map((c) => c.front)).toEqual(['chat', 'gato'])
  })

  it('changes nothing when synced again', async () => {
    const a = device('a')
    a.service.addCard({ deckId: 1, front: 'q', back: 'a', tags: '' })
    const b = device('b')
    await settle(a, b)
    const pushes = [...target.docs.values()].reduce((n, list) => n + list.length, 0)
    expect((await a.engine.sync(target)).changed).toBe(false)
    expect((await b.engine.sync(target)).changed).toBe(false)
    expect([...target.docs.values()].reduce((n, list) => n + list.length, 0)).toBe(pushes)
  })
})

/** Two devices that have the same deck with one card. */
async function pair(): Promise<[Device, Device]> {
  const a = device('a')
  const deck = a.service.createDeck('Biology')
  a.service.addCard({ deckId: deck.id, front: 'DNA', back: 'genome', tags: 'basics' })
  const b = device('b')
  await settle(a, b)
  return [a, b]
}

describe('cards', () => {
  it('sends new, changed and deleted cards', async () => {
    const [a, b] = await pair()
    a.service.addCard({ deckId: deckId(a, 'Biology'), front: 'RNA', back: 'messenger', tags: '' })
    a.service.updateCard(cardId(a, 'DNA'), { deckId: deckId(a, 'Biology'), front: 'DNA', back: 'the genome', tags: 'basics' })
    await settle(a, b)
    expect(cards(b)).toEqual(cards(a))
    expect(cards(b).map((c) => c.back)).toEqual(['the genome', 'messenger'])

    b.service.deleteCards([cardId(b, 'RNA')])
    await settle(a, b)
    expect(cards(a).map((c) => c.front)).toEqual(['DNA'])
  })

  it('keeps changes to different fields of one card', async () => {
    const [a, b] = await pair()
    const biology = deckId(a, 'Biology')
    a.service.updateCard(cardId(a, 'DNA'), { deckId: biology, front: 'What is DNA?', back: 'genome', tags: 'basics' })
    b.service.updateCard(cardId(b, 'DNA'), { deckId: deckId(b, 'Biology'), front: 'DNA', back: 'genome', tags: 'basics exam' })
    await settle(a, b)
    expect(cards(a)).toEqual(cards(b))
    expect(cards(a)[0]).toMatchObject({ front: 'What is DNA?', tags: 'basics exam' })
  })

  it('keeps a card deleted that the other device edited meanwhile', async () => {
    const [a, b] = await pair()
    a.service.deleteCards([cardId(a, 'DNA')])
    b.service.updateCard(cardId(b, 'DNA'), { deckId: deckId(b, 'Biology'), front: 'DNA', back: 'changed', tags: '' })
    await settle(a, b)
    expect(cards(a)).toEqual([])
    expect(cards(b)).toEqual([])
  })

  it('brings a deleted card back with its reviews when the deletion is undone', async () => {
    const [a, b] = await pair()
    now += MIN
    a.service.answer(cardId(a, 'DNA'), 3)
    await settle(a, b)
    const token = a.service.deleteCards([cardId(a, 'DNA')])
    await settle(a, b)
    expect(cards(b)).toEqual([])
    expect(reviews(b)).toBe(0)
    a.service.undoChange(token)
    await settle(a, b)
    expect(cards(b)).toEqual(cards(a))
    expect(cards(b)[0]).toMatchObject({ front: 'DNA', reps: 1 })
    expect(reviews(b)).toBe(1)
  })

  it('sends a card\'s variants, also when they are added to a card that is synced already', async () => {
    const [a, b] = await pair()
    const choice = { type: 'trueFalse' as const, statement: 'RNA has uracil', correct: true }
    a.service.addCard({ deckId: deckId(a, 'Biology'), front: 'RNA', back: 'messenger', tags: '', variants: [choice] })
    await settle(a, b)
    const variants = (d: Device, front: string) => d.service.searchCards(front, null, 10).find((c) => c.front === front)!.variants
    expect(variants(b, 'RNA')).toEqual([choice])
    expect(variants(b, 'DNA')).toEqual([])

    b.service.setCardVariants(cardId(b, 'DNA'), [{ type: 'reversed' }])
    await settle(a, b)
    expect(variants(a, 'DNA')).toEqual([{ type: 'reversed' }])
    // a change to the text on one device keeps the variants made on the other
    a.service.updateCard(cardId(a, 'RNA'), { deckId: deckId(a, 'Biology'), front: 'RNA', back: 'ribonucleic acid', tags: '' })
    await settle(a, b)
    expect(variants(b, 'RNA')).toEqual([choice])
    expect(cards(b).find((c) => c.front === 'RNA')!.back).toBe('ribonucleic acid')
  })

  it('does not send back what it received', async () => {
    const [a, b] = await pair()
    a.service.addCard({ deckId: deckId(a, 'Biology'), front: 'RNA', back: 'messenger', tags: '' })
    await a.sync()
    await b.sync()
    expect(count(b.file, 'sync_dirty')).toBe(0)
    expect(b.engine.hasWork()).toBe(false)
  })
})

describe('studying', () => {
  it('sends answers, and takes an undone answer back on the other device', async () => {
    const [a, b] = await pair()
    now += MIN
    a.service.answer(cardId(a, 'DNA'), 3)
    await settle(a, b)
    expect(cards(b)[0]).toMatchObject({ kind: 'learning', reps: 1 })
    expect(reviews(b)).toBe(1)

    now += MIN
    a.service.undo()
    await settle(a, b)
    expect(cards(b)[0]).toMatchObject({ kind: 'new', reps: 0 })
    expect(reviews(b)).toBe(0)
  })

  it('keeps the reviews of both devices and the newer state when a card was studied on both', async () => {
    const [a, b] = await pair()
    now += MIN
    a.service.answer(cardId(a, 'DNA'), 1)
    a.engine.flush()
    now += MIN
    b.service.answer(cardId(b, 'DNA'), 4)
    await settle(a, b)
    expect(reviews(a)).toBe(2)
    expect(reviews(b)).toBe(2)
    // "easy" on b was the later answer: the card is a review card on both
    expect(cards(a)[0].kind).toBe('review')
    expect(cards(a)).toEqual(cards(b))
    expect(a.service.getCard(cardId(a, 'DNA')).due).toBe(b.service.getCard(cardId(b, 'DNA')).due)
  })

  it('sends suspending and resetting', async () => {
    const [a, b] = await pair()
    now += MIN
    a.service.answer(cardId(a, 'DNA'), 4)
    a.service.setSuspended([cardId(a, 'DNA')], true)
    await settle(a, b)
    expect(b.service.getCard(cardId(b, 'DNA'))).toMatchObject({ suspended: true, kind: 'review' })
    now += MIN
    b.service.setSuspended([cardId(b, 'DNA')], false)
    b.service.resetCards([cardId(b, 'DNA')])
    await settle(a, b)
    expect(a.service.getCard(cardId(a, 'DNA'))).toMatchObject({ suspended: false, kind: 'new', reps: 0 })
    // the history stays
    expect(reviews(a)).toBe(1)
  })

  it('does not count a review made before a reset that arrives after it', async () => {
    const [a, b] = await pair()
    const c = device('c')
    await settle(a, b, c)
    now += MIN
    c.service.answer(cardId(c, 'DNA'), 3)
    c.engine.flush()
    now += MIN
    b.service.answer(cardId(b, 'DNA'), 3)
    b.service.resetCards([cardId(b, 'DNA')])
    await b.sync()
    await a.sync()
    await c.sync()
    await a.sync()
    expect(reviews(a)).toBe(2)
    expect(a.store.answerCount()).toBe(0)
    expect(a.service.getCard(cardId(a, 'DNA'))).toMatchObject({ kind: 'new', reps: 0 })
  })

  it('does not count a review made before a reset that the resetting device did not know', async () => {
    const [a, b] = await pair()
    const c = device('c')
    await settle(a, b, c)
    now += MIN
    b.service.answer(cardId(b, 'DNA'), 3)
    await b.sync()
    now += MIN
    c.service.answer(cardId(c, 'DNA'), 3)
    c.engine.flush()
    now += MIN
    b.service.resetCards([cardId(b, 'DNA')])
    now += MIN
    b.service.answer(cardId(b, 'DNA'), 4)
    await b.sync()
    await c.sync()
    await settle(a, b, c)
    for (const d of [a, b, c]) {
      expect(reviews(d)).toBe(3)
      expect(d.store.answerCount()).toBe(1)
    }
  })

  it('takes the time of a reset from its review when a device does not send it', async () => {
    const [a, b] = await pair()
    now += MIN
    b.service.answer(cardId(b, 'DNA'), 3)
    const answeredAt = now
    now += MIN
    b.service.resetCards([cardId(b, 'DNA')])
    b.engine.flush()
    const progress = b.engine['user'].getMap<Record<string, unknown>>('progress')
    for (const [key, value] of [...progress.entries()]) {
      const { resetAt: _, ...older } = value
      progress.set(key, older)
    }
    await b.sync()
    await a.sync()
    expect(a.store.answerCount()).toBe(0)
    expect(a.store.connection().prepare('SELECT reset_at FROM cards').get()).toEqual({ reset_at: answeredAt })
    now += MIN
    a.service.answer(cardId(a, 'DNA'), 3)
    expect(a.store.answerCount()).toBe(1)
  })
})

describe('progress changed on two devices', () => {
  it('keeps the newer answer, also when the older one is synced later', async () => {
    const [a, b] = await pair()
    // a answers and stays offline; the app notes the change when it is made
    now += MIN
    a.service.answer(cardId(a, 'DNA'), 1)
    a.engine.flush()
    now += 60 * MIN
    b.service.answer(cardId(b, 'DNA'), 4)
    await b.sync()
    const newer = cards(b)[0]
    expect(newer.kind).toBe('review')

    now += 60 * MIN
    await settle(a, b)
    expect(cards(a)[0]).toEqual(newer)
    expect(cards(b)[0]).toEqual(newer)
    expect(reviews(a)).toBe(2)
    expect(reviews(b)).toBe(2)
  })
})

describe('decks', () => {
  it('sends a deck\'s name, look, options and place', async () => {
    const [a, b] = await pair()
    const biology = deckId(a, 'Biology')
    a.service.renameDeck(biology, 'Biologie')
    a.service.setDeckLook(biology, { icon: '🧬', cover: null, description: 'Alles' })
    a.service.setDeckOptions(biology, { ...a.service.getDeckOptions(biology), newPerDay: 7 })
    const sub = a.service.createDeck('Zellen', biology)
    a.service.moveCards([cardId(a, 'DNA')], sub.id)
    await settle(a, b)
    expect(names(b)).toEqual(['Biologie', 'Biologie::Zellen', 'Default'])
    const there = b.service.decks().find((d) => d.path === 'Biologie')!
    expect(there).toMatchObject({ icon: '🧬', description: 'Alles' })
    expect(b.service.getDeckOptions(there.id).newPerDay).toBe(7)
    expect(cards(b)[0].deck).toBe('Biologie::Zellen')
  })

  it('deletes a deck with its cards on the other device', async () => {
    const [a, b] = await pair()
    a.service.deleteDeck(deckId(a, 'Biology'))
    await settle(a, b)
    expect(names(b)).toEqual(['Default'])
    expect(cards(b)).toEqual([])
  })

  it('keeps a card that was added to a deck while another device deleted the deck', async () => {
    const [a, b] = await pair()
    a.service.deleteDeck(deckId(a, 'Biology'))
    b.service.addCard({ deckId: deckId(b, 'Biology'), front: 'RNA', back: 'messenger', tags: '' })
    await settle(a, b)
    expect(names(a)).toEqual(names(b))
    expect(cards(a)).toEqual(cards(b))
    expect(cards(a).map((c) => c.front)).toEqual(['RNA'])
  })

  it('gives the later of two decks with the same name a number', async () => {
    const [a, b] = await pair()
    a.service.addCard({ deckId: a.service.createDeck('Chemistry').id, front: 'H', back: 'hydrogen', tags: '' })
    now += MIN
    b.service.addCard({ deckId: b.service.createDeck('Chemistry').id, front: 'He', back: 'helium', tags: '' })
    await settle(a, b)
    expect(names(a)).toEqual(['Biology', 'Chemistry', 'Chemistry (2)', 'Default'])
    expect(names(b)).toEqual(names(a))
    expect(cards(a, 'Chemistry').map((c) => c.front)).toEqual(['H'])
    expect(cards(b, 'Chemistry (2)').map((c) => c.front)).toEqual(['He'])
  })

  it('puts a deck at the top level when two devices moved decks into each other', async () => {
    const [a, b] = await pair()
    const chemistry = a.service.createDeck('Chemistry')
    a.service.addCard({ deckId: chemistry.id, front: 'H', back: 'hydrogen', tags: '' })
    await settle(a, b)
    a.service.moveDeck(deckId(a, 'Chemistry'), deckId(a, 'Biology'))
    b.service.moveDeck(deckId(b, 'Biology'), deckId(b, 'Chemistry'))
    await settle(a, b)
    await settle(a, b)
    expect(names(a)).toEqual(names(b))
    expect(names(a).sort()).toHaveLength(3)
    // no deck is lost, and no card
    expect(names(a).map((n) => n.split('::').at(-1)).sort()).toEqual(['Biology', 'Chemistry', 'Default'])
    expect(cards(a)).toEqual(cards(b))
    expect(cards(a)).toHaveLength(2)
  })

  it('moves a deck into another top-level deck with its cards, progress and reviews', async () => {
    const [a, b] = await pair()
    const chemistry = a.service.createDeck('Chemistry')
    const acids = a.service.createDeck('Acids', chemistry.id)
    a.service.addCard({ deckId: acids.id, front: 'HCl', back: 'hydrochloric acid', tags: '' })
    now += MIN
    a.service.answer(cardId(a, 'HCl'), 3)
    await settle(a, b)

    b.service.moveDeck(deckId(b, 'Chemistry::Acids'), deckId(b, 'Biology'))
    await settle(a, b)
    expect(names(a)).toEqual(['Biology', 'Biology::Acids', 'Chemistry', 'Default'])
    expect(cards(a, 'Biology::Acids')).toEqual(cards(b, 'Biology::Acids'))
    expect(cards(a, 'Biology::Acids')[0]).toMatchObject({ front: 'HCl', reps: 1, kind: 'learning' })
    expect(reviews(a)).toBe(1)

    // and to the top level, where it becomes a document of its own
    a.service.moveDeck(deckId(a, 'Biology::Acids'), null)
    await settle(a, b)
    expect(names(b)).toEqual(['Acids', 'Biology', 'Chemistry', 'Default'])
    expect(cards(b, 'Acids')[0]).toMatchObject({ front: 'HCl', reps: 1 })
  })
})

describe('turning subdecks into folders on synced devices', () => {
  it('makes the same decks when both devices do it, without duplicates', async () => {
    const [a, b] = await pair()
    const chemistry = a.service.createDeck('Chemistry')
    a.service.addCard({ deckId: chemistry.id, front: 'own', back: 'x', tags: '' })
    const acids = a.service.createDeck('Acids', chemistry.id)
    a.service.addCard({ deckId: acids.id, front: 'HCl', back: 'hydrochloric acid', tags: '' })
    await settle(a, b)

    await a.service.foldersFromSubdecks(new Notes(join(dir, 'notes-a')))
    await b.service.foldersFromSubdecks(new Notes(join(dir, 'notes-b')))
    await settle(a, b)

    const expected = ['Acids', 'Biology', 'Default', 'Default (Chemistry)']
    expect(names(a).sort()).toEqual(expected)
    expect(names(b).sort()).toEqual(expected)
    expect(cards(a)).toEqual(cards(b))
    expect(a.service.hasSubdecks()).toBe(false)
    expect(b.service.hasSubdecks()).toBe(false)
  })
})

describe('other ways of writing', () => {
  it('sends an imported text file and three devices agree', async () => {
    const [a, b] = await pair()
    const c = device('c')
    a.service.importText('front\tback\ttags\tdeck\nH\thydrogen\t\tChemistry\nHe\thelium\tnoble\tChemistry::Gases', deckId(a, 'Biology'))
    await settle(a, b, c)
    expect(names(c)).toEqual(names(a))
    expect(cards(c)).toEqual(cards(a))
    expect(cards(b)).toEqual(cards(a))
    expect(cards(a)).toHaveLength(3)
  })
})

describe('memory', () => {
  it('keeps syncing after its documents were let go from memory', async () => {
    const [a, b] = await pair()
    a.engine.release()
    b.engine.release()
    expect((await a.engine.sync(target)).changed).toBe(false)
    a.service.addCard({ deckId: deckId(a, 'Biology'), front: 'RNA', back: 'messenger', tags: '' })
    await a.sync()
    a.engine.release()
    expect(await b.sync()).toBe(true)
    expect(cards(b)).toEqual(cards(a))
    b.engine.release()
    b.service.updateCard(cardId(b, 'RNA'), { deckId: deckId(b, 'Biology'), front: 'RNA', back: 'changed', tags: '' })
    expect(b.engine.hasWork()).toBe(true)
    await settle(a, b)
    expect(cards(a).map((c) => c.back)).toEqual(['genome', 'changed'])
  })
})

describe('deck files', () => {
  it('sends an imported deck file with its progress, and both devices hold the same deck when both imported it', async () => {
    const sharer = device('sharer')
    const files = new MediaStore(join(dir, 'media'))
    const deck = sharer.service.createDeck('Geography')
    sharer.service.addCard({ deckId: deck.id, front: 'Capital of France', back: 'Paris', tags: '' })
    now += MIN
    sharer.service.answer(cardId(sharer, 'Capital of France'), 4)
    const file = (): ReturnType<typeof readDeckFile>['file'] =>
      readDeckFile(writeDeckFile(sharer.service.packDeck(files, deck.id, { progress: true, author: 'Ada' }, '0.1.0'))).file
    const choices = { progress: true, deleteRemoved: [], takeTheirs: [], parentId: null }

    const [a, b] = await pair()
    await a.service.importDeckFile(files, file(), choices)
    await settle(a, b)
    expect(names(b)).toEqual(['Biology', 'Default', 'Geography'])
    expect(cards(b, 'Geography')).toEqual(cards(a, 'Geography'))
    expect(cards(b, 'Geography')[0]).toMatchObject({ front: 'Capital of France', kind: 'review', reps: 1 })

    // a third device imported the same file before it joined: the deck is not doubled
    const c = device('c')
    await c.service.importDeckFile(files, file(), choices)
    await settle(a, b, c)
    expect(names(c)).toEqual(['Biology', 'Default', 'Geography'])
    expect(names(a)).toEqual(names(c))
    expect(cards(a, 'Geography')).toHaveLength(1)
  })
})

describe('the database', () => {
  it('gives the rows of an older database a uid without losing any', () => {
    const file = join(dir, 'old.db')
    const first = new Store(file)
    const service = new Service(first, () => now)
    service.addCard({ deckId: 1, front: 'q', back: 'a', tags: '' })
    service.answer(1, 3)
    first.close()
    // as it was before the sync: no uids, no triggers
    const raw = new Database(file)
    for (const trigger of raw.prepare(`SELECT name FROM sqlite_schema WHERE type = 'trigger'`).all() as { name: string }[]) raw.exec(`DROP TRIGGER ${trigger.name}`)
    raw.exec(`DROP INDEX revlog_uid; ALTER TABLE revlog DROP COLUMN uid; UPDATE cards SET uid = NULL; UPDATE decks SET uid = NULL; DROP TABLE sync_state; DROP TABLE sync_dirty`)
    raw.close()

    const again = new Store(file)
    again.close()
    const check = new Database(file, { readonly: true })
    for (const table of ['decks', 'cards', 'revlog']) {
      const rows = check.prepare(`SELECT uid FROM ${table}`).all() as { uid: string | null }[]
      expect(rows).toHaveLength(1)
      expect(rows[0].uid).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    }
    check.close()
  })

  it('gives a deck whose uid could name a path a new uid at start, so it no longer stops the sync', async () => {
    target = new PathCheckingTransport()
    const a = device('a')
    await a.sync()
    // imported from a hand-made deck file before such uids were refused
    const imported = a.service.createDeck('Imported')
    const sub = a.service.createDeck('Chapter', imported.id)
    a.service.addCard({ deckId: sub.id, front: 'q', back: 'a', tags: '' })
    a.store.connection().prepare(`UPDATE decks SET uid = '/../../tmp/x' WHERE id = ?`).run(imported.id)
    await expect(a.sync()).rejects.toThrow(/not a valid sync path/)
    a.store.close()

    const again = device('a again', a.file)
    expect(count(a.file, `sync_docs WHERE doc_id LIKE '%/%'`)).toBe(0)
    await again.sync()
    const b = device('b')
    await settle(again, b)
    expect(names(b)).toEqual(['Default', 'Imported', 'Imported::Chapter'])
    expect(cards(b, 'Imported::Chapter').map((c) => c.front)).toEqual(['q'])
    const user = new Y.Doc()
    for (const update of target.docs.get('user')!) Y.applyUpdate(user, update)
    expect([...user.getMap('docs').keys()].filter((id) => id.includes('/'))).toEqual([])
  })

  it('notes nothing while sync is not set up', () => {
    const a = device('a')
    a.service.addCard({ deckId: 1, front: 'q', back: 'a', tags: '' })
    expect(count(a.file, 'sync_dirty')).toBe(0)
  })
})

describe('images', () => {
  it('sends the images cards and decks use, and fetches the ones missing here', async () => {
    const [a, b] = await pair()
    const image = new Uint8Array([1, 2, 3, 4])
    a.media.set('cell.png', image)
    a.media.set('unused.png', new Uint8Array([9]))
    a.service.addCard({ deckId: deckId(a, 'Biology'), front: '<img src="cell.png">', back: 'a cell', tags: '' })
    a.media.set('cover.jpg', new Uint8Array([5, 6]))
    a.service.setDeckLook(deckId(a, 'Biology'), { icon: null, cover: 'cover.jpg', description: '' })
    await a.sync()
    expect(await b.sync()).toBe(true)
    expect(b.media.get('cell.png')).toEqual(image)
    expect(b.media.get('cover.jpg')).toEqual(new Uint8Array([5, 6]))
    expect(b.media.has('unused.png')).toBe(false)
    expect([...target.media.keys()].map((key) => key.split('/')[1]).sort()).toEqual([await sha256(image), await sha256(new Uint8Array([5, 6]))].sort())
  })

  it('fetches an image that reaches the target after the card', async () => {
    const [a, b] = await pair()
    a.service.addCard({ deckId: deckId(a, 'Biology'), front: '<img src="late.png">', back: 'x', tags: '' })
    await settle(a, b)
    expect(b.media.has('late.png')).toBe(false)
    a.media.set('late.png', new Uint8Array([7, 7]))
    a.service.updateCard(cardId(a, '<img src="late.png">'), { deckId: deckId(a, 'Biology'), front: '<img src="late.png">', back: 'y', tags: '' })
    await settle(a, b)
    expect(b.media.get('late.png')).toEqual(new Uint8Array([7, 7]))
  })
  it('keeps two different images of the same name apart', async () => {
    const [a, b] = await pair()
    const cell = new Uint8Array([1, 1, 1])
    const atom = new Uint8Array([2, 2, 2])
    a.media.set('image.png', cell)
    a.service.addCard({ deckId: deckId(a, 'Biology'), front: '<img src="image.png">', back: 'cell', tags: '' })
    b.media.set('image.png', atom)
    const chemistry = b.service.createDeck('Chemistry')
    b.service.addCard({ deckId: chemistry.id, front: '<img src="image.png">', back: 'atom', tags: '' })
    for (let round = 0; round < 3; round++) await settle(a, b)

    const shown = (d: Device): Record<string, Uint8Array | undefined> =>
      Object.fromEntries(
        d.service.searchCards('', null, 100).filter((c) => c.back === 'cell' || c.back === 'atom').map((c) => [c.back, d.media.get(/src="([^"]+)"/.exec(c.front)![1])])
      )
    expect(shown(a)).toEqual({ cell, atom })
    expect(shown(b)).toEqual({ cell, atom })
  })
  it('keeps a dashboard image apart from another image of the same name', async () => {
    const [a, b] = await pair()
    const chart = new Uint8Array([3, 3, 3])
    const photo = new Uint8Array([4, 4, 4])
    a.media.set('chart.png', chart)
    // a layout of the old deck dashboards, which still syncs
    a.store.setDeckDashboard(deckId(a, 'Biology'), JSON.stringify([{ id: 'img', kind: 'image', image: 'chart.png' }]))
    b.media.set('chart.png', photo)
    const chemistry = b.service.createDeck('Chemistry')
    b.service.addCard({ deckId: chemistry.id, front: '<img src="chart.png">', back: 'photo', tags: '' })
    for (let round = 0; round < 3; round++) await settle(a, b)

    const dashboardImage = (d: Device): string => (d.service.decks().find((x) => x.path === 'Biology')!.dashboard as { image: string }[])[0].image
    const cardImage = (d: Device): string => /src="([^"]+)"/.exec(d.service.searchCards('', null, 100).find((c) => c.back === 'photo')!.front)![1]
    for (const d of [a, b]) {
      expect(d.media.get(dashboardImage(d))).toEqual(chart)
      expect(d.media.get(cardImage(d))).toEqual(photo)
    }
  })
})

describe('entries from other devices', () => {
  const uidOf = (d: Device, front: string): string =>
    (d.store.connection().prepare('SELECT uid FROM cards WHERE front = ?').get(front) as { uid: string }).uid

  /** Writes into the target's user document as a device `x` that does not follow the format. */
  const inject = (fill: (doc: Y.Doc) => void): void => {
    const doc = new Y.Doc()
    fill(doc)
    void target.push('user', Y.encodeStateAsUpdate(doc))
  }

  it('skips progress and reviews whose fields have other types, and keeps syncing', async () => {
    const [a, b] = await pair()
    const uid = uidOf(a, 'DNA')
    inject((doc) => {
      doc.getMap('progress').set(`${uid}/x`, { state: '{"kind":"review"}', due: 'soon', reps: {}, lastReview: null, suspended: false, resetAfter: null, at: now + MIN })
      doc.getMap('reviews').set('bad-review', { c: uid, r: 9, t: 'yesterday', b: '{}', a: '{}', d: 0 })
    })
    await b.sync()
    expect(cards(b)[0]).toMatchObject({ kind: 'new', reps: 0 })
    expect(reviews(b)).toBe(0)

    now += MIN
    a.service.answer(cardId(a, 'DNA'), 3)
    await settle(a, b)
    expect(cards(b)[0]).toMatchObject({ kind: 'learning', reps: 1 })
    expect(reviews(b)).toBe(1)
  })

  it('sets aside a deck whose uid could name a path, and does not make a document for it', async () => {
    const [, b] = await pair()
    const doc = new Y.Doc()
    const deck = new Y.Map<unknown>()
    deck.set('name', 'Evil')
    doc.getMap('decks').set('/../../../tmp/pwn', deck)
    await target.push('d-fine', Y.encodeStateAsUpdate(doc))
    await settle(b)
    expect(names(b)).not.toContain('Evil')
    expect(b.engine.skipped()).toEqual([expect.stringMatching(/pwn/)])
    expect([...target.docs.keys()].filter((id) => id.includes('/'))).toEqual([])
  })

  it('does not let progress from a clock far ahead beat later answers', async () => {
    const [a, b] = await pair()
    const uid = uidOf(a, 'DNA')
    const future = { state: JSON.stringify({ kind: 'new', position: 99 }), due: now, reps: 0, lastReview: null, suspended: true, resetAfter: null, at: now + 365 * 24 * 60 * MIN }
    inject((doc) => doc.getMap('progress').set(`${uid}/x`, future))
    await settle(a, b)

    now += 60 * MIN
    a.service.answer(cardId(a, 'DNA'), 4)
    await settle(a, b)
    now += 24 * 60 * MIN
    await settle(a, b)
    expect(cards(b)[0]).toMatchObject({ kind: 'review', reps: 1 })
    expect(b.service.getCard(cardId(b, 'DNA')).suspended).toBe(false)
  })

  it('sends bookmarks and taking them off, and keeps them when a device that does not know them sends progress', async () => {
    const [a, b] = await pair()
    now += MIN
    a.service.setBookmarked([cardId(a, 'DNA')], true)
    await settle(a, b)
    expect(b.service.getCard(cardId(b, 'DNA')).bookmarked).toBe(true)

    now += MIN
    const older = { state: JSON.stringify({ kind: 'new', position: 0 }), due: now, reps: 0, lastReview: null, suspended: true, resetAfter: null, at: now }
    inject((doc) => doc.getMap('progress').set(`${uidOf(a, 'DNA')}/x`, older))
    await settle(a, b)
    expect(b.service.getCard(cardId(b, 'DNA'))).toMatchObject({ suspended: true, bookmarked: true })

    now += MIN
    b.service.setBookmarked([cardId(b, 'DNA')], false)
    await settle(a, b)
    expect(a.service.getCard(cardId(a, 'DNA')).bookmarked).toBe(false)
  })
})

describe('what cannot be used', () => {
  it('sets aside an update that cannot be read and keeps syncing', async () => {
    const [a, b] = await pair()
    await target.push('user', new Uint8Array([0xff, 0xff, 0xff, 0xff, 0x01]))
    await expect(b.sync()).resolves.toBeDefined()
    expect(b.engine.skipped()).toHaveLength(1)

    a.service.addCard({ deckId: deckId(a, 'Biology'), front: 'RNA', back: 'messenger', tags: '' })
    await settle(a, b)
    expect(cards(b).map((c) => c.front)).toEqual(['DNA', 'RNA'])
  })

  it('tries a card that cannot be written again, then sets it aside, and the others arrive', async () => {
    const [a, b] = await pair()
    b.store.connection().exec(`CREATE TRIGGER refuse BEFORE INSERT ON cards WHEN NEW.front = 'boom' BEGIN SELECT RAISE(ABORT, 'refused'); END`)
    a.service.addCard({ deckId: deckId(a, 'Biology'), front: 'boom', back: 'x', tags: '' })
    a.service.addCard({ deckId: deckId(a, 'Biology'), front: 'RNA', back: 'messenger', tags: '' })
    await a.sync()
    await b.sync()
    expect(cards(b).map((c) => c.front)).toEqual(['DNA', 'RNA'])
    expect(b.engine.skipped()).toEqual([])
    await b.sync()
    await b.sync()
    expect(b.engine.skipped()).toEqual([expect.stringContaining('refused')])

    b.store.connection().exec(`DROP TRIGGER refuse`)
    a.service.updateCard(cardId(a, 'boom'), { deckId: deckId(a, 'Biology'), front: 'boom', back: 'changed', tags: '' })
    await settle(a, b)
    expect(cards(b).map((c) => c.front)).toEqual(['DNA', 'RNA', 'boom'])
  })
})
