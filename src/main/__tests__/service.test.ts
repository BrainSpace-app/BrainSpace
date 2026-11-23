import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ImportedProgress } from '../../shared/csv'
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
    expect(() => service.createDeck('default', null, service.spaces()[0].id)).toThrow('already exists')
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

describe('subdecks', () => {
  const paths = () => service.decks().map((d) => d.path)

  it('nests decks in tree order, with names unique only among siblings', () => {
    const sem1 = service.createDeck('Semester 1')
    service.createDeck('Math', sem1.id)
    service.createDeck('Semester 2::Math')
    service.createDeck('Semester 10')
    expect(paths()).toEqual([
      'Default',
      'Semester 1',
      'Semester 1::Math',
      'Semester 2',
      'Semester 2::Math',
      'Semester 10'
    ])
    expect(service.decks().find((d) => d.path === 'Semester 1::Math')).toMatchObject({
      name: 'Math',
      parentId: sem1.id,
      depth: 1
    })
    expect(() => service.createDeck('math', sem1.id)).toThrow('already exists')
    expect(() => service.renameDeck(sem1.id, 'A::B')).toThrow('cannot contain')
  })

  it('studies, counts and searches a deck together with its subdecks', () => {
    const school = service.createDeck('School')
    const bio = service.createDeck('Biology', school.id)
    add('Zelle', 'cell', bio.id)
    add('Hund')
    const decks = service.decks()
    expect(decks.find((d) => d.id === school.id)).toMatchObject({ total: 1, counts: { new: 1 } })
    expect(service.study(school.id).item?.card.front).toBe('Zelle')
    expect(service.searchCards('', school.id).map((c) => [c.front, c.deckName])).toEqual([['Zelle', 'School::Biology']])
    expect(service.stats(school.id).total).toBe(1)
  })

  it('keeps an icon, a background image and the learning progress per deck', () => {
    const d = service.createDeck('Bio')
    service.setDeckLook(d.id, { icon: ' 🧬 ', cover: 'cell.jpg', description: ' Cells and genes.\nExam in July. ' })
    add('a', 'b', d.id)
    expect(service.decks().find((x) => x.id === d.id)).toMatchObject({
      icon: '🧬',
      cover: 'cell.jpg',
      description: 'Cells and genes.\nExam in July.',
      progress: { new: 1, learning: 0, young: 0, mature: 0, suspended: 0 }
    })
    expect(() => service.setDeckLook(d.id, { icon: 'abc', cover: null, description: '' })).toThrow('single emoji')
    service.setDeckLook(d.id, { icon: '', cover: null, description: '' })
    expect(service.decks().find((x) => x.id === d.id)).toMatchObject({ icon: null, cover: null })
  })

  it('moves decks, but not into themselves', () => {
    const a = service.createDeck('A')
    const b = service.createDeck('B', a.id)
    const c = service.createDeck('C')
    service.moveDeck(a.id, c.id)
    expect(paths()).toEqual(['C', 'C::A', 'C::A::B', 'Default'])
    expect(() => service.moveDeck(c.id, b.id)).toThrow('into itself')
    service.moveDeck(b.id, null)
    expect(paths()).toEqual(['B', 'C', 'C::A', 'Default'])
    service.createDeck('B', c.id)
    expect(() => service.moveDeck(b.id, c.id)).toThrow('already exists')
  })

  it('undoes deleting a deck, with its subdecks, cards, options, icon and history', () => {
    const a = service.createDeck('A')
    const b = service.createDeck('B', a.id)
    service.setDeckOptions(b.id, { ...service.getDeckOptions(b.id), newPerDay: 7 })
    service.setDeckLook(a.id, { icon: '📚', cover: null, description: '' })
    const card = add('x', 'y', b.id)
    service.answer(card.id, 3)
    const before = service.decks()
    const cardBefore = service.searchCards('x', null)

    const token = service.deleteDeck(a.id)
    expect(paths()).toEqual(['Default'])
    service.createDeck('C') // gets a new id, not A's
    service.undoChange(token)
    expect(service.decks().filter((d) => d.name !== 'C')).toEqual(before)
    expect(service.getDeckOptions(b.id).newPerDay).toBe(7)
    expect(service.searchCards('x', null)).toEqual(cardBefore)
    expect(service.heatmap(null).today.count).toBe(1)
  })

  it('restores a subdeck at the top level when its parent is gone meanwhile', () => {
    const a = service.createDeck('A')
    const b = service.createDeck('B', a.id)
    const token = service.deleteDeck(b.id)
    service.deleteDeck(a.id)
    service.undoChange(token)
    expect(paths()).toEqual(['B', 'Default'])
  })

  it('deletes a deck with its subdecks and their cards, but never every deck', () => {
    const a = service.createDeck('A')
    const b = service.createDeck('B', a.id)
    add('x', 'y', b.id)
    service.deleteDeck(a.id)
    expect(paths()).toEqual(['Default'])
    expect(service.searchCards('x', null)).toHaveLength(0)
    const root = service.createDeck('Root')
    service.moveDeck(1, root.id)
    expect(() => service.deleteDeck(root.id)).toThrow('last deck')
  })
})

