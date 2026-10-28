import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Store } from '../db'
import { Service } from '../service'

const MIN = 60_000
const DAY = 86_400_000

let dir: string
let store: Store
let now: number
let service: Service

// 2026-03-10 12:00 local time
const start = new Date(2026, 2, 10, 12).getTime()

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'brainspace-'))
  store = new Store(join(dir, 'test.db'))
  now = start
  service = new Service(store, () => now)
})
afterEach(() => {
  store.close()
  rmSync(dir, { recursive: true, force: true })
})

const add = (front: string, back = 'x', deckId = 1) => service.addCard({ deckId, front, back, tags: '' })

describe('decks', () => {
  it('starts with a Default deck, and creates, renames and deletes decks', () => {
    expect(service.decks().map((d) => d.name)).toEqual(['Default'])
    const german = service.createDeck(' German ')
    expect(german.name).toBe('German')
    service.renameDeck(german.id, 'Deutsch')
    expect(service.decks().map((d) => d.name)).toEqual(['Default', 'Deutsch'])
    service.deleteDeck(german.id)
    expect(service.decks()).toHaveLength(1)
  })

  it('rejects duplicate names (any case), empty names, and deleting the last deck', () => {
    expect(() => service.createDeck('default')).toThrow('already exists')
    expect(() => service.createDeck('   ')).toThrow('empty')
    expect(() => service.deleteDeck(1)).toThrow('last deck')
  })

  it('deleting a deck removes its cards', () => {
    const d = service.createDeck('Temp')
    add('a', 'b', d.id)
    service.deleteDeck(d.id)
    expect(service.searchCards('', null)).toHaveLength(0)
  })
})

describe('cards', () => {
  it('adds, searches, edits, suspends, resets and deletes', () => {
    const card = add('Hund', 'dog')
    service.updateCard(card.id, { deckId: 1, front: 'Hund', back: 'dog (animal)', tags: 'b, a b' })
    expect(service.searchCards('animal', null)[0]).toMatchObject({ tags: 'b a', kind: 'new' })
    expect(service.searchCards('nomatch', null)).toHaveLength(0)
    expect(service.searchCards('100%', null)).toHaveLength(0) // LIKE wildcards are escaped

    service.setSuspended(card.id, true)
    expect(service.study(1).item).toBeNull()
    service.setSuspended(card.id, false)
    expect(service.study(1).item?.card.id).toBe(card.id)

    service.answer(card.id, 3)
    expect(service.searchCards('', null)[0].kind).toBe('learning')
    service.resetCard(card.id)
    expect(service.searchCards('', null)[0]).toMatchObject({ kind: 'new', reps: 0 })

    service.deleteCard(card.id)
    expect(service.searchCards('', null)).toHaveLength(0)
  })

  it('rejects empty fronts and backs', () => {
    expect(() => add('  ', 'x')).toThrow('empty')
  })
})

