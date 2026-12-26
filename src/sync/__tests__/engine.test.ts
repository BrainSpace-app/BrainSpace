import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import * as Y from 'yjs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LEGACY_SYNC_TARGET, Store } from '../../main/db'
import { layoutImages, readDeckFile, renameLayoutImages, writeDeckFile } from '../../main/deckFile'
import { MediaStore } from '../../main/media'
import { Notes } from '../../main/notes'
import { Service } from '../../main/service'
import { EncryptedCodec, type KeyStore } from '../crypto'
import { DEFAULT_TARGET, deckDocId, SyncEngine, unwrapUpdate, wrapUpdate } from '../engine'
import { safePath } from '../files'
import { SnapshotConflict, WriteLimited } from '../server'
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

/** A target that refuses each document's first snapshot (409), as a server does when the snapshot would replace updates not read yet. */
class Conflicting extends MemoryTransport {
  readonly refusedDocs = new Set<string>()
  readonly events: string[] = []
  /** Pulls with a cursor see nothing new, as when an update arrives between the pull and the snapshot. */
  hideNew = false
  canWrite?: (doc: string) => boolean
  wantsSnapshot(doc: string): boolean {
    return doc.startsWith('d-')
  }
  snapshot(doc: string, state: Uint8Array): Promise<boolean> {
    if (!this.refusedDocs.has(doc)) {
      this.refusedDocs.add(doc)
      this.events.push(`refused ${doc}`)
      return Promise.reject(new SnapshotConflict())
    }
    this.events.push(`snapshot ${doc}`)
    this.docs.set(doc, [state])
    return Promise.resolve(true)
  }
  override async pull(doc: string, cursor: string | null) {
    if (cursor === null) this.events.push(`pulled all of ${doc}`)
    else if (this.hideNew) return { updates: [], cursor }
    return super.pull(doc, cursor)
  }
}