describe('cards', () => {
  it('adds, searches, edits, suspends, resets and deletes', () => {
    const card = add('Hund', 'dog')
    service.updateCard(card.id, { deckId: 1, front: 'Hund', back: 'dog (animal)', tags: 'b, a b' })
    expect(service.searchCards('animal', null)[0]).toMatchObject({ tags: 'b a', kind: 'new' })
    expect(service.searchCards('nomatch', null)).toHaveLength(0)
    expect(service.searchCards('100%', null)).toHaveLength(0) // LIKE wildcards are escaped

    service.setSuspended([card.id], true)
    expect(service.study(1).item).toBeNull()
    service.setSuspended([card.id], false)
    expect(service.study(1).item).toMatchObject({ card: { id: card.id }, queue: 'new' })

    service.answer(card.id, 3)
    expect(service.searchCards('', null)[0].kind).toBe('learning')
    service.resetCards([card.id])
    expect(service.searchCards('', null)[0]).toMatchObject({ kind: 'new', reps: 0 })

    service.deleteCards([card.id])
    expect(service.searchCards('', null)).toHaveLength(0)
  })

  it('undoes deleting, suspending and resetting, for several cards at once', () => {
    const a = add('a')
    const b = add('b')
    service.answer(a.id, 3)
    const learning = service.searchCards('a', null)[0]

    const suspended = service.setSuspended([a.id, b.id], true)
    expect(service.searchCards('', null).every((c) => c.suspended)).toBe(true)
    service.undoChange(suspended)
    expect(service.searchCards('', null).some((c) => c.suspended)).toBe(false)

    const reset = service.resetCards([a.id])
    service.undoChange(reset)
    expect(service.searchCards('a', null)[0]).toEqual(learning)

    const deleted = service.deleteCards([a.id, b.id])
    expect(service.searchCards('', null)).toHaveLength(0)
    add('c') // must not take a deleted card's id
    service.undoChange(deleted)
    expect(service.searchCards('', null).map((c) => c.front).sort()).toEqual(['a', 'b', 'c'])
    expect(service.searchCards('a', null)[0]).toEqual(learning)
    expect(() => service.undoChange(deleted)).toThrow('no longer')
    // the answer to card a is part of the history again
    expect(service.heatmap(null).today.count).toBe(1)
  })

  it('moves cards to another deck, and forgets a deck with its subdecks; both can be undone', () => {
    const parent = service.createDeck('Parent')
    const child = service.createDeck('Child', parent.id)
    const a = add('a', 'x', parent.id)
    const b = add('b', 'x', child.id)
    const moved = service.moveCards([a.id, b.id], 1)
    expect(service.searchCards('', 1).map((c) => c.front).sort()).toEqual(['a', 'b'])
    service.undoChange(moved)
    expect(service.searchCards('', child.id).map((c) => c.front)).toEqual(['b'])
    expect(() => service.moveCards([a.id], 999)).toThrow('does not exist')

    service.answer(a.id, 4)
    service.answer(b.id, 4)
    const forgot = service.forgetDeck(parent.id)!
    expect(service.searchCards('', parent.id).map((c) => [c.kind, c.reps])).toEqual([['new', 0], ['new', 0]])
    expect(service.heatmap(null).today.count).toBe(2) // the history stays
    service.undoChange(forgot)
    expect(service.searchCards('', parent.id).every((c) => c.kind === 'review')).toBe(true)
    expect(service.forgetDeck(service.createDeck('Empty').id)).toBeNull()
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
    // as in Anki, a learning card due within the learn ahead limit (20 minutes) counts, and with nothing
    // else left it is shown early instead of waiting for it
    expect(s.counts).toEqual({ new: 0, learning: 1, review: 0 })
    expect(s.item?.card.id).toBe(card.id)
    expect(s.nextLearningAt).toBeNull()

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
    // a step beyond the learn ahead limit is waited for
    service.setDeckOptions(1, { ...opts, learnSteps: [2, 30] })
    service.answer(card.id, 3)
    const s = service.study(1)
    expect(s.item).toBeNull()
    expect(s.counts.learning).toBe(0)
    expect(s.nextLearningAt).toBe(now + 30 * MIN)
  })

  it('can show only the answer, per deck', () => {
    add('Hund')
    expect(service.study(1).showQuestionWithAnswer).toBe(true)
    service.setDeckOptions(1, { ...service.getDeckOptions(1), showQuestionWithAnswer: false })
    expect(service.getDeckOptions(1).showQuestionWithAnswer).toBe(false)
    expect(service.study(1).showQuestionWithAnswer).toBe(false)
    expect(service.decks()[0].showQuestionWithAnswer).toBe(false)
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

describe('cards studied without FSRS', () => {
  const known = (days: number, reviews: ImportedProgress['reviews'] = []): ImportedProgress => ({
    state: { kind: 'review', scheduledDays: days, elapsedDays: 0, easeFactor: 2.5, lapses: 0, leeched: false, memoryState: null },
    due: now,
    reps: 8,
    lastReview: now - days * DAY,
    suspended: false,
    reviews
  })
  const dueInDays = (front: string) => Math.round((service.searchCards(front, null)[0].due - now) / DAY)

  it('keeps a long interval taken over from Anki growing, instead of starting over', () => {
    store.importCards([{ front: 'Katze', back: 'cat', tags: '', deck: 'Tiere', progress: known(200) }], 1, now, 'any')
    const { id } = service.searchCards('Katze', null)[0]
    service.answer(id, 3)
    expect(dueInDays('Katze')).toBeGreaterThan(200)
  })

  it('works the memory out from the answers when the whole history came along', () => {
    const reviews: ImportedProgress['reviews'] = [
      { reviewedAt: now - 90 * DAY, rating: 3, takenMs: 0, kindBefore: 'new', due: 0 },
      { reviewedAt: now - 88 * DAY, rating: 3, takenMs: 0, kindBefore: 'review', due: 0 },
      { reviewedAt: now - 80 * DAY, rating: 3, takenMs: 0, kindBefore: 'review', due: 0 },
      { reviewedAt: now - 55 * DAY, rating: 3, takenMs: 0, kindBefore: 'review', due: 0 }
    ]
    // the same card with and without its answers: the answers say it is known better than the interval alone
    store.importCards(
      [
        { front: 'Hund', back: 'dog', tags: '', deck: 'Tiere', progress: known(55, reviews) },
        { front: 'Maus', back: 'mouse', tags: '', deck: 'Tiere', progress: known(55) }
      ],
      1,
      now,
      'any'
    )
    for (const front of ['Hund', 'Maus']) service.answer(service.searchCards(front, null)[0].id, 3)
    expect(dueInDays('Maus')).toBeGreaterThan(55)
    expect(dueInDays('Hund')).not.toBe(dueInDays('Maus'))
  })

  it('carries on from the last interval when a deck switches from SM-2 to FSRS', () => {
    service.setDeckOptions(1, { ...service.getDeckOptions(1), fsrs: false })
    const { id } = add('Vogel')
    for (const days of [0, 0, 1, 3, 8, 20]) {
      now += days * DAY
      service.answer(id, 3)
    }
    const before = dueInDays('Vogel')
    expect(before).toBeGreaterThan(30)
    now += before * DAY
    service.setDeckOptions(1, { ...service.getDeckOptions(1), fsrs: true })
    service.answer(id, 3)
    expect(dueInDays('Vogel')).toBeGreaterThan(before)
  })
})

describe('fitting FSRS to the user', () => {
  /** A repeatable random number in [0, 1). */
  const random = (seed: number) => () => (seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648
  /** Days until a new card answered "Good" twice comes back. */
  const firstInterval = (front: string) => {
    const { id } = add(front)
    service.answer(id, 3)
    service.answer(id, 3)
    return Math.round((service.searchCards(front, null)[0].due - now) / DAY)
  }

  it('does nothing before there are enough answers', async () => {
    const { id } = add('Baum')
    service.answer(id, 3)
    expect(await service.personalize()).toBe(false)
    expect(service.settings().fsrsFit).toBeUndefined()
  })

  it('shortens the intervals of someone who forgets faster than most, and leaves due dates alone', async () => {
    expect(firstInterval('before')).toBe(2)
    const next = random(7)
    const ids = Array.from({ length: 150 }, (_, i) => add(`card ${i}`).id)
    for (const id of ids) for (let i = 0; i < 2; i++) service.answer(id, 3)
    for (let round = 0; round < 4; round++) {
      now += 3 * DAY
      // half of what should be known is forgotten
      for (const id of ids) service.answer(id, next() < 0.5 ? 1 : 3)
    }
    const due = service.searchCards('card 0', null)[0].due

    expect(await service.personalize()).toBe(true)
    expect(service.settings().fsrsFit).toMatchObject({ answers: 902 })
    expect(firstInterval('after')).toBe(1)
    expect(service.searchCards('card 0', null)[0].due).toBe(due)
    // no new fit until a quarter more answers came in
    expect(await service.personalize()).toBe(false)
  })

  /** Answers that FSRS can fit to: 150 cards, of which half of what should be known is forgotten. */
  const forgetful = () => {
    const next = random(7)
    const ids = Array.from({ length: 150 }, (_, i) => add(`card ${i}`).id)
    for (const id of ids) for (let i = 0; i < 2; i++) service.answer(id, 3)
    for (let round = 0; round < 4; round++) {
      now += 3 * DAY
      for (const id of ids) service.answer(id, next() < 0.5 ? 1 : 3)
    }
  }

  it('says what the fit did, and goes back to the defaults when switched off', async () => {
    expect(service.fsrsFit()).toEqual({ enabled: true, last: null })
    forgetful()
    await service.personalize()
    expect(service.fsrsFit()).toEqual({ enabled: true, last: { answers: 900, fittedAt: now, used: true } })

    expect(service.setFsrsFitEnabled(false)).toMatchObject({ enabled: false })
    expect(firstInterval('off')).toBe(2)
    // and no fit runs while it is off
    service.resetFsrsFit()
    expect(await service.personalize()).toBe(false)

    service.setFsrsFitEnabled(true)
    expect(await service.personalize()).toBe(true)
    expect(firstInterval('on')).toBe(1)
  })

  it('fits also with cards that are new again but keep their answers, as imported from Anki', async () => {
    forgetful()
    // as an Anki package can bring them: answers in the review log, the card new (reset in Anki)
    const db = (store as unknown as { db: { prepare(sql: string): { run(...params: unknown[]): unknown } } }).db
    db.prepare(`UPDATE cards SET state = json_set(state, '$.kind', 'new') WHERE front IN ('card 0', 'card 1')`).run()
    expect(await service.personalize()).toBe(true)
  })

  it('forgets the fit on reset, until the next one', async () => {
    forgetful()
    await service.personalize()
    expect(service.resetFsrsFit()).toEqual({ enabled: true, last: null })
    expect(firstInterval('reset')).toBe(2)
    expect(await service.personalize()).toBe(true)
  })
})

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
    service.setSuspended([a.id], true)
    expect(service.stats(null)).toMatchObject({ total: 1, suspended: 1, newCards: 0 })
  })
})

describe('heatmap', () => {
  it('counts answers and time per day, with streaks', () => {
    const a = add('a')
    service.answer(a.id, 4, 5_000) // day 1
    now += DAY
    service.answer(a.id, 3, 999_999) // day 2, capped at a minute
    now += 3 * DAY
    const map = service.heatmap(null)
    expect(map.days.map((d) => [d.count, d.ms])).toEqual([
      [1, 5_000],
      [1, 60_000]
    ])
    expect(map).toMatchObject({ today: { count: 0, ms: 0 }, dailyAverage: 1, longestStreak: 2, currentStreak: 0 })
    expect(map.daysLearned).toBeCloseTo(2 / 5)
    service.answer(a.id, 3, 1_000)
    expect(service.heatmap(null)).toMatchObject({ today: { count: 1, ms: 1_000 }, currentStreak: 1 })
  })
})

describe('settings', () => {
  it('stores app-wide settings as JSON', () => {
    expect(service.settings()).toEqual({})
    service.setSetting('dashboard', [{ id: 'cards', collapsed: true }])
    service.setSetting('dashboard', [{ id: 'cards', collapsed: false }])
    expect(service.settings()).toEqual({ dashboard: [{ id: 'cards', collapsed: false }] })
    expect(() => service.setSetting('drop table', 1)).toThrow('invalid')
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
    expect(target.importText(text, 1)).toEqual({ added: 2, updated: 0, duplicates: 0, skipped: 0, decksCreated: 1 })
    expect(target.importText(text, 1)).toEqual({ added: 0, updated: 0, duplicates: 2, skipped: 0, decksCreated: 0 })
    const cards = target.searchCards('', null)
    expect(cards.map((c) => [c.front, c.back, c.tags, c.deckName]).sort()).toEqual([
      ['Hund', 'dog, "the"', '', 'Default'],
      ['Katze', 'cat', 'animals', 'German']
    ])
    other.close()
  })

  it('reads and writes Anki deck paths like Parent::Child', () => {
    const r = service.importText('front,back,tags,deck\nZelle,cell,,School::Biology\nAtom,atom,,School::Chemistry\n', 1)
    expect(r).toMatchObject({ added: 2, decksCreated: 3 })
    expect(service.decks().map((d) => [d.path, d.depth])).toEqual([
      ['Default', 0],
      ['School', 0],
      ['School::Biology', 1],
      ['School::Chemistry', 1]
    ])
    const school = service.decks().find((d) => d.name === 'School')!
    expect(service.exportText(school.id).text.trim().split('\n').slice(1)).toEqual([
      'Zelle,cell,,School::Biology',
      'Atom,atom,,School::Chemistry'
    ])
  })

  it('takes over learning progress from Anki, also for cards imported before but never studied', () => {
    const progress: ImportedProgress = {
      state: { kind: 'review', scheduledDays: 10, elapsedDays: 0, easeFactor: 2.5, lapses: 0, leeched: false, memoryState: null },
      due: now + 3 * DAY,
      reps: 4,
      lastReview: now - 7 * DAY,
      suspended: false,
      reviews: [{ reviewedAt: now - 7 * DAY, rating: 3, takenMs: 5000, kindBefore: 'review', due: now + 3 * DAY }]
    }
    const row = { front: 'Katze', back: 'cat', tags: '', deck: 'Tiere' }
    // first imported without progress (as before this version), then again with it
    expect(store.importCards([row], 1, now, 'any')).toMatchObject({ added: 1 })
    expect(store.importCards([{ ...row, progress }], 1, now, 'any')).toMatchObject({ added: 0, updated: 1, duplicates: 0 })
    expect(service.searchCards('Katze', null)[0]).toMatchObject({ kind: 'review', reps: 4, due: now + 3 * DAY })
    expect(service.stats(null).history.at(-8)?.count).toBe(1)
    // the imported answer is history, not something to undo
    expect(service.undo()).toBe(false)
    // studied since: a later import does not overwrite it
    expect(store.importCards([{ ...row, progress }], 1, now, 'any')).toMatchObject({ updated: 0, duplicates: 1 })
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

describe('spaces', () => {
  const spaceNames = () => service.spaces().map((s) => s.name)

  it('starts with the Default deck in a space of its own', () => {
    expect(service.spaces()).toMatchObject([{ name: 'Default', color: '#EF7D5F', notesFolder: 'Default', deckIds: [1], examDate: null }])
  })

  it('creates spaces at the end with the next color and a notes folder of their own', () => {
    const chem = service.createSpace(' Organic Chemistry ')
    const law = service.createSpace('Law: EU/US')
    const again = service.createSpace('organic chemistry')
    expect(spaceNames()).toEqual(['Default', 'Organic Chemistry', 'Law: EU/US', 'organic chemistry'])
    expect([chem.color, law.color]).toEqual(['#F9C74A', '#8FB3FF'])
    expect([chem.notesFolder, law.notesFolder, again.notesFolder]).toEqual(['Organic Chemistry', 'Law- EU-US', 'organic chemistry (2)'])
    expect(() => service.createSpace('  ')).toThrow('empty')
  })

  it('creates top-level decks in a space and adds up their cards, subdecks included', () => {
    const chem = service.createSpace('Chemistry')
    const bonds = service.createDeck('Bonds', null, chem.id)
    const ions = service.createDeck('Ions', bonds.id)
    const nested = service.createDeck('Reactions::SN2', null, chem.id)
    add('a', 'b', bonds.id)
    add('c', 'd', ions.id)
    add('e', 'f', nested.id)
    expect(service.decks().filter((d) => d.spaceId === chem.id).map((d) => d.path)).toEqual(['Bonds', 'Bonds::Ions', 'Reactions', 'Reactions::SN2'])
    const space = service.spaces().find((s) => s.id === chem.id)!
    expect(space.deckIds).toEqual([bonds.id, nested.parentId])
    expect([space.total, space.counts.new, space.progress.new]).toEqual([3, 3, 3])
    expect(service.createDeck('Loose').spaceId).toBeNull()
  })

  it('counts the notes in the space’s folder', () => {
    const chem = service.createSpace('Chemistry')
    const notes = [
      { kind: 'folder' as const, path: 'Chemistry', name: 'Chemistry', children: [
        { kind: 'note' as const, path: 'Chemistry/A.md', name: 'A', modified: 0 },
        { kind: 'folder' as const, path: 'Chemistry/Week 1', name: 'Week 1', children: [{ kind: 'note' as const, path: 'Chemistry/Week 1/B.md', name: 'B', modified: 0 }] }
      ] },
      { kind: 'note' as const, path: 'Inbox.md', name: 'Inbox', modified: 0 }
    ]
    expect(service.spaces(notes).find((s) => s.id === chem.id)!.noteCount).toBe(2)
  })

  it('renames, recolors, reorders and sets the exam date, checking each', () => {
    const chem = service.createSpace('Chemistry')
    service.updateSpace(chem.id, { name: 'Organic Chemistry', color: '#6FD3A8', examDate: '2026-12-12', position: -1 })
    expect(service.spaces()[0]).toMatchObject({ name: 'Organic Chemistry', color: '#6FD3A8', examDate: '2026-12-12', notesFolder: 'Chemistry' })
    service.updateSpace(chem.id, { examDate: null })
    expect(service.spaces()[0].examDate).toBeNull()
    expect(() => service.updateSpace(chem.id, { examDate: '12.12.2026' })).toThrow('exam date')
    expect(() => service.updateSpace(chem.id, { examDate: '2026-02-30' })).toThrow('exam date')
    expect(() => service.updateSpace(chem.id, { color: '#000000' as '#EF7D5F' })).toThrow('color')
    expect(() => service.updateSpace(999, { name: 'Nope' })).toThrow('does not exist')
  })

  it('deletes only the space: its decks and cards stay, in no space', () => {
    const chem = service.createSpace('Chemistry')
    const bonds = service.createDeck('Bonds', null, chem.id)
    add('a', 'b', bonds.id)
    service.deleteSpace(chem.id)
    expect(spaceNames()).toEqual(['Default'])
    expect(service.decks().find((d) => d.id === bonds.id)!.spaceId).toBeNull()
    expect(service.searchCards('', bonds.id)).toHaveLength(1)
  })

  it('moves top-level decks between spaces; a subdeck follows its top deck, and keeps the space when it moves to the top', () => {
    const chem = service.createSpace('Chemistry')
    const bonds = service.createDeck('Bonds', null, chem.id)
    const ions = service.createDeck('Ions', bonds.id)
    expect(() => service.moveDeckToSpace(ions.id, chem.id)).toThrow('top-level')
    expect(() => service.moveDeckToSpace(bonds.id, 999)).toThrow('does not exist')
    service.moveDeck(ions.id, null)
    expect(service.decks().find((d) => d.id === ions.id)!.spaceId).toBe(chem.id)
    service.moveDeck(ions.id, 1)
    expect(service.decks().find((d) => d.id === ions.id)!.spaceId).toBe(service.spaces()[0].id)
    service.moveDeckToSpace(1, chem.id)
    expect(service.spaces().map((s) => s.deckIds)).toEqual([[], [bonds.id, 1]])
    service.moveDeckToSpace(bonds.id, null)
    expect(service.spaces()[1].deckIds).toEqual([1])
  })

  it('lets each space have a top-level deck of the same name, and one outside the spaces', () => {
    const spanish = service.createSpace('Spanish')
    const french = service.createSpace('French')
    const a = service.createDeck('Vocabulary', null, spanish.id)
    const b = service.createDeck('vocabulary', null, french.id)
    const loose = service.createDeck('Vocabulary')
    expect([a.spaceId, b.spaceId, loose.spaceId]).toEqual([spanish.id, french.id, null])
    expect(() => service.createDeck('VOCABULARY', null, french.id)).toThrow('already exists here')
    expect(() => service.moveDeckToSpace(a.id, french.id)).toThrow('That space already has a deck with that name')
    expect(() => service.moveDeckToSpace(a.id, null)).toThrow('already outside the spaces')
    // undo puts a deleted deck back next to its namesakes
    service.undoChange(service.deleteDeck(a.id))
    expect(service.decks().find((d) => d.id === a.id)!.spaceId).toBe(spanish.id)
    // without its space, the deck keeps its cards under a free name
    service.deleteSpace(spanish.id)
    service.deleteSpace(french.id)
    expect(service.decks().filter((d) => d.spaceId === null).map((d) => d.name).sort()).toEqual(['Vocabulary', 'Vocabulary (2)', 'vocabulary (3)'])
  })

  it('creates a path in the space it is given, not below another space’s deck of the same name', () => {
    const a = service.createSpace('A')
    const b = service.createSpace('B')
    const math = service.createDeck('Math', null, a.id)
    const algebra = service.createDeck('Math::Algebra', null, b.id)
    expect(algebra.spaceId).toBe(b.id)
    expect(algebra.parentId).not.toBe(math.id)
    expect(service.decks().filter((d) => d.spaceId === b.id).map((d) => d.path)).toEqual(['Math', 'Math::Algebra'])
    // an existing level of the same space is used again
    expect(service.createDeck('Math::Geometry', null, b.id).parentId).toBe(algebra.parentId)
  })

  it('puts the decks an import or added cards name in the space they start from', () => {
    const chem = service.createSpace('Chemistry')
    const bonds = service.createDeck('Bonds', null, chem.id)
    service.importText('front,back,deck\nNaCl,salt,New::Sub', bonds.id)
    service.addCards('Made here', [{ front: 'q', back: 'a' }], chem.id)
    expect(service.decks().filter((d) => d.spaceId === chem.id).map((d) => d.path)).toEqual(['Bonds', 'Made here', 'New', 'New::Sub'])
    // without a space, a path finds its deck wherever it is, and a new deck is in no space
    service.addCards('New::Sub', [{ front: 'q2', back: 'a2' }])
    expect(service.decks().filter((d) => d.path === 'New::Sub')).toMatchObject([{ spaceId: chem.id, total: 2 }])
    service.addCards('Elsewhere', [{ front: 'q', back: 'a' }])
    expect(service.decks().find((d) => d.path === 'Elsewhere')!.spaceId).toBeNull()
    // a name that two spaces have needs the space
    service.createDeck('Bonds', null, service.createSpace('Physics').id)
    expect(() => service.addCards('Bonds', [{ front: 'x', back: 'y' }])).toThrow('More than one space')
    expect(service.addCards('Bonds', [{ front: 'x', back: 'y' }], chem.id)).toMatchObject({ added: 1 })
  })

  it('puts a deleted deck back in its space on undo', () => {
    const chem = service.createSpace('Chemistry')
    const bonds = service.createDeck('Bonds', null, chem.id)
    service.undoChange(service.deleteDeck(bonds.id))
    expect(service.decks().find((d) => d.id === bonds.id)!.spaceId).toBe(chem.id)
    const gone = service.deleteDeck(bonds.id)
    service.deleteSpace(chem.id)
    service.undoChange(gone)
    expect(service.decks().find((d) => d.id === bonds.id)!.spaceId).toBeNull()
  })
})

describe('collections', () => {
  it('creates collections at the end, renames them and checks the names', () => {
    const school = service.createCollection(' School ')
    const hobby = service.createCollection('Hobbies')
    service.renameCollection(hobby.id, 'Free time')
    expect(service.collections()).toEqual([
      { id: school.id, name: 'School', position: 0 },
      { id: hobby.id, name: 'Free time', position: 1 }
    ])
    expect(() => service.createCollection(' ')).toThrow('empty')
    expect(() => service.renameCollection(999, 'Nope')).toThrow('does not exist')
  })

  it('creates a space right in a collection, checking that it exists', () => {
    const school = service.createCollection('School')
    expect(service.createSpace('Chemistry', school.id).collectionId).toBe(school.id)
    expect(() => service.createSpace('Law', 999)).toThrow('collection does not exist')
    expect(service.spaces().map((s) => s.name)).toEqual(['Default', 'Chemistry'])
  })

  it('holds several spaces; a space is in at most one collection', () => {
    const school = service.createCollection('School')
    const uni = service.createCollection('University')
    const chem = service.createSpace('Chemistry')
    const law = service.createSpace('Law')
    expect(chem.collectionId).toBeNull()
    service.moveSpaceToCollection(chem.id, school.id)
    service.moveSpaceToCollection(law.id, school.id)
    service.moveSpaceToCollection(law.id, uni.id)
    const collectionOf = () => Object.fromEntries(service.spaces().map((s) => [s.name, s.collectionId]))
    expect(collectionOf()).toEqual({ Default: null, Chemistry: school.id, Law: uni.id })
    service.moveSpaceToCollection(law.id, null)
    expect(collectionOf().Law).toBeNull()
    expect(() => service.moveSpaceToCollection(chem.id, 999)).toThrow('collection does not exist')
    expect(() => service.moveSpaceToCollection(999, school.id)).toThrow('space does not exist')
  })

  it('deletes only the collection: its spaces and their decks stay, in no collection', () => {
    const school = service.createCollection('School')
    const chem = service.createSpace('Chemistry')
    const bonds = service.createDeck('Bonds', null, chem.id)
    service.moveSpaceToCollection(chem.id, school.id)
    service.deleteCollection(school.id)
    expect(service.collections()).toEqual([])
    expect(service.spaces().find((s) => s.id === chem.id)).toMatchObject({ collectionId: null, deckIds: [bonds.id] })
  })
})

describe('migration', () => {
  it('turns each top-level deck of a database from before spaces into a space, keeping subdecks and cards', () => {
    store.close()
    // a database as the previous version left it: no spaces, decks without a space
    const raw = new Database(join(dir, 'test.db'))
    raw.exec(`
      PRAGMA foreign_keys = OFF;
      DROP TABLE spaces;
      DROP INDEX decks_name;
      ALTER TABLE decks DROP COLUMN space_id;
      CREATE UNIQUE INDEX decks_name ON decks (IFNULL(parent_id, 0), name COLLATE NOCASE);
      INSERT INTO decks (id, parent_id, name, created_at) VALUES (2, NULL, 'spanish', 5), (3, 2, 'Verbs', 6), (4, NULL, 'Law: EU/US', 7);
    `)
    raw.pragma('user_version = 13')
    raw.close()
    store = new Store(join(dir, 'test.db'))
    service = new Service(store, () => now)
    add('hablar', 'to speak', 3)

    expect(service.spaces()).toMatchObject([
      { name: 'Default', color: '#EF7D5F', notesFolder: 'Default', position: 0, deckIds: [1], total: 0 },
      { name: 'Law: EU/US', color: '#F9C74A', notesFolder: 'Law- EU-US', position: 1, deckIds: [4], total: 0 },
      { name: 'spanish', color: '#8FB3FF', notesFolder: 'spanish', position: 2, deckIds: [2], total: 1 }
    ])
    expect(service.decks().find((d) => d.id === 3)!.spaceId).toBe(service.spaces()[2].id)
    const check = new Database(join(dir, 'test.db'))
    expect(check.pragma('user_version', { simple: true })).toBe(16)
    check.close()
    // the same top-level name can now be used in another space
    expect(service.createDeck('Spanish', null, service.spaces()[0].id).spaceId).toBe(service.spaces()[0].id)

    // starting again changes nothing
    store.close()
    store = new Store(join(dir, 'test.db'))
    expect(new Service(store).spaces().map((s) => s.name)).toEqual(['Default', 'Law: EU/US', 'spanish'])
  })

  it.each([12, 13])('creates missing chat tables at schema version %i without losing cards or lowering the version', (version) => {
    const card = add('Keep me')
    store.close()
    const raw = new Database(join(dir, 'test.db'))
    raw.exec('DROP TABLE chat_messages; DROP TABLE chat_conversations;')
    raw.pragma(`user_version = ${version}`)
    raw.close()

    store = new Store(join(dir, 'test.db'))
    expect(new Service(store).searchCards('Keep me', null)).toMatchObject([{ id: card.id }])
    store.close()

    // A second startup is idempotent and keeps the schema version.
    store = new Store(join(dir, 'test.db'))
    const check = new Database(join(dir, 'test.db'))
    expect(check.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name IN ('chat_conversations', 'chat_messages')").get()).toEqual({ n: 2 })
    expect(check.pragma('user_version', { simple: true })).toBe(version)
    check.close()
  })

  it('upgrades version 11 without changing used daily limits or review history', () => {
    const card = add('a')
    service.setDeckOptions(1, { ...service.getDeckOptions(1), newPerDay: 1 })
    service.answer(card.id, 4)
    store.close()
    const raw = new Database(join(dir, 'test.db'))
    raw.exec('ALTER TABLE cards DROP COLUMN reset_after_review_id')
    raw.pragma('user_version = 11')
    raw.close()
    store = new Store(join(dir, 'test.db'))
    service = new Service(store, () => now)
    expect(service.study(1).item).toBeNull()
    expect(service.heatmap(1).today.count).toBe(1)
    service.resetCards([card.id])
    expect(service.study(1).item?.card.id).toBe(card.id)
    expect(service.heatmap(1).today.count).toBe(1)
  })

  it('adds the reset column to a version 12 database from another branch', () => {
    const card = add('a')
    store.close()
    const raw = new Database(join(dir, 'test.db'))
    raw.exec('ALTER TABLE cards DROP COLUMN reset_after_review_id')
    raw.close()
    store = new Store(join(dir, 'test.db'))
    service = new Service(store, () => now)
    expect(service.study(1).item?.card.id).toBe(card.id)
  })

  it('dates the resets of a database from before the reset time by their review', () => {
    const card = add('a')
    now += MIN
    service.answer(card.id, 3)
    const answeredAt = now
    now += MIN
    service.resetCards([card.id])
    store.close()
    const raw = new Database(join(dir, 'test.db'))
    for (const { name } of raw.prepare(`SELECT name FROM sqlite_schema WHERE type = 'trigger'`).all() as { name: string }[]) raw.exec(`DROP TRIGGER ${name}`)
    raw.exec('ALTER TABLE cards DROP COLUMN reset_at')
    raw.close()
    store = new Store(join(dir, 'test.db'))
    service = new Service(store, () => now)
    expect(store.connection().prepare('SELECT reset_at FROM cards WHERE id = ?').get(card.id)).toEqual({ reset_at: answeredAt })
    expect(store.answerCount()).toBe(0)
    now += MIN
    service.answer(card.id, 3)
    expect(store.answerCount()).toBe(1)
  })

  it('adds the deck file columns to a version 12 database that has the reset column', () => {
    const card = add('a')
    store.close()
    const raw = new Database(join(dir, 'test.db'))
    // that version had no sync triggers either; they refer to the uid
    for (const { name } of raw.prepare(`SELECT name FROM sqlite_schema WHERE type = 'trigger'`).all() as { name: string }[]) raw.exec(`DROP TRIGGER ${name}`)
    raw.exec(`
      DROP INDEX decks_uid; DROP INDEX cards_uid;
      ALTER TABLE decks DROP COLUMN uid; ALTER TABLE decks DROP COLUMN origin; ALTER TABLE decks DROP COLUMN base;
      ALTER TABLE cards DROP COLUMN uid; ALTER TABLE cards DROP COLUMN origin;
    `)
    raw.pragma('user_version = 12')
    raw.close()
    store = new Store(join(dir, 'test.db'))
    service = new Service(store, () => now)
    store.ensureUids([1])
    store.ensureCardUids([card.id])
    const [row] = store.cardRows([1])
    expect([row.id, typeof row.uid, row.origin]).toEqual([card.id, 'string', null])
    const [deck] = store.deckRows([1])
    expect([typeof deck.uid, deck.base]).toEqual(['string', null])
  })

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
    // ids continue after the highest one ever used, also across deleting the newest card
    const hund = s.searchCards('', null)[0]
    const katze = s.addCard({ deckId: 1, front: 'Katze', back: 'cat', tags: '' })
    expect(katze.id).toBe(hund.id + 1)
    s.deleteCards([katze.id])
    expect(s.addCard({ deckId: 1, front: 'Maus', back: 'mouse', tags: '' }).id).toBe(katze.id + 1)
    old.close()
  })

  it('keeps the review history when migrations rebuild the cards and decks tables', () => {
    const file = join(dir, 'history.db')
    const first = new Store(file)
    const s1 = new Service(first, () => now)
    const card = s1.addCard({ deckId: 1, front: 'Hund', back: 'dog', tags: '' })
    s1.answer(card.id, 3)
    s1.answer(card.id, 3)
    first.close()
    const raw = new Database(file)
    raw.exec('ALTER TABLE revlog DROP COLUMN imported')
    raw.pragma('user_version = 5') // run the table rebuilds of versions 6 and 7 again
    raw.close()
    const again = new Store(file)
    expect(new Service(again, () => now).heatmap(null).today.count).toBe(2)
    again.close()
  })

  it('turns flat "Parent::Child" deck names from earlier Anki imports into subdecks', () => {
    const file = join(dir, 'v2.db')
    new Store(file).close()
    const db = new Database(file)
    db.exec(`
      DROP TABLE decks;
      DROP TABLE settings;
      ALTER TABLE revlog DROP COLUMN taken_ms;
      ALTER TABLE revlog DROP COLUMN imported;
      CREATE TABLE decks (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE,
        config TEXT NOT NULL DEFAULT '{}', created_at INTEGER NOT NULL);
      INSERT INTO decks (id, name, created_at) VALUES (1, 'Default', 0), (2, 'Uni::Math', 0), (3, 'Uni', 0),
        (4, 'Uni::Math::Algebra', 0), (5, ' Uni :: Math ', 0);
      INSERT INTO cards (deck_id, front, back, state, due, created_at)
        VALUES (4, 'Ring', 'r', '{"kind":"new","position":0}', 0, 0), (5, 'Sum', 's', '{"kind":"new","position":1}', 0, 0);
      PRAGMA user_version = 2;
    `)
    db.close()
    const old = new Store(file)
    const s = new Service(old, () => now)
    expect(s.decks().map((d) => d.path)).toEqual(['Default', 'Uni', 'Uni::Math', 'Uni::Math::Algebra'])
    expect(s.searchCards('', null).map((c) => c.deckName).sort()).toEqual(['Uni::Math', 'Uni::Math::Algebra'])
    old.close()
  })
})

describe('recently studied decks', () => {
  it('lists the decks studying started in, newest first, a parent standing for its subdecks', () => {
    const semester = service.createDeck('Semester 3')
    const afe = service.createDeck('AFE', semester.id)
    const german = service.createDeck('German')
    const card = add('q', 'a', afe.id)
    add('Hund', 'dog', german.id)
    expect(service.recentDecks()).toEqual([])

    // answered before starting decks was recorded: the card's own deck
    service.answer(card.id, 3)
    expect(service.recentDecks()).toEqual([afe.id])

    now += 5 * MIN
    service.study(german.id)
    now += 5 * MIN
    service.study(semester.id)
    service.answer(service.study(semester.id).item!.card.id, 3)
    // Semester 3 covers the answers in AFE
    expect(service.recentDecks()).toEqual([semester.id, german.id])

    service.deleteDeck(german.id)
    expect(service.recentDecks()).toEqual([semester.id])
  })
})

describe('daily limits and order, as in Anki v3', () => {
  it.each(['new', 'review'] as const)('can study a reset deck after exhausting its %s limit, including subdecks', (kind) => {
    const parent = service.createDeck('Parent')
    const child = service.createDeck('Child', parent.id)
    for (const id of [parent.id, child.id]) {
      service.setDeckOptions(id, { ...service.getDeckOptions(id), newPerDay: 1, reviewsPerDay: 1 })
    }
    const card = add('a', 'x', child.id)
    service.answer(card.id, 4)
    if (kind === 'review') {
      now += 30 * DAY
      service.answer(card.id, 4)
    }
    expect(service.study(parent.id).item).toBeNull()
    const before = service.getCard(card.id)
    const history = service.heatmap(parent.id).today.count
    const token = service.forgetDeck(parent.id)!
    expect(service.study(parent.id)).toMatchObject({ counts: { new: 1 }, item: { queue: 'new', card: { id: card.id } } })
    expect(service.decks().filter((d) => [parent.id, child.id].includes(d.id)).map((d) => d.counts.new)).toEqual([1, 1])
    expect(service.heatmap(parent.id).today.count).toBe(history)

    service.undoChange(token)
    expect(service.getCard(card.id)).toEqual(before)
    expect(service.study(parent.id).item).toBeNull()

    service.forgetDeck(parent.id)
    store.close()
    store = new Store(join(dir, 'test.db'))
    service = new Service(store, () => now)
    expect(service.study(parent.id).item?.card.id).toBe(card.id)
    service.answer(card.id, 4)
    expect(service.study(parent.id).item).toBeNull() // answers after the reset consume the limit again
    expect(service.heatmap(parent.id).today.count).toBe(history + 1)
    service.forgetDeck(parent.id)
    expect(service.study(parent.id).item?.queue).toBe('new')
  })

  it('releases only the reset cards from daily limits and keeps zero limits in force', () => {
    service.setDeckOptions(1, { ...service.getDeckOptions(1), newPerDay: 2, reviewsPerDay: 2 })
    const a = add('a')
    const b = add('b')
    add('c')
    service.answer(a.id, 4)
    service.answer(b.id, 4)
    expect(service.study(1).counts.new).toBe(0)
    service.resetCards([a.id])
    expect(service.study(1).counts.new).toBe(1)
    expect(service.study(1).item?.card.id).toBe(a.id)
    service.answer(a.id, 4)
    expect(service.study(1).item).toBeNull()
    service.resetCards([a.id])
    service.setDeckOptions(1, { ...service.getDeckOptions(1), newPerDay: 0 })
    expect(service.study(1).item).toBeNull()
    expect(service.heatmap(1).today.count).toBe(3)
  })

  /** Makes `n` review cards in the deck, due today. */
  const reviews = (n: number, deckId = 1): void => {
    for (let i = 0; i < n; i++) service.answer(add(`r${i}`, 'x', deckId).id, 4)
    now += 30 * DAY
  }

  it('spreads new cards evenly between the reviews', () => {
    reviews(6)
    for (let i = 0; i < 2; i++) add(`n${i}`)
    const order: string[] = []
    for (let s = service.study(1); s.item; s = service.study(1)) {
      order.push(s.item.queue)
      service.answer(s.item.card.id, 4)
    }
    expect(order).toEqual(['review', 'review', 'review', 'new', 'review', 'review', 'review', 'new'])
  })

  it('lets the review limit cap new cards', () => {
    reviews(3)
    for (let i = 0; i < 5; i++) add(`n${i}`)
    service.setDeckOptions(1, { ...service.getDeckOptions(1), reviewsPerDay: 5, newPerDay: 20 })
    expect(service.study(1).counts).toMatchObject({ review: 3, new: 2 })
  })

  it("applies each subdeck's limits when studying its parent", () => {
    const parent = service.createDeck('Parent')
    const a = service.createDeck('A', parent.id)
    const b = service.createDeck('B', parent.id)
    for (let i = 0; i < 5; i++) add(`a${i}`, 'x', a.id)
    for (let i = 0; i < 5; i++) add(`b${i}`, 'x', b.id)
    service.setDeckOptions(a.id, { ...service.getDeckOptions(a.id), newPerDay: 2 })
    service.setDeckOptions(parent.id, { ...service.getDeckOptions(parent.id), newPerDay: 6 })
    // decks are gathered in order: 2 from A (its own limit), then 4 from B (what is left of the parent's 6)
    expect(service.study(parent.id).counts.new).toBe(6)
    const seen: number[] = []
    for (let s = service.study(parent.id); s.item; s = service.study(parent.id)) {
      seen.push(service.getCard(s.item.card.id).deckId)
      service.answer(s.item.card.id, 4)
    }
    expect(seen).toEqual([a.id, a.id, b.id, b.id, b.id, b.id])
    // A on its own still has its limit of 2, used up today
    expect(service.study(a.id).counts.new).toBe(0)
  })

  it('shows the reviews of a day in a random order that stays the same that day', () => {
    reviews(12)
    const first = service.study(1).item!.card.front
    expect(service.study(1).item!.card.front).toBe(first)
    const fronts: string[] = []
    for (let s = service.study(1); s.item; s = service.study(1)) {
      fronts.push(s.item.card.front)
      service.answer(s.item.card.id, 3)
    }
    expect(fronts).toHaveLength(12)
    expect(fronts).not.toEqual([...fronts].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1))))
  })

  it('tags a leech after 8 lapses, and suspends it when the deck says so', () => {
    const card = add('hard one')
    service.answer(card.id, 4)
    const lapse = (): { leech: boolean } => {
      now = service.getCard(card.id).due
      const r = service.answer(card.id, 1)
      // relearn, back to review
      now += 11 * 60_000
      service.answer(card.id, 3)
      return r
    }
    const leeches = Array.from({ length: 8 }, lapse).map((r) => r.leech)
    expect(leeches).toEqual([false, false, false, false, false, false, false, true])
    expect(service.getCard(card.id)).toMatchObject({ tags: 'leech', suspended: false })

    service.setDeckOptions(1, { ...service.getDeckOptions(1), leechAction: 'suspend' })
    for (let i = 0; i < 3; i++) lapse()
    now = service.getCard(card.id).due
    expect(service.answer(card.id, 1).leech).toBe(true) // the 12th lapse
    expect(service.getCard(card.id).suspended).toBe(true)
  })
})

describe('review findings of PR #8', () => {
  const revlogCount = (cardId?: number): number => {
    const db = new Database(join(dir, 'test.db'), { readonly: true })
    const row = db.prepare(`SELECT COUNT(*) AS n FROM revlog WHERE (? IS NULL OR card_id = ?)`).get(cardId ?? null, cardId ?? null) as { n: number }
    db.close()
    return row.n
  }

  it('never gives a deleted review its id to another one, so undoing a deletion keeps the history', () => {
    const a = add('A')
    const b = add('B')
    service.answer(a.id, 3)
    const token = service.deleteCards([a.id])
    service.answer(b.id, 3)
    service.undoChange(token)
    expect(revlogCount(a.id)).toBe(1)
    expect(revlogCount(b.id)).toBe(1)
  })

  it('keeps the history of a database that already reused ids, and starts the numbering after the highest', () => {
    const file = join(dir, 'reuse.db')
    const first = new Store(file)
    const s1 = new Service(first, () => now)
    const c = s1.addCard({ deckId: 1, front: 'x', back: 'y', tags: '' })
    s1.answer(c.id, 3)
    s1.answer(c.id, 3)
    first.close()
    // as before the fix: ids without AUTOINCREMENT, and no sequence
    const raw = new Database(file)
    raw.exec(`
      CREATE TABLE revlog_old AS SELECT * FROM revlog;
      DROP TABLE revlog;
      CREATE TABLE revlog (id INTEGER PRIMARY KEY, card_id INTEGER NOT NULL REFERENCES cards (id) ON DELETE CASCADE,
        rating INTEGER NOT NULL, reviewed_at INTEGER NOT NULL, state_before TEXT NOT NULL, state_after TEXT NOT NULL,
        due INTEGER NOT NULL, prev_due INTEGER, prev_last_review INTEGER, taken_ms INTEGER NOT NULL DEFAULT 0,
        imported INTEGER NOT NULL DEFAULT 0);
      INSERT INTO revlog SELECT id, card_id, rating, reviewed_at, state_before, state_after, due, prev_due, prev_last_review, taken_ms, imported FROM revlog_old;
      DROP TABLE revlog_old;
      CREATE INDEX revlog_card ON revlog (card_id);
    `)
    raw.exec('ALTER TABLE cards DROP COLUMN reset_after_review_id')
    raw.pragma('user_version = 10')
    raw.close()
    const again = new Store(file)
    const s2 = new Service(again, () => now)
    expect(s2.heatmap(null).today.count).toBe(2)
    const token = s2.deleteCards([c.id])
    const d = s2.addCard({ deckId: 1, front: 'z', back: 'z', tags: '' })
    s2.answer(d.id, 3)
    s2.undoChange(token)
    expect(s2.heatmap(null).today.count).toBe(3)
    again.close()
  })

  it('puts a leech back as it was when its answer is undone', () => {
    service.setDeckOptions(1, { ...service.getDeckOptions(1), leechAction: 'suspend' })
    const card = add('hard one')
    service.answer(card.id, 4)
    const lapse = (): { leech: boolean } => {
      now = service.getCard(card.id).due
      const r = service.answer(card.id, 1)
      if (!r.leech) {
        now += 11 * MIN
        service.answer(card.id, 3)
      }
      return r
    }
    for (let i = 0; i < 7; i++) lapse()
    now = service.getCard(card.id).due
    expect(service.answer(card.id, 1)).toEqual({ leech: true, suspended: true })
    expect(service.getCard(card.id)).toMatchObject({ suspended: true, tags: 'leech' })
    expect(service.undo()).toBe(true)
    // back in the study queue, without the tag the answer added
    expect(service.getCard(card.id)).toMatchObject({ suspended: false, tags: '' })
    expect(service.study(1).item?.card.id).toBe(card.id)
  })

  it('leaves a leech tag and a suspension alone that were not made by the undone answer', () => {
    const card = add('x')
    service.updateCard(card.id, { deckId: 1, front: 'x', back: 'a', tags: 'leech other' })
    service.answer(card.id, 3)
    service.undo()
    expect(service.getCard(card.id).tags).toBe('leech other')
  })

  it('shows intervals with the options of the card\'s own deck when studying its parent', () => {
    const parent = service.createDeck('Parent')
    const child = service.createDeck('Child', parent.id)
    service.setDeckOptions(child.id, { ...service.getDeckOptions(child.id), learnSteps: [60, 120] })
    const card = add('q', 'a', child.id)
    const shown = service.study(parent.id).item!
    expect(shown.card.id).toBe(card.id)
    // Good moves on to the second step, 2 hours, as answering will really do
    expect(shown.intervals[2]).toBe('2h')
    service.answer(card.id, 3)
    expect(service.getCard(card.id).due).toBe(now + 120 * MIN)
  })

  it('refuses to move a card to a deck that does not exist, and leaves it where it was', () => {
    const card = add('x')
    expect(() => service.updateCard(card.id, { deckId: 9999, front: 'x', back: 'y', tags: '' })).toThrow('does not exist')
    expect(service.getCard(card.id)).toMatchObject({ deckId: 1, back: 'x' })
  })

  it('keeps a moved card visible when undoing the move after its old deck was deleted', () => {
    const a = service.createDeck('A')
    const b = service.createDeck('B')
    const card = add('x', 'y', a.id)
    const token = service.moveCards([card.id], b.id)
    service.deleteDeck(a.id)
    const { relocated } = service.undoChange(token)
    // the old deck is gone, so the card stays where it is, and shows up in lists and in study
    expect(relocated).toBe(1)
    expect(service.getCard(card.id).deckId).toBe(b.id)
    expect(service.searchCards('x', null)).toHaveLength(1)
    expect(service.study(b.id).counts.new).toBe(1)
  })

  it('restores a deleted card into a deck that exists when its deck was deleted meanwhile', () => {
    const gone = service.createDeck('Gone')
    const card = add('x', 'y', gone.id)
    const token = service.deleteCards([card.id])
    service.deleteDeck(gone.id)
    expect(service.undoChange(token).relocated).toBe(1)
    const restored = service.searchCards('x', null)
    expect(restored).toHaveLength(1)
    expect(service.decks().some((d) => d.id === restored[0].deckId)).toBe(true)
  })

  it('does not relocate cards whose deck still exists', () => {
    const card = add('x')
    const token = service.setSuspended([card.id], true)
    expect(service.undoChange(token).relocated).toBe(0)
  })
})


describe('shared content folders', () => {
  const folders = [{ kind: 'folder' as const, path: 'Chemistry', name: 'Chemistry', children: [
    { kind: 'folder' as const, path: 'Chemistry/Basics', name: 'Basics', children: [] }
  ] }]

  it('persists folder placement and keeps study subdecks together', () => {
    const space = service.createSpace('Chemistry')
    const deck = service.createDeck('Bonding', null, space.id)
    const child = service.createDeck('Ions', deck.id)
    service.moveDeckToFolder(deck.id, 'Chemistry/Basics', folders)
    const reopened = new Service(store, () => now)
    expect(reopened.decks().find((d) => d.id === deck.id)?.folderPath).toBe('Chemistry/Basics')
    expect(reopened.decks().find((d) => d.id === child.id)?.parentId).toBe(deck.id)
    service.moveDeckToFolder(child.id, 'Chemistry/Basics', folders)
    expect(service.decks().find((d) => d.id === child.id)).toMatchObject({ parentId: null, spaceId: space.id, folderPath: 'Chemistry/Basics' })
    service.moveDeckToFolder(deck.id, null, folders)
    expect(service.decks().find((d) => d.id === deck.id)?.folderPath).toBeNull()
  })

  it('rejects invalid destinations without changing the deck', () => {
    const space = service.createSpace('Chemistry')
    const deck = service.createDeck('Bonding', null, space.id)
    service.moveDeckToFolder(deck.id, 'Chemistry/Basics', folders)
    for (const path of ['Chemistry/Missing', 'Other/Basics', 'ChemistryElsewhere'])
      expect(() => service.moveDeckToFolder(deck.id, path, folders)).toThrow('Choose a folder')
    expect(service.decks().find((d) => d.id === deck.id)?.folderPath).toBe('Chemistry/Basics')
  })

  it('tracks folder renames and moves, and returns decks to Contents after trashing a folder', () => {
    const space = service.createSpace('Chemistry')
    const deck = service.createDeck('Bonding', null, space.id)
    service.moveDeckToFolder(deck.id, 'Chemistry/Basics', folders)
    service.relocateDeckFolders('Chemistry/Basics', 'Chemistry/Week 1/Basics')
    expect(service.decks().find((d) => d.id === deck.id)?.folderPath).toBe('Chemistry/Week 1/Basics')
    service.relocateDeckFolders('Chemistry/Week 1', null)
    expect(service.decks().find((d) => d.id === deck.id)?.folderPath).toBeNull()
    expect(service.decks().find((d) => d.id === deck.id)).toBeDefined()
  })

  it('clears old folder placement when moving into a deck or another space', () => {
    const space = service.createSpace('Chemistry')
    const other = service.createSpace('Physics')
    const deck = service.createDeck('Bonding', null, space.id)
    const parent = service.createDeck('Parent', null, space.id)
    service.moveDeckToFolder(deck.id, 'Chemistry/Basics', folders)
    service.moveDeck(deck.id, parent.id)
    service.moveDeck(deck.id, null)
    expect(service.decks().find((d) => d.id === deck.id)?.folderPath).toBeNull()
    service.moveDeckToFolder(deck.id, 'Chemistry/Basics', folders)
    service.moveDeckToSpace(deck.id, other.id)
    expect(service.decks().find((d) => d.id === deck.id)?.folderPath).toBeNull()
  })
})

describe('card graph', () => {
  it('builds the graph of a deck with its subdecks, or of all decks', () => {
    const gpu = service.createDeck('GPU')
    const cuda = service.createDeck('CUDA', gpu.id)
    const a = add('How are CUDA threads grouped into blocks?', 'In blocks of CUDA threads', cuda.id)
    const b = add('What do CUDA threads in a block share?', 'Shared memory of the block', cuda.id)
    const other = add('Capital of France?', 'Paris')

    const deck = service.cardGraph(gpu.id)
    expect(deck.nodes.map((n) => n.id)).toEqual([a.id, b.id])
    expect(deck.edges.map((e) => [e.source, e.target])).toEqual([[a.id, b.id]])
    expect(deck.topics).toHaveLength(1)

    expect(service.cardGraph(null).nodes.map((n) => n.id)).toEqual([a.id, b.id, other.id])
  })

  it('remembers the topics and the places of their discs between openings', () => {
    const a = add('How are CUDA threads grouped into blocks?', 'In blocks of CUDA threads')
    const b = add('What do CUDA threads in a block share?', 'Shared memory of the block')
    const made = { ...service.cardGraph(null), method: 'tfidf', notice: null }
    const first = service.rememberGraph(null, made)
    expect(first.positions).toEqual({})
    const topic = first.nodes.find((n) => n.id === a.id)!.topic!
    service.saveGraphPositions(null, 'tfidf', { [topic]: [12, 34] })

    // the same cards in another order of topics: the same ids, and the place
    const again = service.rememberGraph(null, { ...made, topics: made.topics.map((t) => ({ ...t, id: t.id + 7 })), nodes: made.nodes.map((n) => ({ ...n, topic: n.topic === null ? null : n.topic + 7 })) })
    expect(again.nodes.find((n) => n.id === b.id)!.topic).toBe(topic)
    expect(again.positions).toEqual({ [topic]: [12, 34] })
    // another deck or method is remembered apart
    expect(service.rememberGraph(null, { ...made, method: 'other/method' }).positions).toEqual({})
  })

  it('forgets what it remembers of a deck once the deck is gone', () => {
    const deck = service.createDeck('Gone soon')
    add('How are CUDA threads grouped into blocks?', 'In blocks of CUDA threads', deck.id)
    add('What do CUDA threads in a block share?', 'Shared memory of the block', deck.id)
    const made = { ...service.cardGraph(deck.id), method: 'tfidf', notice: null }
    const topic = service.rememberGraph(deck.id, made).topics[0].id
    service.saveGraphPositions(deck.id, 'tfidf', { [topic]: [1, 2] })
    expect(service.rememberGraph(deck.id, made).positions).toEqual({ [topic]: [1, 2] })
    service.deleteDeck(deck.id)
    // any graph prunes it; the deck's own key is gone with it
    service.rememberGraph(null, { ...service.cardGraph(null), method: 'tfidf', notice: null })
    expect(store.graphMemory(`${deck.id}:tfidf`)).toBeNull()
    expect(store.graphMemory('all:tfidf')).not.toBeNull()
  })

  it('shows a card\'s intervals as studying it would, also when it is not due', () => {
    const deck = service.createDeck('Steps')
    service.setDeckOptions(deck.id, { ...service.getDeckOptions(deck.id), learnSteps: [60, 120] })
    const card = add('q', 'a', deck.id)
    expect(service.cardIntervals(card.id)).toEqual(service.study(deck.id).item!.intervals)
    // after Good it is in learning and not due for 2 hours; practising it from the graph can still answer it
    service.answer(card.id, 3)
    expect(service.study(deck.id).item).toBeNull()
    const [again] = service.cardIntervals(card.id)
    expect(again).toBe('1h')
    expect(() => service.cardIntervals(9999)).toThrow('not found')
  })
})

describe('card types', () => {
  const quiz = {
    type: 'choice' as const,
    question: 'Which organelle makes ATP?',
    options: [
      { text: 'Mitochondrion', correct: true },
      { text: 'Nucleus', correct: false }
    ]
  }

  it('keeps a card’s variants through editing and undo, checked when saved', () => {
    const card = service.addCard({ deckId: 1, front: 'What makes ATP?', back: 'Mitochondria', tags: '', variants: [quiz] })
    expect(service.getCard(card.id).variants).toEqual([quiz])
    // an edit without variants keeps them
    service.updateCard(card.id, { deckId: 1, front: 'What makes ATP in a cell?', back: 'Mitochondria', tags: '' })
    expect(service.getCard(card.id).variants).toEqual([quiz])
    expect(() => service.updateCard(card.id, { deckId: 1, front: 'x', back: 'y', tags: '', variants: [{ ...quiz, options: [] }] })).toThrow(
      /at least 2/
    )
    const token = service.deleteCards([card.id])
    service.undoChange(token)
    expect(service.getCard(card.id).variants).toEqual([quiz])
    service.updateCard(card.id, { deckId: 1, front: 'x', back: 'y', tags: 'cell', variants: [] })
    expect(service.getCard(card.id).variants).toEqual([])
    // setting only the variants keeps the rest of the card
    service.setCardVariants(card.id, [quiz])
    expect(service.getCard(card.id)).toMatchObject({ front: 'x', back: 'y', tags: 'cell', variants: [quiz] })
    expect(() => service.setCardVariants(card.id, [{ type: 'typed', question: '', answer: '' }])).toThrow(/empty/)
  })

  it("adds AI's types to the ones a card has by then, keeping changes made meanwhile", () => {
    const card = service.addCard({ deckId: 1, front: 'What makes ATP?', back: 'Mitochondria', tags: '', variants: [quiz] })
    // meanwhile, in the card editor: the quiz removed, a cloze added
    const cloze = { type: 'cloze' as const, text: 'The {{mitochondrion}} makes ATP.' }
    service.setCardVariants(card.id, [cloze])
    const typed = { type: 'typed' as const, question: '', answer: 'Mitochondria' }
    expect(service.addCardVariants(card.id, [typed, cloze])).toEqual([cloze, typed])
    expect(service.getCard(card.id).variants).toEqual([cloze, typed])
    service.deleteCards([card.id])
    expect(service.addCardVariants(card.id, [typed])).toBeNull()
  })

  it('changes many cards at once: saves the ones that are fine, lists the others, undoes all together', () => {
    const a = service.addCard({ deckId: 1, front: 'A', back: 'a', tags: '' })
    const b = service.addCard({ deckId: 1, front: 'B', back: 'b', tags: 'keep' })
    const cloze = { type: 'cloze' as const, text: 'The {{answer}}.' }
    const result = service.updateCards([
      { id: a.id, variants: [cloze] },
      { id: b.id, back: 'bee' },
      { id: 99999, front: 'gone' },
      { id: a.id, front: 'twice' },
      { id: b.id + 1000, variants: [{ type: 'cloze', text: 'no gap' }] }
    ])
    expect(result.updated).toEqual([a.id, b.id])
    expect(result.failed.map((f) => f.id)).toEqual([99999, a.id, b.id + 1000])
    expect(result.failed[1].error).toMatch(/twice/)
    expect(service.getCard(a.id)).toMatchObject({ front: 'A', variants: [cloze] })
    expect(service.getCard(b.id)).toMatchObject({ back: 'bee', tags: 'keep' })
    service.undoChange(result.token!)
    expect(service.getCard(a.id).variants).toEqual([])
    expect(service.getCard(b.id).back).toBe('b')
    // a card that does not pass keeps the rest from failing; with none saved there is nothing to undo
    expect(service.updateCards([{ id: a.id, variants: [{ type: 'cloze', text: 'no gap' }] }])).toMatchObject({ updated: [], token: null })
  })

  it('adds and removes tags on many cards, keeping the others, as one undoable change', () => {
    const a = service.addCard({ deckId: 1, front: 'A', back: 'a', tags: 'bio exam' })
    const b = service.addCard({ deckId: 1, front: 'B', back: 'b', tags: 'Exam' })
    const result = service.tagCards([a.id, b.id], ['week1', 'bio'], ['exam'])
    expect(result.changed).toBe(2)
    expect(service.getCard(a.id).tags).toBe('bio week1')
    expect(service.getCard(b.id).tags).toBe('week1 bio')
    expect(service.tagCards([a.id], ['bio'], [])).toEqual({ changed: 0, token: null })
    service.undoChange(result.token!)
    expect(service.getCard(a.id).tags).toBe('bio exam')
    expect(() => service.tagCards([99999], ['x'], [])).toThrow(/no card/)
  })

  it('lists the cards forgotten most, and a card\'s answers over time', () => {
    const easy = service.addCard({ deckId: 1, front: 'Easy', back: 'e', tags: '' })
    const hard = service.addCard({ deckId: 1, front: 'Hard', back: 'h', tags: '' })
    service.answer(easy.id, 3)
    // learned until it is reviewed, then forgotten: a lapse
    for (let i = 0; i < 4; i++) {
      service.answer(hard.id, 3)
      now += 20 * DAY
    }
    service.answer(hard.id, 1)
    expect(service.getCard(hard.id).lapses).toBe(1)
    expect(service.problemCards(null).map((c) => c.front)).toEqual(['Hard'])
    expect(service.cardHistory(hard.id).map((a) => a.rating)).toEqual([3, 3, 3, 3, 1])
    expect(service.cardHistory(easy.id)).toHaveLength(1)
  })

  it('exports card types to CSV only when there are some, and imports them back', () => {
    add('Plain')
    expect(service.exportText(null).text.split('\n')[0]).toBe('front,back,tags,deck')
    service.addCard({ deckId: 1, front: 'What makes ATP?', back: 'Mitochondria', tags: '', variants: [quiz] })
    const { text } = service.exportText(null)
    expect(text.split('\n')[0]).toBe('front,back,tags,deck,types')
    const other = new Store(join(dir, 'other.db'))
    try {
      new Service(other, () => now).importText(text, 1)
      expect(other.getCard(2)?.variants).toEqual([quiz])
      expect(other.getCard(1)?.variants).toEqual([])
    } finally {
      other.close()
    }
  })

  it('adds cards with variants in a batch', () => {
    service.addCards('Biology', [{ front: 'What makes ATP?', back: 'Mitochondria', variants: [quiz] }])
    expect(service.searchCards('ATP', null)[0].variants).toEqual([quiz])
    expect(() => service.addCards('Biology', [{ front: 'a', back: 'b', variants: [{ type: 'cloze', text: 'no gaps' }] }])).toThrow(/gap/)
  })

  it('studies a card in one of its types, as Settings allow, with one schedule', () => {
    for (let i = 0; i < 30; i++) service.addCard({ deckId: 1, front: `Q${i}`, back: `A${i}`, tags: '', variants: [quiz] })
    const types = new Set<string>()
    for (let i = 0; i < 30; i++) {
      const item = service.study(1).item!
      types.add(item.presentation.type)
      service.answer(item.card.id, 3)
    }
    expect([...types].sort()).toEqual(['basic', 'choice'])

    service.setSetting('cardTypes', { enabled: [], typeAnyCard: false, claudeChecks: false })
    now += 30 * DAY
    for (let i = 0; i < 10; i++) {
      const item = service.study(1).item!
      expect(item.presentation).toEqual({ type: 'basic' })
      service.answer(item.card.id, 3)
    }
  })
})