describe('studying', () => {
  it('walks a card through learning to review and schedules it', () => {
    const card = add('Hund', 'dog')
    expect(service.study(1).counts).toEqual({ new: 1, learning: 0, review: 0 })

    service.answer(card.id, 3) // 1m -> 10m step
    let s = service.study(1)
    expect(s.item).toBeNull()
    expect(s.nextLearningAt).toBe(now + 10 * MIN)
    expect(s.counts).toEqual({ new: 0, learning: 0, review: 0 })

    now += 10 * MIN
    s = service.study(1)
    expect(s.item?.card.id).toBe(card.id)
    expect(s.counts.learning).toBe(1)

    service.answer(card.id, 3) // graduates
    expect(service.study(1).item).toBeNull()
    const [rec] = service.searchCards('', null)
    expect(rec.kind).toBe('review')
    expect(rec.due).toBeGreaterThan(now)

    now = rec.due
    expect(service.study(1).item?.card.id).toBe(card.id)
  })

  it('shows learning before review before new cards', () => {
    const review = add('review')
    service.answer(review.id, 4) // easy: straight to review
    const learning = add('learning')
    service.answer(learning.id, 1)
    add('new')
    now += 20 * DAY
    expect(service.study(1).item?.card.id).toBe(learning.id)
    service.answer(learning.id, 4)
    expect(service.study(1).item?.card.id).toBe(review.id)
    service.answer(review.id, 3)
    expect(service.study(1).item?.card.front).toBe('new')
  })

  it('respects the daily new-card limit and resets it the next day', () => {
    for (let i = 0; i < 3; i++) add(`c${i}`)
    service.setDeckOptions(1, { ...service.getDeckOptions(1), newPerDay: 2 })
    expect(service.study(1).counts.new).toBe(2)
    for (let i = 0; i < 2; i++) service.answer(service.study(1).item!.card.id, 4)
    expect(service.study(1)).toMatchObject({ item: null, counts: { new: 0 } })
    now += DAY
    expect(service.study(1).counts.new).toBe(1)
  })

  it('applies per-deck options and rejects invalid ones', () => {
    const opts = service.getDeckOptions(1)
    expect(opts).toMatchObject({ newPerDay: 20, reviewsPerDay: 200, desiredRetention: 0.9, fsrs: true })
    service.setDeckOptions(1, { ...opts, learnSteps: [2, 20], desiredRetention: 0.85 })
    expect(service.getDeckOptions(1)).toMatchObject({ learnSteps: [2, 20], desiredRetention: 0.85 })
    expect(() => service.setDeckOptions(1, { ...opts, desiredRetention: 0.2 })).toThrow('retention')
    expect(() => service.setDeckOptions(1, { ...opts, learnSteps: [-1] })).toThrow('Steps')
    const card = add('x')
    service.setDeckOptions(1, { ...opts, learnSteps: [2, 20] })
    service.answer(card.id, 3)
    expect(service.study(1).nextLearningAt).toBe(now + 20 * MIN)
  })

  it('works with the SM-2 algorithm too', () => {
    service.setDeckOptions(1, { ...service.getDeckOptions(1), fsrs: false })
    const card = add('x')
    service.answer(card.id, 4)
    const [rec] = service.searchCards('', null)
    expect(rec.kind).toBe('review')
    expect(Math.round((rec.due - dayStartOf(now)) / DAY)).toBeGreaterThanOrEqual(3)
  })

  it('undoes the last answer, including the new-card count', () => {
    const card = add('x')
    const before = service.searchCards('', null)[0]
    service.answer(card.id, 4)
    expect(service.searchCards('', null)[0].kind).toBe('review')
    expect(service.undo()).toBe(true)
    expect(service.searchCards('', null)[0]).toMatchObject({ kind: 'new', reps: 0, due: before.due })
    expect(service.study(1).counts.new).toBe(1)
    expect(service.undo()).toBe(false)
  })

  it('records every answer in the revlog', () => {
    const card = add('x')
    service.answer(card.id, 3)
    service.answer(card.id, 1)
    const db = new Database(join(dir, 'test.db'), { readonly: true })
    const rows = db.prepare(`SELECT rating FROM revlog ORDER BY id`).all()
    db.close()
    expect(rows).toEqual([{ rating: 3 }, { rating: 1 }])
  })
})

function dayStartOf(ms: number): number {
  const d = new Date(ms - 4 * 3_600_000)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 4).getTime()
}