describe('the documents\' format', () => {
  it('leaves out a deck that needs a newer format, names it, and syncs the rest', async () => {
    const a = device('a')
    const b = device('b')
    a.service.addCard({ deckId: 1, front: 'shared', back: 'x', tags: '' })
    await settle(a, b)
    const doc = a.engine.deckDoc(1)!

    b.service.updateCard(cardId(b, 'shared'), { deckId: b.service.decks()[0].id, front: 'changed by a newer app', back: 'x', tags: '' })
    await b.sync()
    const base = new Y.Doc()
    Y.applyUpdate(base, b.engine.state(doc)!)
    const newer = new Y.Doc()
    Y.applyUpdate(newer, b.engine.state(doc)!)
    newer.getMap('meta').set('compatible', 2)
    await target.push(doc, Y.encodeStateAsUpdate(newer, Y.encodeStateVector(base)))

    a.service.addCard({ deckId: 1, front: 'local', back: 'x', tags: '' })
    const stored = target.docs.get(doc)!.length
    a.service.addCard({ deckId: a.service.createDeck('Other').id, front: 'rest', back: 'x', tags: '' })
    await a.sync()
    expect(a.engine.skipped()).toEqual([expect.stringMatching(/The deck Default was changed by a newer BrainSpace/)])
    expect(cards(a).map((c) => c.front)).toEqual(['local', 'rest', 'shared'])
    expect(target.docs.get(doc)!.length).toBe(stored)
    expect(a.engine.hasUnread(doc)).toBe(true)
    await a.sync()
    expect(target.docs.get(doc)!.length).toBe(stored)
    await b.sync()
    expect(cards(b).map((c) => c.front)).toContain('rest')

    const user = new Y.Doc()
    user.getMap('meta').set('compatible', 2)
    await target.push('user', Y.encodeStateAsUpdate(user))
    await expect(a.engine.sync(target)).rejects.toThrow(/newer BrainSpace/)

    const other = new MemoryTransport()
    await a.engine.sync(other, 'other')
    const there = device('there')
    await there.engine.sync(other)
    expect(cards(there).map((c) => c.front)).toEqual(['local', 'rest', 'shared'])
  })
})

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

  it('undoes the answer made here, not one that was synced after it', async () => {
    const [a, b] = await pair()
    a.service.addCard({ deckId: deckId(a, 'Biology'), front: 'RNA', back: 'messenger', tags: '' })
    await settle(a, b)
    now += MIN
    const { reviewId } = a.service.answer(cardId(a, 'DNA'), 3)
    now += MIN
    b.service.answer(cardId(b, 'RNA'), 3)
    await settle(a, b)

    expect(a.service.undo()).toBe(true)
    expect(a.service.getCard(cardId(a, 'DNA'))).toMatchObject({ kind: 'new', reps: 0 })
    expect(a.service.getCard(cardId(a, 'RNA'))).toMatchObject({ kind: 'learning', reps: 1 })
    expect(a.service.undo()).toBe(false)
    expect(a.service.undo(reviewId)).toBe(false)
    expect(reviews(a)).toBe(1)
  })

  it('does not undo an answer when another device answered the card later', async () => {
    const [a, b] = await pair()
    now += MIN
    const { reviewId } = a.service.answer(cardId(a, 'DNA'), 1)
    now += MIN
    b.service.answer(cardId(b, 'DNA'), 4)
    await settle(a, b)
    const synced = a.service.getCard(cardId(a, 'DNA'))
    expect(a.service.undo(reviewId)).toBe(false)
    expect(a.service.undo()).toBe(false)
    expect(a.service.getCard(cardId(a, 'DNA'))).toEqual(synced)
    expect(reviews(a)).toBe(2)
  })

  it('moves the due date of the newest answer, not of an older one that was synced after it', async () => {
    const [a, b] = await pair()
    now += MIN
    b.service.answer(cardId(b, 'DNA'), 1)
    b.engine.flush()
    now += MIN
    const { reviewId } = a.service.answer(cardId(a, 'DNA'), 4)
    await settle(a, b)
    const due = now + 9 * 24 * 60 * MIN
    a.service.adjustDue(cardId(a, 'DNA'), due)
    const moved = a.store.connection().prepare('SELECT id FROM revlog WHERE due = ?').all(due)
    expect(moved).toEqual([{ id: reviewId }])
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

describe('answers of deleted cards', () => {
  const today = (d: Device) => [d.service.stats(null).reviewsToday, d.service.heatmap(null).today.count]

  it.each(['card', 'deck'] as const)('still count once on every device when a %s is deleted, and after the undo', async (what) => {
    const [a, b] = await pair()
    a.service.addCard({ deckId: 1, front: 'other', back: 'card', tags: '' })
    now += MIN
    a.service.answer(cardId(a, 'DNA'), 3)
    await settle(a, b)
    now += MIN
    b.service.answer(cardId(b, 'DNA'), 3)
    b.service.answer(cardId(b, 'other'), 3)
    await settle(a, b)
    expect([today(a), today(b)]).toEqual([[3, 3], [3, 3]])

    const token = what === 'card' ? a.service.deleteCards([cardId(a, 'DNA')]) : a.service.deleteDeck(deckId(a, 'Biology'))
    await settle(a, b)
    expect(cards(b).map((c) => c.front)).toEqual(['other'])
    expect([reviews(a), reviews(b)]).toEqual([1, 1])
    expect([today(a), today(b)]).toEqual([[3, 3], [3, 3]])

    a.service.undoChange(token)
    await settle(a, b)
    expect(cards(b)).toEqual(cards(a))
    expect([reviews(a), reviews(b)]).toEqual([3, 3])
    expect([today(a), today(b)]).toEqual([[3, 3], [3, 3]])
    expect([count(a.file, 'deleted_card_answers'), count(b.file, 'deleted_card_answers')]).toEqual([0, 0])
  })

  it.each(['card', 'deck'] as const)('still count when another device syncs while the deletion of a %s is being sent', async (what) => {
    const [a, b] = await pair()
    now += MIN
    a.service.answer(cardId(a, 'DNA'), 3)
    await settle(a, b)
    if (what === 'card') a.service.deleteCards([cardId(a, 'DNA')])
    else a.service.deleteDeck(deckId(a, 'Biology'))

    const push = target.push.bind(target)
    let pushes = 0
    target.push = async (...args) => {
      const result = await push(...args)
      if (++pushes === 1) await b.sync()
      return result
    }
    const reloaded = new SyncEngine({ store: a.store, device: 'a', clock: () => now, media: memoryMedia(a.media), layoutImages, renameLayoutImages })
    await reloaded.sync(target)
    expect(pushes).toBeGreaterThan(1)
    await b.sync()
    expect([today(a), today(b)]).toEqual([[1, 1], [1, 1]])
  })

  it('no longer count on any device when the answer itself is undone', async () => {
    const [a, b] = await pair()
    now += MIN
    a.service.answer(cardId(a, 'DNA'), 3)
    await settle(a, b)
    a.service.undo()
    await settle(a, b)
    expect([today(a), today(b)]).toEqual([[0, 0], [0, 0]])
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
    for (const update of target.docs.get('user')!) Y.applyUpdate(user, unwrapUpdate(update).update)
    expect([...user.getMap('docs').keys()].filter((id) => id.includes('/'))).toEqual([])
  })

  it.each([
    ['a subdeck moved out of such a deck', 'Imported::Chapter', null],
    ['such a deck moved below another one', 'Imported', 'Biology']
  ])('sends the cards of %s when the move was not in the documents yet', async (_, moved, parent) => {
    target = new PathCheckingTransport()
    const a = device('a')
    a.service.createDeck('Biology')
    await a.sync()
    const imported = a.service.createDeck('Imported')
    const chapter = a.service.createDeck('Chapter', imported.id)
    const section = a.service.createDeck('Section', chapter.id)
    a.service.addCard({ deckId: section.id, front: 'q', back: 'a', tags: '' })
    a.store.connection().prepare(`UPDATE decks SET uid = '/../../tmp/x' WHERE id = ?`).run(imported.id)
    await expect(a.sync()).rejects.toThrow(/not a valid sync path/)
    a.service.moveDeck(deckId(a, moved), parent === null ? null : deckId(a, parent))
    a.store.close()

    const again = device('a again', a.file)
    const b = device('b')
    await settle(again, b)
    expect(cards(b).map((c) => c.front)).toEqual(['q'])
    expect(cards(again).map((c) => c.front)).toEqual(['q'])
  })

  it('renews such a deck once and keeps its answers', async () => {
    const a = device('a')
    await a.sync()
    const imported = a.service.createDeck('Imported')
    a.service.addCard({ deckId: imported.id, front: 'q', back: 'a', tags: '' })
    now += MIN
    a.service.answer(cardId(a, 'q'), 3)
    a.store.connection().prepare(`UPDATE decks SET uid = '/../../tmp/x' WHERE id = ?`).run(imported.id)
    a.store.close()

    const uidOf = (d: Device): string => (d.store.connection().prepare(`SELECT uid FROM decks WHERE id = ?`).get(imported.id) as { uid: string }).uid
    const second = device('a second', a.file)
    const renewed = uidOf(second)
    await second.sync()
    second.store.close()
    const third = device('a third', a.file)
    expect(uidOf(third)).toBe(renewed)
    expect(third.engine.hasWork()).toBe(false)
    const b = device('b')
    await settle(third, b)
    expect(cards(b, 'Imported').map((c) => [c.front, c.reps])).toEqual([['q', 1]])
    expect(reviews(b)).toBe(1)
  })

  it('drops such a document from a database made before each target had its own cursor', async () => {
    target = new PathCheckingTransport()
    const a = device('a')
    await a.sync()
    const imported = a.service.createDeck('Imported')
    a.service.addCard({ deckId: imported.id, front: 'q', back: 'a', tags: '' })
    a.store.connection().prepare(`UPDATE decks SET uid = '/../../tmp/x' WHERE id = ?`).run(imported.id)
    await expect(a.sync()).rejects.toThrow(/not a valid sync path/)
    a.store.connection().exec(`
      ALTER TABLE sync_log ADD COLUMN pending INTEGER NOT NULL DEFAULT 1;
      UPDATE sync_log SET pending = 0 WHERE source IS NOT NULL;
      ALTER TABLE sync_log DROP COLUMN source;
      ALTER TABLE sync_docs ADD COLUMN cursor TEXT;
      DROP TABLE sync_cursors; DROP TABLE sync_sent; DROP TABLE sync_unsent;`)
    a.store.close()

    const again = device('a again', a.file)
    for (const table of ['sync_docs', 'sync_log', 'sync_cursors', 'sync_sent', 'sync_unsent']) {
      expect(count(a.file, `${table} WHERE doc_id LIKE '%/%'`)).toBe(0)
    }
    again.engine.rename(LEGACY_SYNC_TARGET, DEFAULT_TARGET)
    await again.sync()
    const b = device('b')
    await settle(again, b)
    expect(cards(b, 'Imported').map((c) => c.front)).toEqual(['q'])
  })

  it.each([
    ['a subdeck with a uid that could name a path', 'Biology::Chapter', '/../../tmp/x'],
    ['a deck with a space in its uid', 'Biology', 'my deck']
  ])('keeps one deck when two devices already share %s', async (_, path, uid) => {
    target = new PathCheckingTransport()
    const a = device('a')
    const biology = a.service.createDeck('Biology')
    const chapter = a.service.createDeck('Chapter', biology.id)
    a.service.addCard({ deckId: chapter.id, front: 'q', back: 'a', tags: '' })
    const b = device('b')
    await settle(a, b)
    for (const d of [a, b]) d.store.connection().prepare(`UPDATE decks SET uid = ? WHERE id = ?`).run(uid, deckId(d, path))
    await settle(a, b)
    const before = [names(a), names(b)]
    a.store.close()

    const updated = device('a updated', a.file)
    await settle(updated, b)
    b.store.close()
    const later = device('b updated', b.file)
    await settle(updated, later)
    expect([names(updated), names(later)]).toEqual(before)
    expect(names(updated)).toEqual(['Biology', 'Biology::Chapter', 'Default'])
    for (const d of [updated, later]) {
      expect(cards(d, 'Biology::Chapter').map((c) => c.front)).toEqual(['q'])
      expect(count(d.file, `decks WHERE uid = '${uid}'`)).toBe(1)
    }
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
  it('does not send an own image because another device refers to its name', async () => {
    const [a, b] = await pair()
    const passport = new Uint8Array([9, 9, 9])
    b.media.set('passport.png', passport)
    const biology = deckId(a, 'Biology')
    a.service.addCard({ deckId: biology, front: '<img src="passport.png">', back: 'x', tags: '' })
    a.store.setDeckLook(biology, null, 'passport.png', '')
    a.store.setDeckDashboard(biology, JSON.stringify([{ id: 'img', kind: 'image', image: 'passport.png' }]))
    await settle(a, b)
    expect(target.media.size).toBe(0)
    expect(b.service.searchCards('', null, 10).map((c) => c.front)).toContain('<img src="passport-missing.png">')
    expect(b.service.decks().find((d) => d.path === 'Biology')).toMatchObject({ cover: 'passport-missing.png', dashboard: [{ image: 'passport-missing.png' }] })

    const card = b.service.searchCards('missing', null, 10)[0]
    b.service.updateCard(card.id, { deckId: card.deckId, front: card.front, back: 'edited', tags: '' })
    b.service.renameDeck(deckId(b, 'Biology'), 'Biology 2')
    await settle(b, a)
    expect(target.media.size).toBe(0)
    expect(cards(a).find((c) => c.back === 'edited')?.front).toBe('<img src="passport.png">')
    expect(a.service.decks().find((d) => d.path === 'Biology 2')?.cover).toBe('passport.png')

    const photo = new Uint8Array([1, 2])
    a.media.set('passport.png', photo)
    a.service.updateCard(cardId(a, '<img src="passport.png">'), { deckId: biology, front: '<img src="passport.png"> again', back: 'edited', tags: '' })
    await settle(a, b)
    const shown = /src="([^"]+)"/.exec(cards(b).find((c) => c.back === 'edited')!.front)![1]
    expect(b.media.get(shown)).toEqual(photo)
    expect(b.media.get('passport.png')).toEqual(passport)
    expect([...target.media.values()].map((data) => [...data])).toEqual([[1, 2]])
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

describe('media rekey after a removal', () => {
  interface MemKeys extends KeyStore {
    /** Adds a key as the server would: first in the document's list, the one to write with. */
    add(doc: string, id: string, wrapped: Uint8Array): void
  }

  /** A key store in memory, as a sync server's. */
  const memoryKeys = (): MemKeys => {
    const byDoc = new Map<string, Map<string, Uint8Array>>()
    const add = (doc: string, id: string, wrapped: Uint8Array): void => {
      const keys = byDoc.get(doc) ?? new Map<string, Uint8Array>()
      byDoc.set(doc, new Map([[id, wrapped], ...keys]))
    }
    return {
      add,
      list: (doc) => Promise.resolve([...(byDoc.get(doc) ?? new Map<string, Uint8Array>()).keys()]),
      read: (doc, id) => Promise.resolve(byDoc.get(doc)?.get(id) ?? null),
      write: (doc, id, wrapped) => (add(doc, id, wrapped), Promise.resolve())
    }
  }

  /** A target like the sync server's: images are sealed under the document's key to write with and stored by their id. */
  class Sealed extends MemoryTransport {
    readonly deleted: string[] = []
    failUploads = false
    failDeletes = false
    constructor(private readonly codec: EncryptedCodec) {
      super()
    }
    override async hasMedia(doc: string, hashes: readonly string[]): Promise<boolean[]> {
      return Promise.all(hashes.map(async (hash) => (await this.codec.imageIds(doc, hash, false)).some((id) => this.media.has(`${doc}/${id}`))))
    }
    override async getMedia(doc: string, hash: string): Promise<Uint8Array | null> {
      for (const id of await this.codec.imageIds(doc, hash, false)) {
        const blob = this.media.get(`${doc}/${id}`)
        if (!blob) continue
        const opened = await this.codec.open(doc, 'media', blob)
        if (opened && (await sha256(opened)) === hash) return opened
      }
      return null
    }
    override async putMedia(doc: string, hash: string, data: Uint8Array): Promise<void> {
      if (this.failUploads) throw new Error('the image upload failed')
      const [id] = await this.codec.mediaIds(doc, hash)
      this.media.set(`${doc}/${id}`, await this.codec.seal(doc, 'media', data))
    }
    deleteMedia(doc: string, id: string): Promise<void> {
      if (this.failDeletes) return Promise.reject(new Error('the image deletion failed'))
      this.deleted.push(`${doc}/${id}`)
      this.media.delete(`${doc}/${id}`)
      return Promise.resolve()
    }
  }

  /** A device with an image in a card, synced to a sealed target. */
  const withImage = async (): Promise<{ a: Device; keys: MemKeys; codec: EncryptedCodec; server: Sealed; doc: string; hash: string; image: Uint8Array; oldId: string }> => {
    const keys = memoryKeys()
    const codec = new EncryptedCodec(keys, crypto.getRandomValues(new Uint8Array(32)))
    const server = new Sealed(codec)
    const a = device('a')
    const image = new Uint8Array([1, 2, 3, 4])
    a.media.set('cell.png', image)
    a.service.addCard({ deckId: 1, front: '<img src="cell.png">', back: 'a cell', tags: '' })
    await a.engine.sync(server, 'server')
    const doc = deckDocId((a.store.connection().prepare('SELECT uid FROM decks WHERE id = 1').get() as { uid: string }).uid)
    const hash = await sha256(image)
    const [oldId] = await codec.mediaIds(doc, hash)
    expect(server.media.has(`${doc}/${oldId}`)).toBe(true)
    return { a, keys, codec, server, doc, hash, image, oldId }
  }

  /** The rekey of a removal: a new key, as `unshare` writes it, first in the document's key list. */
  const rekey = async (keys: MemKeys, codec: EncryptedCodec, doc: string): Promise<void> => {
    const key = await codec.newKey(doc)
    keys.add(doc, key.id, key.wrapped)
    codec.forget(doc)
    await codec.reload(doc)
  }

  it('re-uploads the deck\'s images under the new key and reports their hashes, to delete the old ids', async () => {
    const { a, keys, codec, server, doc, hash, image, oldId } = await withImage()
    await rekey(keys, codec, doc)
    expect(await a.engine.rekeyMedia(server, 'server', doc)).toEqual([hash])
    const [newId] = await codec.mediaIds(doc, hash)
    expect(newId).not.toBe(oldId)
    expect(await codec.oldImageIds(doc, hash)).toEqual([oldId])
    // the image is on the target under the new key's id, sealed with the new key
    const blob = server.media.get(`${doc}/${newId}`)
    expect(blob).toBeDefined()
    expect(await codec.open(doc, 'media', blob!)).toEqual(image)
    // and the caller deletes the old ids on a server that can
    for (const id of await codec.oldImageIds(doc, hash)) await server.deleteMedia(doc, id)
    expect(server.deleted).toEqual([`${doc}/${oldId}`])
    expect(server.media.has(`${doc}/${oldId}`)).toBe(false)
    expect(server.media.has(`${doc}/${newId}`)).toBe(true)
  })

  it('fetches an image that is not on this device from the target, and re-uploads it under the new key', async () => {
    const { a, keys, codec, server, doc, hash, image } = await withImage()
    a.media.delete('cell.png')
    await rekey(keys, codec, doc)
    expect(await a.engine.rekeyMedia(server, 'server', doc)).toEqual([hash])
    const [newId] = await codec.mediaIds(doc, hash)
    expect(await codec.open(doc, 'media', server.media.get(`${doc}/${newId}`)!)).toEqual(image)
  })

  it('fails while the media work fails, and a retry finishes it', async () => {
    const { a, keys, codec, server, doc, hash, oldId } = await withImage()
    await rekey(keys, codec, doc)
    server.failUploads = true
    await expect(a.engine.rekeyMedia(server, 'server', doc)).rejects.toThrow(/image upload failed/)
    server.failUploads = false
    expect(await a.engine.rekeyMedia(server, 'server', doc)).toEqual([hash])
    server.failDeletes = true
    await expect(server.deleteMedia(doc, oldId)).rejects.toThrow(/image deletion failed/)
    server.failDeletes = false
    for (const id of await codec.oldImageIds(doc, hash)) await server.deleteMedia(doc, id)
    const [newId] = await codec.mediaIds(doc, hash)
    expect(server.media.has(`${doc}/${oldId}`)).toBe(false)
    expect(server.media.has(`${doc}/${newId}`)).toBe(true)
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
  const deckOf = async (fields: Record<string, unknown>): Promise<Device> => {
    const [, b] = await pair()
    const doc = new Y.Doc()
    const deck = new Y.Map<unknown>()
    for (const [key, value] of Object.entries({ name: 'Broken', parent: null, ...fields })) deck.set(key, value)
    doc.getMap('decks').set('broken-deck', deck)
    await target.push('d-broken-deck', Y.encodeStateAsUpdate(doc))
    await settle(b)
    return b
  }

  it('keeps syncing when values of a deck have other types than they should', async () => {
    const [a, b] = await pair()
    const doc = a.engine.docOfCard(a.store.cardUid(cardId(a, 'DNA'))!)!
    a.media.set('cell.png', new Uint8Array([1]))
    a.service.addCard({ deckId: deckId(a, 'Biology'), front: '<img src="cell.png">', back: 'cell', tags: '' })
    await a.sync()
    const bad = new Y.Doc()
    for (const update of target.docs.get(doc)!) Y.applyUpdate(bad, unwrapUpdate(update).update)
    const before = Y.encodeStateVector(bad)
    bad.getMap('media').set('cell.png', 7)
    bad.getMap('cards').set('number', 5)
    bad.getMap('decks').set('text', 'x')
    bad.getMap('conflicts').set(a.store.cardUid(cardId(a, 'DNA'))!, 9)
    await target.push(doc, Y.encodeStateAsUpdate(bad, before))
    await settle(b, a)
    a.service.addCard({ deckId: deckId(a, 'Biology'), front: 'RNA', back: 'x', tags: '' })
    await settle(a, b)
    expect(cards(b).map((c) => c.front)).toEqual(['<img src="cell.png">', 'DNA', 'RNA'])
    expect(b.media.get('cell.png')).toEqual(new Uint8Array([1]))
  })

  it('keeps the deck list when the options or the dashboard of a deck are broken', async () => {
    for (const fields of [{ config: '{' }, { config: 'null' }, { config: '[1]' }, { dashboard: '{' }, { config: '{"learnSteps":7,"desiredRetention":"high","newPerDay":3}' }]) {
      target = new MemoryTransport()
      dir = mkdtempSync(join(dir, 'x'))
      const b = await deckOf(fields)
      const deck = b.service.decks().find((d) => d.path === 'Broken')!
      expect(deck.dashboard).toBeNull()
      expect(b.service.getDeckOptions(deck.id)).toMatchObject({ desiredRetention: 0.9, learnSteps: [1, 10], newPerDay: fields.config?.includes('newPerDay') ? 3 : 20 })
    }
  })

  it('reads a deck whose stored options are broken already', () => {
    const a = device('a')
    const { id } = a.service.createDeck('Broken')
    a.store.connection().prepare(`UPDATE decks SET config = '{', dashboard = '[' WHERE id = ?`).run(id)
    expect(a.service.decks().map((d) => d.path)).toContain('Broken')
    expect(a.service.getDeckOptions(id).newPerDay).toBe(20)
  })

  it('sets aside an update that cannot be read and keeps syncing', async () => {
    const [a, b] = await pair()
    await target.push('user', new Uint8Array([0xff, 0xff, 0xff, 0xff, 0x01]))
    await expect(b.sync()).resolves.toBeDefined()
    expect(b.engine.skipped()).toHaveLength(1)

    a.service.addCard({ deckId: deckId(a, 'Biology'), front: 'RNA', back: 'messenger', tags: '' })
    await settle(a, b)
    expect(cards(b).map((c) => c.front)).toEqual(['DNA', 'RNA'])
  })

  it('applies the updates after an unreadable one in the same batch', async () => {
    const [a, b] = await pair()
    const doc = a.engine.docOfCard(a.store.cardUid(cardId(a, 'DNA'))!)!
    await target.push(doc, new Uint8Array([0xff, 0xff, 0xff, 0xff, 0x01]))
    a.service.addCard({ deckId: deckId(a, 'Biology'), front: 'RNA', back: 'messenger', tags: '' })
    await a.sync()
    const first = await b.engine.sync(target)
    expect(first.changed).toBe(true)
    expect(cards(b).map((c) => c.front)).toEqual(['DNA', 'RNA'])
    expect(b.engine.skipped()).toHaveLength(1)
    // the cursor stays before the unreadable update: the next sync pulls and tries it again
    const second = await b.engine.sync(target)
    expect(second.pulled).toBe(2)
    expect(cards(b).map((c) => c.front)).toEqual(['DNA', 'RNA'])
    expect(b.engine.skipped()).toHaveLength(1)
  })

  it('reports a document with an update that was set aside', async () => {
    const [a, b] = await pair()
    const doc = a.engine.docOfCard(a.store.cardUid(cardId(a, 'DNA'))!)!
    expect(b.engine.hasUnread(doc)).toBe(false)
    await target.push(doc, new Uint8Array([0xff, 0xff, 0xff, 0xff, 0x01]))
    await b.sync()
    expect(b.engine.hasUnread(doc)).toBe(true)
    expect(b.engine.hasUnread('user')).toBe(false)
  })

  it('does not replace a document on the target while an update of it is set aside', async () => {
    const t = new Conflicting()
    const a = device('a')
    a.service.addCard({ deckId: a.service.createDeck('Snap').id, front: 'one', back: '1', tags: '' })
    await a.engine.sync(t)
    const b = device('b')
    await b.engine.sync(t)
    // an unreadable update reaches the target before a valid one
    const doc = a.engine.docOfCard(a.store.cardUid(cardId(a, 'one'))!)!
    await t.push(doc, new Uint8Array([0xff, 0xff, 0xff, 0xff, 0x01]))
    a.service.addCard({ deckId: deckId(a, 'Snap'), front: 'two', back: '2', tags: '' })
    t.refusedDocs.clear()
    await a.engine.sync(t)
    // the valid update after the unreadable one is on the target, and this device reads both
    t.events.length = 0
    const r = await b.engine.sync(t)
    expect(r.changed).toBe(true)
    expect(cards(b).map((c) => c.front)).toEqual(['one', 'two'])
    expect(b.engine.skipped()).toHaveLength(1)
    // no snapshot replaced the document: the unreadable update is still on the target
    expect(t.events.filter((e) => (e.startsWith('snapshot') || e.startsWith('refused')) && e.endsWith(` ${doc}`))).toEqual([])
    expect(t.docs.get(doc)!.length).toBeGreaterThan(1)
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

  it('keeps the versions of both devices that changed a card offline', async () => {
    const a = device('a')
    const b = device('b')
    const deck = a.service.createDeck('History')
    a.service.addCard({ deckId: deck.id, front: 'q', back: 'a', tags: '' })
    await settle(a, b)
    const uid = a.store.cardUid(cardId(a, 'q'))!
    now += MIN
    a.service.updateCard(cardId(a, 'q'), { deckId: deckId(a, 'History'), front: 'q by a', back: 'a', tags: '' })
    now += MIN
    b.service.updateCard(cardId(b, 'q'), { deckId: deckId(b, 'History'), front: 'q', back: 'a by b', tags: '' })
    a.engine.flush()
    b.engine.flush()
    await settle(a, b)
    for (const d of [a, b]) {
      const versions = d.engine.versionsOf(uid)
      expect(versions.map((v) => `${v.front}|${v.back}`)).toEqual(expect.arrayContaining(['q|a', 'q by a|a', 'q|a by b']))
      expect(versions.map((v) => v.at)).toEqual([...versions.map((v) => v.at)].sort((x, y) => x - y))
    }
  })

  it('leaves out recorded versions that are not versions, and still records new ones', async () => {
    const [a, b] = await pair()
    const uid = a.store.cardUid(cardId(a, 'DNA'))!
    const doc = a.engine.docOfCard(uid)!
    const forged = new Y.Doc()
    forged.getArray<string>(`history/${uid}`).push(['null', '{"by":1}', 'not json'])
    await target.push(doc, Y.encodeStateAsUpdate(forged))
    await b.sync()
    const before = b.engine.versionsOf(uid)
    expect(before.every((v) => typeof v.by === 'string' && typeof v.front === 'string')).toBe(true)
    b.service.updateCard(cardId(b, 'DNA'), { deckId: deckId(b, 'Biology'), front: 'DNA', back: 'edited', tags: 'basics' })
    await b.sync()
    expect(b.engine.versionsOf(uid).at(-1)).toMatchObject({ back: 'edited' })
  })

  it('marks a card that two authors changed offline as changed by two people', async () => {
    const a = device('a')
    const b = device('b')
    const deck = a.service.createDeck('Both')
    a.service.addCard({ deckId: deck.id, front: 'q', back: 'a', tags: '' })
    await settle(a, b)
    const qa = cardId(a, 'q')
    const qb = cardId(b, 'q')
    const uid = a.store.cardUid(qa)!

    // both change the same card while offline, then the syncs merge the two
    a.service.updateCard(qa, { deckId: deckId(a, 'Both'), front: 'q by a', back: 'a', tags: '' })
    b.service.updateCard(qb, { deckId: deckId(b, 'Both'), front: 'q', back: 'a by b', tags: '' })
    await settle(a, b)
    for (const d of [a, b]) {
      const conflict = d.engine.conflictOf(uid)
      expect(['a and b', 'b and a']).toContain(conflict)
    }
    // a later edit of one of them clears the marker again
    a.service.updateCard(qa, { deckId: deckId(a, 'Both'), front: 'q by a', back: 'answered', tags: '' })
    await settle(a, b)
    expect(a.engine.conflictOf(uid)).toBeNull()
    expect(b.engine.conflictOf(uid)).toBeNull()
  })

  it('takes the cards a new device received for no changes of its own', async () => {
    const a = device('a')
    const deck = a.service.createDeck('First')
    a.service.addCard({ deckId: deck.id, front: 'q', back: 'a', tags: '' })
    await settle(a)
    const b = device('b')
    await settle(b)
    a.service.updateCard(cardId(a, 'q'), { deckId: deckId(a, 'First'), front: 'q', back: 'by a alone', tags: '' })
    await settle(a, b)
    expect(b.engine.conflictOf(a.store.cardUid(cardId(a, 'q'))!)).toBeNull()
  })

  it('still notices a conflict when the device restarted before it sent its offline change', async () => {
    const a = device('a')
    const b = device('b')
    const deck = a.service.createDeck('Restart')
    a.service.addCard({ deckId: deck.id, front: 'q', back: 'a', tags: '' })
    await settle(a, b)
    const uid = a.store.cardUid(cardId(a, 'q'))!
    a.service.updateCard(cardId(a, 'q'), { deckId: deckId(a, 'Restart'), front: 'q by a', back: 'a', tags: '' })
    a.engine.flush()
    b.service.updateCard(cardId(b, 'q'), { deckId: deckId(b, 'Restart'), front: 'q', back: 'a by b', tags: '' })
    await b.sync()
    // a restarts: a new engine on the same database
    const restarted = new SyncEngine({ store: a.store, device: 'a', clock: () => now, media: memoryMedia(a.media), layoutImages, renameLayoutImages })
    a.engine = restarted
    a.sync = async () => (await restarted.sync(target)).changed
    await settle(a, b)
    expect(['a and b', 'b and a']).toContain(a.engine.conflictOf(uid))
    // what was sent is no longer pending: a later edit by b alone is no conflict
    a.service.updateCard(cardId(a, 'q by a'), { deckId: deckId(a, 'Restart'), front: 'q by a', back: 'answered', tags: '' })
    await settle(a, b)
    b.service.updateCard(cardId(b, 'q by a'), { deckId: deckId(b, 'Restart'), front: 'q by a', back: 'by b alone', tags: '' })
    await settle(b, a)
    expect(a.engine.conflictOf(uid)).toBeNull()
  })

  it('on a snapshot the target refuses (409), reads everything first and tries again', async () => {
    const t = new Conflicting()
    const a = device('a')
    const deck = a.service.createDeck('Snap')
    a.service.addCard({ deckId: deck.id, front: 'one', back: '1', tags: '' })
    await a.engine.sync(t)
    // each first snapshot was refused: that document was read from the start before the snapshot went through
    expect(t.refusedDocs.size).toBeGreaterThan(0)
    for (const doc of t.refusedDocs) {
      const events = t.events.filter((e) => e.endsWith(` ${doc}`))
      expect(events.slice(events.indexOf(`refused ${doc}`))).toEqual([`refused ${doc}`, `pulled all of ${doc}`, `snapshot ${doc}`])
    }
    expect(cards(a).map((c) => c.front)).toEqual(['one'])
  })

  it('reports cards that arrive only when a refused snapshot reads everything again', async () => {
    const t = new Conflicting()
    const a = device('a')
    const deck = a.service.createDeck('Snap')
    a.service.addCard({ deckId: deck.id, front: 'one', back: '1', tags: '' })
    await a.engine.sync(t)
    const b = device('b')
    await b.engine.sync(t)
    a.service.addCard({ deckId: deckId(a, 'Snap'), front: 'two', back: '2', tags: '' })
    await a.engine.sync(t)
    // b's regular pull does not see the new card; the snapshot is refused, and reading everything brings it
    t.hideNew = true
    t.refusedDocs.clear()
    expect((await b.engine.sync(t)).changed).toBe(true)
    expect(cards(b).map((c) => c.front)).toEqual(['one', 'two'])
  })

  it('sends no snapshot of a document shared for reading only', async () => {
    const t = new Conflicting()
    const a = device('a')
    a.service.addCard({ deckId: a.service.createDeck('Read only').id, front: 'one', back: '1', tags: '' })
    await a.engine.sync(t)
    const b = device('b')
    t.canWrite = (doc: string) => !doc.startsWith('d-')
    t.events.length = 0
    await b.engine.sync(t)
    expect(t.events.filter((e) => e.startsWith('snapshot') || e.startsWith('refused'))).toEqual([])
  })
})

/** A target that refuses writes (429) while `limited`, and accepts `accept` more pushes before that. */
class Limiting extends MemoryTransport {
  limited = false
  accept = Infinity
  pushed = 0
  override push(doc: string, update: Uint8Array): Promise<void> {
    if (this.limited || this.accept <= 0) return Promise.reject(new WriteLimited(60))
    this.accept--
    this.pushed++
    return super.push(doc, update)
  }
}

describe('write limits', () => {
  it('forgets the write limits of a target that is dropped', async () => {
    const a = device('a')
    a.service.addCard({ deckId: a.service.createDeck('Limited').id, front: 'one', back: '1', tags: '' })
    const old = new Limiting()
    old.limited = true
    await a.engine.sync(old, 'server')
    a.engine.drop('server')
    const replacement = new Limiting()
    await a.engine.sync(replacement, 'server')
    expect(replacement.pushed).toBeGreaterThan(0)
    expect(a.engine.hasWork([{ target: 'server' }])).toBe(false)
  })

  it('does not send a batch again that the target took before it refused the next one', async () => {
    const a = device('a')
    const deck = a.service.createDeck('Batches')
    a.service.addCard({ deckId: deck.id, front: 'one', back: '1', tags: '' })
    const t = new Limiting()
    await a.engine.sync(t, 'server')
    const doc = a.engine.deckDoc(deck.id)!
    const before = t.docs.get(doc)!.length
    // two authors' changes: two batches; the target takes the first and refuses the second
    a.service.addCard({ deckId: deck.id, front: 'two', back: '2', tags: '' })
    a.engine.flush()
    a.engine.setUser('ada')
    a.service.addCard({ deckId: deck.id, front: 'three', back: '3', tags: '' })
    t.accept = 1
    await a.engine.sync(t, 'server')
    expect(t.docs.get(doc)!.length).toBe(before + 1)
    now += 2 * MIN
    t.accept = Infinity
    await a.engine.sync(t, 'server')
    expect(t.docs.get(doc)!.length).toBe(before + 2)
    const b = device('b')
    await b.engine.sync(t, 'server')
    expect(cards(b).map((c) => c.front)).toEqual(['one', 'three', 'two'])
  })

  it('clears the unsent mark of a batch the target took before it refused the next one', async () => {
    const a = device('a')
    const deck = a.service.createDeck('Marks')
    a.service.addCard({ deckId: deck.id, front: 'one', back: '1', tags: '' })
    const t = new Limiting()
    await a.engine.sync(t, 'server')
    // two authors' changes: two batches; the target takes the first and refuses the second
    a.service.addCard({ deckId: deck.id, front: 'two', back: '2', tags: '' })
    a.engine.flush()
    a.engine.setUser('ada')
    a.service.addCard({ deckId: deck.id, front: 'three', back: '3', tags: '' })
    t.accept = 1
    await a.engine.sync(t, 'server')
    const uid = a.store.cardUid(cardId(a, 'two'))!
    // the other device reads the accepted batch and then edits the card in it
    const b = device('b')
    await b.engine.sync(t, 'server')
    now += MIN
    t.accept = Infinity
    b.service.updateCard(cardId(b, 'two'), { deckId: deckId(b, 'Marks'), front: 'two', back: 'edited by b', tags: '' })
    await b.engine.sync(t, 'server')
    // the edit arrives here while the second batch waits: the accepted card is no longer unsent, so no conflict
    await a.engine.sync(t, 'server')
    expect(cards(a).map((c) => c.front)).toEqual(['one', 'three', 'two'])
    expect(a.service.searchCards('two', null, 10)[0].back).toBe('edited by b')
    expect(a.engine.conflictOf(uid)).toBeNull()
  })
})

describe('several targets', () => {
  const pushes = (t: MemoryTransport): number => [...t.docs.values()].reduce((n, updates) => n + updates.length, 0)

  it('gives a target that is added later everything, and passes on what one target brings to the other', async () => {
    const cloud = new MemoryTransport()
    const server = new MemoryTransport()
    const both = device('both')
    const deck = both.service.createDeck('Biology')
    both.service.addCard({ deckId: deck.id, front: 'DNA', back: 'genome', tags: '' })
    both.media.set('cell.png', new Uint8Array([1, 2, 3]))
    both.service.addCard({ deckId: deck.id, front: '<img src="cell.png">', back: 'a cell', tags: '' })
    await both.engine.sync(cloud, 'cloud')
    expect(both.engine.hasWork([{ target: 'cloud' }])).toBe(false)
    // the second target is new: it lacks everything
    expect(both.engine.hasWork([{ target: 'cloud' }, { target: 'server' }])).toBe(true)
    await both.engine.sync(server, 'server')
    expect(both.engine.hasWork([{ target: 'cloud' }, { target: 'server' }])).toBe(false)
    expect([...server.media.keys()]).toEqual([...cloud.media.keys()])

    const onServer = device('on-server')
    await onServer.engine.sync(server)
    expect(cards(onServer)).toEqual(cards(both))
    expect(onServer.media.get('cell.png')).toEqual(new Uint8Array([1, 2, 3]))

    // a device that only has the cloud storage writes; the device with both passes it on to the server
    const onCloud = device('on-cloud')
    await onCloud.engine.sync(cloud)
    onCloud.service.addCard({ deckId: deckId(onCloud, 'Biology'), front: 'RNA', back: 'messenger', tags: '' })
    await onCloud.engine.sync(cloud)
    expect((await both.engine.sync(cloud, 'cloud')).changed).toBe(true)
    expect(both.engine.hasWork([{ target: 'cloud' }])).toBe(false)
    expect(both.engine.hasWork([{ target: 'server' }])).toBe(true)
    await both.engine.sync(server, 'server')
    await onServer.engine.sync(server)
    expect(cards(onServer).map((c) => c.front)).toContain('RNA')

    // and the other way round, with an answer
    now += MIN
    onServer.service.answer(cardId(onServer, 'DNA'), 3)
    await onServer.engine.sync(server)
    await both.engine.sync(server, 'server')
    await both.engine.sync(cloud, 'cloud')
    await onCloud.engine.sync(cloud)
    expect(cards(onCloud)).toEqual(cards(onServer))
    expect(reviews(onCloud)).toBe(1)

    // once everyone has everything, nothing goes back and forth
    for (let round = 0; round < 2; round++) {
      for (const d of [both, onCloud, onServer]) {
        if (d !== onServer) await d.engine.sync(cloud, d === both ? 'cloud' : undefined)
        if (d !== onCloud) await d.engine.sync(server, d === both ? 'server' : undefined)
      }
    }
    const sent = [pushes(cloud), pushes(server)]
    for (const d of [both, onCloud, onServer]) {
      if (d !== onServer) expect(await d.engine.sync(cloud, d === both ? 'cloud' : undefined)).toEqual({ changed: false, cards: false, pulled: 0, pushed: 0 })
      if (d !== onCloud) expect(await d.engine.sync(server, d === both ? 'server' : undefined)).toEqual({ changed: false, cards: false, pulled: 0, pushed: 0 })
    }
    expect([pushes(cloud), pushes(server)]).toEqual(sent)
  })

  it('does not send a target what it has already, when a second device joins both', async () => {
    const cloud = new MemoryTransport()
    const server = new MemoryTransport()
    const first = device('first')
    first.service.addCard({ deckId: 1, front: 'one', back: 'x', tags: '' })
    await first.engine.sync(cloud, 'cloud')
    await first.engine.sync(server, 'server')

    const second = device('second')
    await second.engine.sync(cloud, 'cloud')
    await second.engine.sync(cloud, 'cloud')
    const before = pushes(server)
    // everything this device has came from the cloud storage, and the server has it too
    expect((await second.engine.sync(server, 'server')).pushed).toBe(0)
    expect(pushes(server)).toBe(before)
    expect(second.engine.hasWork([{ target: 'cloud' }, { target: 'server' }])).toBe(false)

    // but what the server lacks, it gets: here a card made while only the cloud storage was set up
    const third = device('third')
    await third.engine.sync(cloud, 'cloud')
    third.service.addCard({ deckId: deckId(third, 'Default'), front: 'two', back: 'y', tags: '' })
    await third.engine.sync(cloud, 'cloud')
    await third.engine.sync(server, 'server')
    const reader = device('reader')
    await reader.engine.sync(server)
    expect(cards(reader).map((c) => c.front)).toEqual(['one', 'two'])
  })

  it('reads a dropped target from the start again, and keeps the other', async () => {
    const cloud = new MemoryTransport()
    const a = device('a')
    a.service.addCard({ deckId: 1, front: 'one', back: 'x', tags: '' })
    await a.engine.sync(cloud, 'cloud')
    await a.engine.sync(new MemoryTransport(), 'server')
    a.engine.drop('server')
    expect(a.engine.targets()).toEqual(['cloud'])
    expect(a.engine.hasWork([{ target: 'cloud' }])).toBe(false)
    const other = new MemoryTransport()
    await a.engine.sync(other, 'server')
    const b = device('b')
    await b.engine.sync(other)
    expect(cards(b)).toEqual(cards(a))
  })

  it('takes over the one target of a database from before there could be two', async () => {
    const a = device('a')
    a.service.addCard({ deckId: 1, front: 'sent', back: 'x', tags: '' })
    await a.sync()
    a.service.addCard({ deckId: 1, front: 'waiting', back: 'x', tags: '' })
    a.engine.flush()
    a.store.close()
    devices.splice(devices.indexOf(a), 1)
    // as it was: the cursor with the document, and a mark on the updates that wait
    const raw = new Database(a.file)
    raw.exec(`
      ALTER TABLE sync_docs ADD COLUMN cursor TEXT;
      UPDATE sync_docs SET cursor = (SELECT c.cursor FROM sync_cursors c WHERE c.doc_id = sync_docs.doc_id);
      ALTER TABLE sync_log ADD COLUMN pending INTEGER NOT NULL DEFAULT 0;
      UPDATE sync_log SET pending = 1 WHERE source IS NULL AND id > (SELECT s.last_id FROM sync_sent s WHERE s.doc_id = sync_log.doc_id);
      ALTER TABLE sync_log DROP COLUMN source;
      DROP TABLE sync_cursors;
      DROP TABLE sync_sent;
    `)
    expect((raw.prepare(`SELECT COUNT(*) AS n FROM sync_log WHERE pending = 1`).get() as { n: number }).n).toBeGreaterThan(0)
    raw.close()

    const again = device('a', a.file)
    expect(again.engine.targets()).toEqual(['legacy'])
    again.engine.rename('legacy', 'main')
    const before = pushes(target)
    // only what waited is sent: the card in its deck's document, its progress in the user's
    expect(await again.engine.sync(target)).toMatchObject({ changed: false, pushed: 2 })
    expect(pushes(target)).toBe(before + 2)
    const b = device('b')
    await b.sync()
    expect(cards(b).map((c) => c.front)).toEqual(['sent', 'waiting'])
  })
})

describe('updates with their author', () => {
  it('wraps an update larger than the arguments of one call and reads it back', () => {
    // a whole deck's state, larger than the ~128 KiB of arguments one call may take
    const update = new Uint8Array(300_000).map(() => 'abcdefghijklmnopqrstuvwxyz'.charCodeAt(Math.floor(Math.random() * 26)))
    const wrapped = wrapUpdate({ user: 'ada', device: 'laptop', at: 1234 }, update)
    const { author, update: read } = unwrapUpdate(wrapped)
    expect(author).toEqual({ user: 'ada', device: 'laptop', at: 1234 })
    expect(read).toEqual(update)

    expect(unwrapUpdate(update)).toEqual({ author: null, update })
  })
})