describe('stats', () => {
  it('summarises cards, history, retention and forecast', () => {
    const a = add('a')
    const b = add('b')
    add('c')
    service.answer(a.id, 4) // new -> review
    service.answer(b.id, 3) // new -> learning
    now += 3 * DAY
    service.answer(a.id, 3) // review, passed
    service.answer(a.id, 1) // review->relearning?, again
    const s = service.stats(null)
    expect(s.total).toBe(3)
    expect(s.newCards).toBe(1)
    expect(s.reviewsToday).toBe(2)
    expect(s.history).toHaveLength(30)
    expect(s.history.at(-1)).toMatchObject({ count: 2 })
    expect(s.history.at(-4)).toMatchObject({ count: 2 }) // two answers three days ago
    expect(s.retention).toBeCloseTo(0.5)
    expect(s.forecast).toHaveLength(30)
  })

  it('counts suspended cards separately', () => {
    const a = add('a')
    service.setSuspended(a.id, true)
    expect(service.stats(null)).toMatchObject({ total: 1, suspended: 1, newCards: 0 })
  })
})

describe('import / export', () => {
  it('exports and re-imports cards, creating decks and skipping duplicates', () => {
    add('Hund', 'dog, "the"')
    const d = service.createDeck('German')
    service.addCard({ deckId: d.id, front: 'Katze', back: 'cat', tags: 'animals' })

    const { text, count } = service.exportText(null)
    expect(count).toBe(2)
    expect(text.split('\n')[0]).toBe('front,back,tags,deck')

    const other = new Store(join(dir, 'other.db'))
    const target = new Service(other, () => now)
    expect(target.importText(text, 1)).toEqual({ added: 2, duplicates: 0, skipped: 0, decksCreated: 1 })
    expect(target.importText(text, 1)).toEqual({ added: 0, duplicates: 2, skipped: 0, decksCreated: 0 })
    const cards = target.searchCards('', null)
    expect(cards.map((c) => [c.front, c.back, c.tags, c.deckName]).sort()).toEqual([
      ['Hund', 'dog, "the"', '', 'Default'],
      ['Katze', 'cat', 'animals', 'German']
    ])
    other.close()
  })

  it('imports tab-separated text without a header into the chosen deck', () => {
    const d = service.createDeck('Plain')
    const r = service.importText('Baum\ttree\tplants\nbad row\n', d.id)
    expect(r).toMatchObject({ added: 1, skipped: 1 })
    expect(service.searchCards('', d.id)[0]).toMatchObject({ front: 'Baum', tags: 'plants' })
  })

  it('backs up a consistent database copy', async () => {
    add('Hund', 'dog')
    const file = join(dir, 'backup.db')
    await store.backup(file)
    const copy = new Store(file)
    expect(new Service(copy).searchCards('Hund', null)).toHaveLength(1)
    copy.close()
  })
})

describe('migration', () => {
  it('upgrades a version-1 database and keeps its cards', () => {
    const file = join(dir, 'v1.db')
    const db = new Database(file)
    db.exec(`
      CREATE TABLE cards (id INTEGER PRIMARY KEY, front TEXT NOT NULL, back TEXT NOT NULL, state TEXT NOT NULL,
        kind TEXT GENERATED ALWAYS AS (json_extract(state, '$.kind')) VIRTUAL, due INTEGER NOT NULL,
        reps INTEGER NOT NULL DEFAULT 0, last_review INTEGER, created_at INTEGER NOT NULL);
      CREATE TABLE revlog (id INTEGER PRIMARY KEY, card_id INTEGER NOT NULL REFERENCES cards (id) ON DELETE CASCADE,
        rating INTEGER NOT NULL, reviewed_at INTEGER NOT NULL, state_before TEXT NOT NULL, state_after TEXT NOT NULL, due INTEGER NOT NULL);
      INSERT INTO cards (front, back, state, due, created_at) VALUES ('Hund', 'dog', '{"kind":"new","position":0}', 0, 0);
    `)
    db.close()
    const old = new Store(file)
    const s = new Service(old, () => now)
    expect(s.decks()).toMatchObject([{ name: 'Default', total: 1, counts: { new: 1 } }])
    expect(s.searchCards('', null)[0]).toMatchObject({ front: 'Hund', deckName: 'Default' })
    old.close()
  })
})
