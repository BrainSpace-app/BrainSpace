import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ImportedProgress } from '../../shared/csv'
import { Store } from '../db'
import { Notes } from '../notes'
import type { GraphMemory } from '../graphMemory'
import { Service } from '../service'
import { dayStart } from '../study'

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

describe('bookmarks', () => {
  it('bookmarks and un-bookmarks cards, several at once, without touching their schedule', () => {
    const a = add('a')
    const b = add('b')
    service.answer(a.id, 3)
    const before = service.getCard(a.id)
    expect(before.bookmarked).toBe(false)

    service.setBookmarked([a.id, b.id], true)
    expect(service.getCard(a.id)).toEqual({ ...before, bookmarked: true })
    expect(service.getCard(b.id).bookmarked).toBe(true)

    service.setBookmarked([a.id], false)
    expect(service.getCard(a.id)).toEqual(before)
    expect(service.getCard(b.id).bookmarked).toBe(true)
  })

  it('finds the bookmarked cards of several decks and their subdecks at once, and not those of others', () => {
    const sub = service.createDeck('Sub', 1)
    const other = service.createDeck('Other')
    const a = add('apple')
    const b = add('apricot', 'x', sub.id)
    const c = add('avocado', 'x', other.id)
    add('banana')
    service.setBookmarked([a.id, b.id, c.id], true)

    const fronts = (deckIds: number[]) => service.searchCards('is:bookmarked', deckIds).map((card) => card.front).sort()
    expect(fronts([1])).toEqual(['apple', 'apricot'])
    expect(fronts([sub.id, other.id])).toEqual(['apricot', 'avocado'])
    expect(fronts([1, other.id])).toEqual(['apple', 'apricot', 'avocado'])
    expect(fronts([])).toEqual([])

    service.setBookmarked([a.id], false)
    expect(fronts([1, other.id])).toEqual(['apricot', 'avocado'])
  })

  it('finds bookmarked cards with the term is:bookmarked, alone or with text, in a deck or in all', () => {
    const sub = service.createDeck('Sub')
    const a = add('apple', 'fruit')
    const b = add('apricot', 'fruit', sub.id)
    add('banana', 'fruit')
    service.setBookmarked([a.id, b.id], true)

    const fronts = (query: string, deckId: number | null = null) => service.searchCards(query, deckId).map((c) => c.front).sort()
    expect(fronts('is:bookmarked')).toEqual(['apple', 'apricot'])
    expect(fronts('IS:BOOKMARKED fruit')).toEqual(['apple', 'apricot'])
    expect(fronts('apple is:bookmarked')).toEqual(['apple'])
    expect(fronts('banana is:bookmarked')).toEqual([])
    expect(fronts('is:bookmarked', sub.id)).toEqual(['apricot'])
    expect(fronts('fruit')).toEqual(['apple', 'apricot', 'banana'])
    expect(fronts('is:bookmarkedish')).toEqual([])
  })

  it('shows the bookmark in the study session, on the answer and the question alike', () => {
    const card = add('a')
    expect(service.study(1).item).toMatchObject({ card: { id: card.id }, bookmarked: false })
    service.setBookmarked([card.id], true)
    expect(service.study(1).item).toMatchObject({ card: { id: card.id }, bookmarked: true })
  })

  it('undoes bookmarking and un-bookmarking, several cards at once', () => {
    const a = add('a')
    const b = add('b')
    const marked = service.setBookmarked([a.id, b.id], true)
    service.undoChange(marked)
    expect(service.searchCards('is:bookmarked', null)).toHaveLength(0)

    service.setBookmarked([a.id, b.id], true)
    const unmarked = service.setBookmarked([a.id, b.id], false)
    expect(service.searchCards('is:bookmarked', null)).toHaveLength(0)
    service.undoChange(unmarked)
    expect(service.searchCards('is:bookmarked', null)).toHaveLength(2)
  })

  it('undoes only the bookmark, keeping answers and edits made since', () => {
    const card = add('Q', 'A')
    const token = service.setBookmarked([card.id], true)
    service.answer(card.id, 3)
    service.updateCard(card.id, { deckId: 1, front: 'Q edited', back: 'A', tags: '' })
    const changed = service.getCard(card.id)
    service.undoChange(token)
    expect(service.getCard(card.id)).toEqual({ ...changed, bookmarked: false })
  })

  it('keeps the bookmark when a deleted card is brought back', () => {
    const card = add('a')
    service.setBookmarked([card.id], true)
    service.undoChange(service.deleteCards([card.id]))
    expect(service.getCard(card.id).bookmarked).toBe(true)
  })

  it('keeps the bookmarks of a deleted deck that is brought back', () => {
    const deck = service.createDeck('Temp')
    const card = add('a', 'x', deck.id)
    service.setBookmarked([card.id], true)
    service.undoChange(service.deleteDeck(deck.id))
    expect(service.searchCards('is:bookmarked', null)).toHaveLength(1)
  })

  it('keeps the bookmark when the card is edited, moved or answered', () => {
    const card = add('a')
    service.setBookmarked([card.id], true)
    service.updateCard(card.id, { deckId: 1, front: 'a', back: 'changed', tags: '' })
    service.moveCards([card.id], service.createDeck('Other').id)
    service.answer(card.id, 3)
    expect(service.getCard(card.id).bookmarked).toBe(true)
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
    expect(() => service.setDeckOptions(1, { ...opts, newPerDay: 5.5 })).toThrow('New cards/day must be a whole number')
    expect(() => service.setDeckOptions(1, { ...opts, reviewsPerDay: 5.5 })).toThrow('Reviews/day must be a whole number')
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

  it('undoes the answer it is asked for, not a later one', () => {
    const [a, b] = [add('a'), add('b')]
    const { reviewId } = service.answer(a.id, 3)
    now += MIN
    service.answer(b.id, 3)
    expect(service.undo(reviewId)).toBe(true)
    expect(service.getCard(a.id)).toMatchObject({ kind: 'new', reps: 0 })
    expect(service.getCard(b.id)).toMatchObject({ kind: 'learning', reps: 1 })
    expect(service.undo(reviewId)).toBe(false)
  })

  it('does not undo an answer when its card was answered again, reset or moved to another day since', () => {
    const card = add('a')
    const first = service.answer(card.id, 3)
    const second = service.answer(card.id, 3)
    expect(service.undo(first.reviewId)).toBe(false)
    expect(service.getCard(card.id).reps).toBe(2)
    expect(service.undo(second.reviewId)).toBe(true)
    expect(service.undo(first.reviewId)).toBe(true)

    now += MIN
    const beforeReset = service.answer(card.id, 3)
    now += MIN
    service.resetCards([card.id])
    const reset = service.getCard(card.id)
    expect(service.undo(beforeReset.reviewId)).toBe(false)
    expect(service.getCard(card.id)).toEqual(reset)

    now += MIN
    const moved = service.answer(card.id, 3)
    store.connection().prepare('UPDATE cards SET due = due + 1 WHERE id = ?').run(card.id)
    expect(service.undo(moved.reviewId)).toBe(false)
  })

  it('undoes an answer whose due date was adjusted', () => {
    const card = add('a')
    const { reviewId } = service.answer(card.id, 3)
    service.adjustDue(card.id, now + 5 * DAY)
    expect(service.undo(reviewId)).toBe(true)
    expect(service.getCard(card.id)).toMatchObject({ kind: 'new', reps: 0 })
  })

  it('leaves out answers from before a reset when it undoes the last one', () => {
    const [a, b] = [add('a'), add('b')]
    service.answer(a.id, 3)
    now += MIN
    service.answer(b.id, 3)
    now += MIN
    service.resetCards([b.id])
    const reset = service.getCard(b.id)
    expect(service.undo()).toBe(true)
    expect(service.getCard(a.id)).toMatchObject({ kind: 'new', reps: 0 })
    expect(service.getCard(b.id)).toEqual(reset)
    expect(service.undo()).toBe(false)
  })

  it('leaves out answers from before it was known where they were made when it undoes the last one', () => {
    const [a, b] = [add('a'), add('b')]
    service.answer(a.id, 3)
    store.close()
    const raw = new Database(join(dir, 'test.db'))
    raw.exec('ALTER TABLE revlog DROP COLUMN made_here')
    raw.close()
    store = new Store(join(dir, 'test.db'))
    service = new Service(store, () => now)
    expect(service.undo()).toBe(false)
    expect(service.getCard(a.id).reps).toBe(1)
    service.answer(b.id, 3)
    expect(service.undo()).toBe(true)
    expect(service.getCard(b.id).reps).toBe(0)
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
    store.importCards([{ front: 'Katze', back: 'cat', tags: '', deck: 'Tiere', progress: known(200) }], 1, now)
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
      now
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
    expect(store.importCards([row], 1, now)).toMatchObject({ added: 1 })
    expect(store.importCards([{ ...row, progress }], 1, now)).toMatchObject({ added: 0, updated: 1, duplicates: 0 })
    expect(service.searchCards('Katze', null)[0]).toMatchObject({ kind: 'review', reps: 4, due: now + 3 * DAY })
    expect(service.stats(null).history.at(-8)?.count).toBe(1)
    // the imported answer is history, not something to undo
    expect(service.undo()).toBe(false)
    // studied since: a later import does not overwrite it
    expect(store.importCards([{ ...row, progress }], 1, now)).toMatchObject({ updated: 0, duplicates: 1 })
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
    raw.exec('DROP TRIGGER keep_answers_of_deleted_card; ALTER TABLE cards DROP COLUMN reset_after_review_id')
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

  it('adds the bookmark column to a database from before bookmarks, with every card unmarked', () => {
    const card = add('a')
    store.close()
    const raw = new Database(join(dir, 'test.db'))
    raw.exec('DROP TRIGGER sync_cards_progress_update; ALTER TABLE cards DROP COLUMN bookmarked')
    raw.close()
    store = new Store(join(dir, 'test.db'))
    service = new Service(store, () => now)
    expect(service.getCard(card.id).bookmarked).toBe(false)
    service.setBookmarked([card.id], true)
    expect(service.searchCards('is:bookmarked', null)).toHaveLength(1)
  })

  it('adds the reset column to a version 12 database from another branch', () => {
    const card = add('a')
    store.close()
    const raw = new Database(join(dir, 'test.db'))
    raw.exec('DROP TRIGGER keep_answers_of_deleted_card; ALTER TABLE cards DROP COLUMN reset_after_review_id')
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
    raw.exec('DROP TRIGGER keep_answers_of_deleted_card; ALTER TABLE revlog DROP COLUMN imported')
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
      DROP TRIGGER keep_answers_of_deleted_card;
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

  it('charges only the first answer to the new limit when a card graduates today', () => {
    service.setDeckOptions(1, { ...service.getDeckOptions(1), newPerDay: 2 })
    const card = add('learn')
    service.answer(card.id, 1)
    now += 10 * MIN
    service.answer(card.id, 4)
    add('next')
    expect(service.decks()[0].counts.new).toBe(1)
    expect(service.study(1).counts.new).toBe(1)
  })

  it('counts shared leaf queues the same as studying a deck on its own', () => {
    const other = service.createDeck('Other')
    reviews(3)
    service.answer(service.study(1).item!.card.id, 4)
    service.answer(add('answered today').id, 1)
    add('available new')
    add('available new 2')
    add('in the other deck', 'x', other.id)
    service.setDeckOptions(1, { ...service.getDeckOptions(1), reviewsPerDay: 4, newPerDay: 2 })

    const tree = store.deckTree()
    const since = dayStart(now, tree.config(1).rolloverHour)
    const data = store.queueData(null, now, since)
    for (const allow of [{ review: true, new: true }, { review: false, new: true }, { review: true, new: false }]) {
      const single = store.studyQueue(1, now, since, tree, undefined, allow)
      const shared = store.studyQueue(1, now, since, tree, data, allow)
      expect(shared).toEqual({ counts: single.counts, card: null })
    }
    expect(store.studyQueue(1, now, since, tree, data).counts).toEqual({ new: 0, review: 2, learning: 1 })
  })

  it('matches study counts at every level with nested limits and answers today', () => {
    const child = service.createDeck('Child', 1)
    const leaf = service.createDeck('Leaf', child.id)
    reviews(4, leaf.id)
    reviews(2, 1)
    service.answer(service.study(leaf.id).item!.card.id, 4)
    service.answer(add('learning', 'x', leaf.id).id, 1)
    for (const id of [1, child.id, leaf.id]) add('new', 'x', id)
    service.setDeckOptions(leaf.id, { ...service.getDeckOptions(leaf.id), reviewsPerDay: 3 })
    service.setDeckOptions(child.id, { ...service.getDeckOptions(child.id), newPerDay: 2 })
    for (const reviewsPerDay of [4, 6, 10]) {
      service.setDeckOptions(1, { ...service.getDeckOptions(1), reviewsPerDay })
      for (const deck of service.decks()) expect(deck.counts).toEqual(service.study(deck.id).counts)
    }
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

describe('answers of deleted cards', () => {
  const today = (deckId: number | null = null) => ({
    stats: service.stats(deckId).reviewsToday,
    heatmap: service.heatmap(deckId).today.count
  })
  const both = (n: number) => ({ stats: n, heatmap: n })
  const keptAnswers = (file = join(dir, 'test.db')): number => {
    const db = new Database(file, { readonly: true })
    const row = db.prepare(`SELECT COUNT(*) AS n FROM deleted_card_answers`).get() as { n: number }
    db.close()
    return row.n
  }

  it('still count today after the card is deleted, and once after the deletion is undone', () => {
    const a = add('a')
    const b = add('b')
    service.answer(a.id, 1)
    service.answer(a.id, 3, 5000)
    service.answer(b.id, 3)
    const before = { stats: service.stats(null), heatmap: service.heatmap(null), history: service.stats(1).history }

    const token = service.deleteCards([a.id])
    expect(today()).toEqual(both(3))
    expect(today(1)).toEqual(both(3))
    expect(service.heatmap(null)).toEqual(before.heatmap)
    expect(service.stats(1).history).toEqual(before.history)

    service.undoChange(token)
    expect(service.stats(null)).toEqual(before.stats)
    expect(service.heatmap(null)).toEqual(before.heatmap)
    expect(keptAnswers()).toBe(0)

    service.deleteCards([a.id])
    expect(today()).toEqual(both(3))
  })

  it('still count after a deck with a subdeck is deleted, also in the deck above, and once after the undo', () => {
    const top = service.createDeck('Top')
    const middle = service.createDeck('Middle', top.id)
    const leaf = service.createDeck('Leaf', middle.id)
    const cards = [top, middle, leaf, leaf].map((d, i) => add(`q${i}`, 'x', d.id))
    for (const c of cards) service.answer(c.id, 3)
    service.deleteCards([cards[3].id])
    expect(today(leaf.id)).toEqual(both(2))

    const token = service.deleteDeck(middle.id)
    expect(today()).toEqual(both(4))
    expect(today(top.id)).toEqual(both(4))

    service.undoChange(token)
    expect(today()).toEqual(both(4))
    expect(today(top.id)).toEqual(both(4))
    expect(today(middle.id)).toEqual(both(3))
    expect(today(leaf.id)).toEqual(both(2))
    expect(keptAnswers()).toBe(1)

    service.deleteDeck(top.id)
    expect(today()).toEqual(both(4))
    expect(today(1)).toEqual(both(0))
  })

  it('keep the place in the daily limits, unless the card was reset before', () => {
    service.setDeckOptions(1, { ...service.getDeckOptions(1), newPerDay: 2 })
    const cards = ['a', 'b', 'c', 'd'].map((front) => add(front))
    service.answer(cards[0].id, 4)
    service.answer(cards[1].id, 4)
    expect(service.study(1).counts.new).toBe(0)

    service.deleteCards([cards[0].id])
    expect(service.study(1).counts.new).toBe(0)
    expect(service.decks()[0].counts.new).toBe(0)

    service.resetCards([cards[1].id])
    service.deleteCards([cards[1].id])
    expect(service.study(1).counts.new).toBe(1)
    expect(today()).toEqual(both(2))
  })

  it('leave the histories that FSRS is fitted to and the last answer to undo alone', () => {
    const a = add('a')
    const b = add('b')
    service.answer(b.id, 3)
    service.answer(a.id, 3)
    service.deleteCards([a.id])
    expect(store.answerCount()).toBe(1)
    expect([...store.reviewHistories().keys()]).toEqual([b.id])
    expect([...store.studiedCardDecks().keys()]).toEqual([b.id])
    expect(service.undo()).toBe(true)
    expect(service.getCard(b.id).kind).toBe('new')
    expect(today()).toEqual(both(1))
  })

  it('go with the card when they were imported, so importing it again does not count them twice', () => {
    const progress: ImportedProgress = {
      state: { kind: 'new', position: 0 },
      due: null,
      reps: 0,
      lastReview: null,
      suspended: false,
      reviews: [{ rating: 3, reviewedAt: now, kindBefore: 'new', due: now, takenMs: 1000 }]
    }
    const importIt = () => store.importCards([{ front: 'a', back: 'x', tags: '', deck: null, progress }], 1, now)
    importIt()
    expect(today()).toEqual(both(1))
    service.deleteCards(store.allCardIds())
    expect(today()).toEqual(both(0))
    importIt()
    expect(today()).toEqual(both(1))
  })

  it('are kept in a database from before they were, and in one an older version deletes from afterwards', () => {
    const a = add('a')
    const b = add('b')
    service.answer(a.id, 3)
    service.answer(b.id, 3)
    store.close()
    const file = join(dir, 'test.db')
    const old = new Database(file)
    old.exec(`
      DROP TRIGGER keep_answers_of_deleted_card; DROP TRIGGER drop_kept_answer_of_restored_card;
      DROP TRIGGER keep_parent_of_deleted_deck; DROP TRIGGER drop_kept_parent_of_restored_deck;
      DROP TABLE deleted_card_answers; DROP TABLE deleted_decks;
    `)
    old.close()

    store = new Store(file)
    service = new Service(store, () => now)
    expect(today()).toEqual(both(2))
    service.deleteCards([a.id])
    expect(today()).toEqual(both(2))
    store.close()

    const downgraded = new Database(file)
    downgraded.pragma('foreign_keys = ON')
    downgraded.prepare(`DELETE FROM cards WHERE id = ?`).run(b.id)
    expect(downgraded.prepare(`SELECT COUNT(*) AS n FROM revlog`).get()).toEqual({ n: 0 })
    downgraded.close()

    store = new Store(file)
    service = new Service(store, () => now)
    expect(today()).toEqual(both(2))
    expect(store.integrity()).toBe('ok')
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
    raw.exec('DROP TRIGGER keep_answers_of_deleted_card; ALTER TABLE cards DROP COLUMN reset_after_review_id')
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
    expect(service.answer(card.id, 1)).toEqual({ reviewId: expect.any(Number) as number, leech: true, suspended: true })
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

  it('restores a deleted card into a new deck when no deck is left', () => {
    const imported = service.createDeck('Imported')
    const card = add('x', 'y', imported.id)
    const token = service.deleteCards([card.id])
    service.deleteDeck(1)
    // undoing the import that added the deck, which is empty now, leaves no deck at all
    store.undoImport({ cards: { cards: [], reviews: [] }, decks: [], addedCards: [], addedDecks: [imported.id] })
    expect(service.decks()).toHaveLength(0)
    expect(service.undoChange(token).relocated).toBe(1)
    const restored = service.searchCards('x', null)
    expect(restored).toHaveLength(1)
    expect(service.decks().map((d) => d.id)).toEqual([restored[0].deckId])
  })

  it('does not relocate cards whose deck still exists', () => {
    const card = add('x')
    const token = service.setSuspended([card.id], true)
    expect(service.undoChange(token).relocated).toBe(0)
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
    expect(deck.nodes.map((n) => n.kind === 'card' && n.id)).toEqual([a.id, b.id])
    expect(deck.edges.map((e) => [e.source, e.target])).toEqual([[`card:${a.id}`, `card:${b.id}`]])
    expect(deck.topics).toHaveLength(1)

    expect(service.cardGraph(null).nodes.map((n) => n.kind === 'card' && n.id)).toEqual([a.id, b.id, other.id])
  })

  it('starts with the card positions and keeps changes with notes separate', () => {
    add('CUDA threads', 'CUDA blocks')
    add('CUDA blocks', 'CUDA threads')
    const cards = { ...service.cardGraph(null), method: 'tfidf', notice: null }
    service.rememberGraph(null, cards)
    service.saveGraphPositions(null, 'tfidf', 'map', { 0: [1, 2] })
    const note = { kind: 'note' as const, key: 'note:a.md', name: 'a', path: 'a.md', hash: 'a', topic: null, label: 'a' }
    const mixed = { ...cards, nodes: [...cards.nodes, note] }
    const first = service.rememberGraph(null, mixed, '')
    expect(first.positions.map[0]).toEqual([1, 2])
    service.saveGraphPositions(null, 'tfidf', 'map', { 0: [3, 4] }, first.noteScope)
    expect(service.rememberGraph(null, mixed, '').positions.map[0]).toEqual([3, 4])
    expect(service.rememberGraph(null, cards, '').positions.map[0]).toEqual([1, 2])
    expect(service.rememberGraph(null, cards).positions.map[0]).toEqual([1, 2])
  })

  it('remembers the topics and their places in each view between openings', () => {
    const a = add('How are CUDA threads grouped into blocks?', 'In blocks of CUDA threads')
    const b = add('What do CUDA threads in a block share?', 'Shared memory of the block')
    const made = { ...service.cardGraph(null), method: 'tfidf', notice: null }
    const first = service.rememberGraph(null, made)
    expect(first.positions).toEqual({})
    const topic = first.nodes.find((n) => n.kind === 'card' && n.id === a.id)!.topic!
    service.saveGraphPositions(null, 'tfidf', 'map', { [topic]: [12, 34] })

    // the same cards in another order of topics: the same ids, and the place
    const again = service.rememberGraph(null, { ...made, topics: made.topics.map((t) => ({ ...t, id: t.id + 7 })), nodes: made.nodes.map((n) => ({ ...n, topic: n.topic === null ? null : n.topic + 7 })) })
    expect(again.nodes.find((n) => n.kind === 'card' && n.id === b.id)!.topic).toBe(topic)
    expect(again.positions).toEqual({ map: { [topic]: [12, 34] } })
    service.saveGraphPositions(null, 'tfidf', 'brain', { [topic]: [0.25, 0.5] })
    expect(service.rememberGraph(null, made).positions).toEqual({ map: { [topic]: [12, 34] }, brain: { [topic]: [0.25, 0.5] } })
    service.saveGraphPositions(null, 'tfidf', '__proto__', { [topic]: [1, 1] })
    service.saveGraphPositions(null, 'tfidf', 'a b', { [topic]: [1, 1] })
    expect(Object.keys(service.rememberGraph(null, made).positions)).toEqual(['map', 'brain'])
    // another deck or method is remembered apart
    expect(service.rememberGraph(null, { ...made, method: 'other/method' }).positions).toEqual({})
  })

  it('reads the places an earlier version stored as the map\'s', () => {
    const a = add('How are CUDA threads grouped into blocks?', 'In blocks of CUDA threads')
    add('What do CUDA threads in a block share?', 'Shared memory of the block')
    const made = { ...service.cardGraph(null), method: 'tfidf', notice: null }
    const topic = service.rememberGraph(null, made).nodes.find((n) => n.kind === 'card' && n.id === a.id)!.topic!
    // as stored before each view had its own places: topic id → place
    const earlier = { ...store.graphMemory('all:tfidf')!, positions: { [topic]: [7, 8] } }
    store.setGraphMemory('all:tfidf', earlier as unknown as GraphMemory)
    expect(service.rememberGraph(null, made).positions).toEqual({ map: { [topic]: [7, 8] } })
  })

  it('forgets what it remembers of a deck once the deck is gone', () => {
    const deck = service.createDeck('Gone soon')
    add('How are CUDA threads grouped into blocks?', 'In blocks of CUDA threads', deck.id)
    add('What do CUDA threads in a block share?', 'Shared memory of the block', deck.id)
    const made = { ...service.cardGraph(deck.id), method: 'tfidf', notice: null }
    const topic = service.rememberGraph(deck.id, made).topics[0].id
    service.saveGraphPositions(deck.id, 'tfidf', 'map', { [topic]: [1, 2] })
    expect(service.rememberGraph(deck.id, made).positions).toEqual({ map: { [topic]: [1, 2] } })
    service.deleteDeck(deck.id)
    // any graph prunes it; the deck's own key is gone with it
    service.rememberGraph(null, { ...service.cardGraph(null), method: 'tfidf', notice: null })
    expect(store.graphMemory(`${deck.id}:tfidf`)).toBeNull()
    expect(store.graphMemory('all:tfidf')).not.toBeNull()
  })

  it('tells how well each card of a deck is remembered now', () => {
    const deck = service.createDeck('Remembered')
    const fresh = add('new', 'card', deck.id)
    const known = add('known', 'card', deck.id)
    const other = add('elsewhere', 'card')
    expect(service.cardStrengths(deck.id)).toEqual({ [fresh.id]: null, [known.id]: null })
    // Easy: in review at once
    service.answer(known.id, 4)
    const after = service.cardStrengths(deck.id)
    expect(after[fresh.id]).toBeNull()
    expect(after[known.id]).toBe(1)
    now += 30 * DAY
    const later = service.cardStrengths(deck.id)[known.id]!
    expect(later).toBeLessThan(1)
    expect(later).toBeGreaterThan(0)
    now += 300 * DAY
    expect(service.cardStrengths(deck.id)[known.id]!).toBeLessThan(later)
    expect(Object.keys(service.cardStrengths(null)).map(Number).sort((a, b) => a - b)).toEqual([fresh.id, known.id, other.id].sort((a, b) => a - b))
  })

  it('tells which cards of a deck were answered in the last three days, and when', () => {
    const deck = service.createDeck('Recent')
    const [early, late, untouched] = [add('early', 'card', deck.id), add('late', 'card', deck.id), add('untouched', 'card', deck.id)]
    const elsewhere = add('elsewhere', 'card')
    service.answer(early.id, 3)
    service.answer(elsewhere.id, 3)
    const first = now
    now += 2 * DAY
    service.answer(late.id, 3)
    expect(service.recentAnswers(deck.id)).toEqual({ [early.id]: first, [late.id]: now })
    expect(Object.keys(service.recentAnswers(null)).map(Number)).toContain(elsewhere.id)
    now += 1.5 * DAY
    expect(service.recentAnswers(deck.id)).toEqual({ [late.id]: now - 1.5 * DAY })
    expect(service.recentAnswers(deck.id)[untouched.id]).toBeUndefined()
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

  describe('a stored variant this version cannot read', () => {
    const plugin = { type: 'sketch', strokes: [] }
    const stored = (id: number): unknown[] => {
      const row = store.connection().prepare('SELECT variants FROM cards WHERE id = ?').get(id) as { variants: string }
      return JSON.parse(row.variants) as unknown[]
    }
    const withStored = (entries: unknown[]) => {
      const card = service.addCard({ deckId: 1, front: 'What makes ATP?', back: 'Mitochondria', tags: '', variants: [quiz] })
      store.connection().prepare('UPDATE cards SET variants = ? WHERE id = ?').run(JSON.stringify(entries), card.id)
      return card
    }

    it('is left out of the card: an unknown type, a known type of the wrong shape, an entry that is no object', () => {
      const card = withStored([plugin, quiz, { type: 'choice', question: 'q' }, null])
      expect(service.getCard(card.id).variants).toEqual([quiz])
    })

    it('stays stored when the card gets other variants, e.g. from AI', () => {
      const card = withStored([plugin, quiz])
      const cloze = { type: 'cloze' as const, text: 'The {{mitochondrion}} makes ATP.' }
      expect(service.addCardVariants(card.id, [cloze])).toEqual([quiz, cloze])
      expect(stored(card.id)).toEqual([quiz, cloze, plugin])
    })

    it('keeps its place when nothing else changed', () => {
      const cloze = { type: 'cloze' as const, text: 'The {{mitochondrion}} makes ATP.' }
      const card = withStored([quiz, plugin, cloze])
      expect(service.addCardVariants(card.id, [cloze])).toEqual([quiz, cloze])
      expect(stored(card.id)).toEqual([quiz, plugin, cloze])
    })

    it('does not include damaged entries, which the next change drops', () => {
      const card = withStored([{ type: 'choice', question: 'q' }, quiz, null, plugin])
      service.setCardVariants(card.id, [quiz])
      expect(stored(card.id)).toEqual([quiz, plugin])
      const damaged = withStored([{ type: 'choice', question: 'q' }])
      service.setCardVariants(damaged.id, [])
      expect(store.connection().prepare('SELECT variants FROM cards WHERE id = ?').get(damaged.id)).toEqual({ variants: null })
    })

    it('counts toward the most variants a card can have', () => {
      const card = withStored([plugin])
      const typed = Array.from({ length: 20 }, (_, i) => ({ type: 'typed' as const, question: '', answer: `answer ${i}` }))
      expect(() => service.setCardVariants(card.id, typed)).toThrow(/at most 20/)
      service.setCardVariants(card.id, typed.slice(0, 19))
      expect(stored(card.id)).toHaveLength(20)
    })

    it('leaves the whole card as it was when an edit has too many variants', () => {
      const card = withStored([plugin])
      const typed = Array.from({ length: 20 }, (_, i) => ({ type: 'typed' as const, question: '', answer: `answer ${i}` }))
      expect(() => service.updateCard(card.id, { deckId: 1, front: 'Changed', back: 'Changed', tags: '', variants: typed })).toThrow(/at most 20/)
      expect(service.getCard(card.id)).toMatchObject({ front: 'What makes ATP?', back: 'Mitochondria' })
    })

    it('stays stored when all the variants are removed', () => {
      const card = withStored([plugin, quiz])
      service.setCardVariants(card.id, [])
      expect(stored(card.id)).toEqual([plugin])
      expect(service.getCard(card.id).variants).toEqual([])
    })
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

  it('keeps a plug-in card type through CSV and asks it only while the plug-in offers it', () => {
    const spell = { type: 'plugin' as const, plugin: 'spell-quiz', kind: 'spell', data: { word: 'Straße' } }
    for (let i = 0; i < 30; i++) service.addCard({ deckId: 1, front: `Q${i}`, back: `A${i}`, tags: '', variants: [spell] })
    expect(() => service.addCard({ deckId: 1, front: 'a', back: 'b', tags: '', variants: [{ ...spell, data: 'x'.repeat(20_000) }] })).toThrow(/too big/)

    const { text } = service.exportText(null)
    const other = new Store(join(dir, 'plugin-types.db'))
    try {
      new Service(other, () => now).importText(text, 1)
      expect(other.getCard(1)?.variants).toEqual([spell])
    } finally {
      other.close()
    }

    const asked = (): Set<string> => {
      const types = new Set<string>()
      for (let i = 0; i < 30; i++) {
        const item = service.study(1).item
        if (!item) break
        types.add(item.presentation.type)
        service.answer(item.card.id, 3)
      }
      return types
    }
    expect([...asked()]).toEqual(['basic'])
    now += 30 * DAY
    service.offeredCardTypes = () => new Set(['spell-quiz/spell'])
    expect([...asked()].sort()).toEqual(['basic', 'plugin'])
    now += 30 * DAY
    service.setSetting('cardTypes', { pluginTypes: false })
    expect([...asked()]).toEqual(['basic'])
    expect(service.getCard(1)?.variants).toEqual([spell])
  })

  it('asks the plug-in card types when a list of decks is studied, as when one deck is', () => {
    const spell = { type: 'plugin' as const, plugin: 'spell-quiz', kind: 'spell', data: { word: 'Straße' } }
    const second = service.createDeck('Second').id
    for (let i = 0; i < 30; i++) service.addCard({ deckId: i % 2 ? second : 1, front: `Q${i}`, back: `A${i}`, tags: '', variants: [spell] })
    service.offeredCardTypes = () => new Set(['spell-quiz/spell'])
    const types = new Set<string>()
    for (let i = 0; i < 30; i++) {
      const item = service.study([1, second]).item
      if (!item) break
      types.add(item.presentation.type)
      service.answer(item.card.id, 3)
    }
    expect(types.has('plugin')).toBe(true)
  })

  it('counts the cards and answers of a list of decks, not of all', () => {
    const second = service.createDeck('Second').id
    const third = service.createDeck('Third').id
    for (const deckId of [1, 1, second, third, third, third]) service.addCard({ deckId, front: `Q${now}${deckId}${Math.random()}`, back: 'A', tags: '' })
    expect(service.stats(null).total).toBe(6)
    expect(service.stats([1, second]).total).toBe(3)
    expect(service.stats([]).total).toBe(0)
    expect(service.stats(third).total).toBe(3)
    service.answer(service.study(third).item!.card.id, 3)
    expect(service.heatmap([1, second]).days).toEqual([])
    expect(service.heatmap([third]).days).toHaveLength(1)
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

describe('shared content folders', () => {
  const folders = [
    {
      kind: 'folder' as const,
      path: 'Chemistry',
      name: 'Chemistry',
      children: [{ kind: 'folder' as const, path: 'Chemistry/Basics', name: 'Basics', children: [] }]
    }
  ]

  it('persists folder placement and keeps study subdecks together', () => {
    const deck = service.createDeck('Bonding', null)
    const child = service.createDeck('Ions', deck.id)
    service.moveDeckToFolder(deck.id, 'Chemistry/Basics', folders)
    const reopened = new Service(store, () => now)
    expect(reopened.decks().find((d) => d.id === deck.id)?.folderPath).toBe('Chemistry/Basics')
    expect(reopened.decks().find((d) => d.id === child.id)?.parentId).toBe(deck.id)
    service.moveDeckToFolder(child.id, 'Chemistry/Basics', folders)
    expect(service.decks().find((d) => d.id === child.id)).toMatchObject({ parentId: null, folderPath: 'Chemistry/Basics' })
    service.moveDeckToFolder(deck.id, null, folders)
    expect(service.decks().find((d) => d.id === deck.id)?.folderPath).toBeNull()
  })

  it('rejects invalid destinations without changing the deck', () => {
    const deck = service.createDeck('Bonding', null)
    service.moveDeckToFolder(deck.id, 'Chemistry/Basics', folders)
    for (const path of ['Chemistry/Missing', 'Other/Basics', 'ChemistryElsewhere'])
      expect(() => service.moveDeckToFolder(deck.id, path, folders)).toThrow('Choose a folder')
    expect(service.decks().find((d) => d.id === deck.id)?.folderPath).toBe('Chemistry/Basics')
  })

  it('points PDF references in cards at a moved PDF', () => {
    const chip = (path: string) => `<p><span data-pdf-ref="pdf:${path}#page=2">Week 1 · p. 2</span></p>`
    const card = service.addCard({ deckId: 1, front: 'Q', back: chip('Chemistry/Week 1.pdf'), tags: '' })
    const other = service.addCard({ deckId: 1, front: 'Q', back: chip('Physics/Week 1.pdf'), tags: '' })
    service.relocatePdfRefs('Chemistry', 'Archive/Chemistry')
    expect(service.getCard(card.id)?.back).toBe(chip('Archive/Chemistry/Week 1.pdf'))
    expect(service.getCard(other.id)?.back).toBe(chip('Physics/Week 1.pdf'))
  })

  it('tracks folder renames and moves, and returns decks to top level after trashing a folder', () => {
    const deck = service.createDeck('Bonding', null)
    service.moveDeckToFolder(deck.id, 'Chemistry/Basics', folders)
    service.relocateDeckFolders('Chemistry/Basics', 'Chemistry/Week 1/Basics')
    expect(service.decks().find((d) => d.id === deck.id)?.folderPath).toBe('Chemistry/Week 1/Basics')
    service.relocateDeckFolders('Chemistry/Week 1', null)
    expect(service.decks().find((d) => d.id === deck.id)?.folderPath).toBeNull()
    expect(service.decks().find((d) => d.id === deck.id)).toBeDefined()
  })

  it('clears old folder placement when moving into another deck', () => {
    const deck = service.createDeck('Bonding', null)
    const parent = service.createDeck('Parent', null)
    service.moveDeckToFolder(deck.id, 'Chemistry/Basics', folders)
    service.moveDeck(deck.id, parent.id)
    service.moveDeck(deck.id, null)
    expect(service.decks().find((d) => d.id === deck.id)?.folderPath).toBeNull()
  })
})

describe('subdecks become folders', () => {
  const deckIn = (name: string, parentId: number | null): number => service.createDeck(name, parentId).id
  const card = (deckId: number): void => void service.addCard({ deckId, front: `q${Math.random()}`, back: 'a', tags: '' })
  const find = (name: string) => service.decks().find((d) => d.name === name)

  it('turns every deck with subdecks into a folder, keeping its own cards in a Default deck there', async () => {
    const notes = new Notes(join(dir, 'notes'))
    const term = deckIn('Semester 5', null)
    const os = deckIn('Operating systems', term)
    const deadlocks = deckIn('Deadlocks', os)
    card(deadlocks)
    card(deckIn('Memory', os))
    const vision = deckIn('Vision', term)
    card(vision)
    card(vision)
    card(deckIn('Cameras', vision))
    card(deckIn('Loose', null))
    const progress: string[] = []

    expect(service.hasSubdecks()).toBe(true)
    expect(await service.foldersFromSubdecks(notes, (p) => progress.push(`${p.phase} ${p.done}/${p.total}`))).toBe(3)

    expect(service.hasSubdecks()).toBe(false)
    expect(progress).toEqual(['folders 1/3', 'folders 2/3', 'folders 3/3', 'decks 0/1', 'done 1/1'])
    expect(notes.tree().map((e) => e.path)).toEqual(['Semester 5'])
    expect(find('Semester 5')).toBeUndefined()
    expect(find('Operating systems')).toBeUndefined()
    expect(find('Deadlocks')).toMatchObject({ id: deadlocks, parentId: null, folderPath: 'Semester 5/Operating systems' })
    expect(find('Memory')).toMatchObject({ parentId: null, folderPath: 'Semester 5/Operating systems' })
    // the deck's own cards stay in it, renamed, with the folder named like it was
    expect(find('Default (Vision)')).toMatchObject({ id: vision, parentId: null, folderPath: 'Semester 5/Vision', total: 2 })
    expect(find('Cameras')).toMatchObject({ parentId: null, folderPath: 'Semester 5/Vision' })
    expect(find('Loose')).toMatchObject({ parentId: null, folderPath: null })
    expect(service.decks().reduce((n, d) => n + d.total, 0)).toBe(6)
  })

  it('adds the old parent to a name that is taken at the top, even its own', async () => {
    const notes = new Notes(join(dir, 'notes'))
    card(deckIn('Intro', null))
    const term = deckIn('Term', null)
    const intro = deckIn('Intro', term)
    card(intro)
    const again = deckIn('Term', term)
    card(again)
    await service.foldersFromSubdecks(notes)
    expect(service.decks().find((d) => d.id === intro)).toMatchObject({ name: 'Intro (Term)', parentId: null, folderPath: 'Term' })
    expect(service.decks().find((d) => d.id === again)).toMatchObject({ name: 'Term', parentId: null, folderPath: 'Term' })
  })

  it('makes room for a subdeck that takes the name of a top-level deck converted later', async () => {
    const notes = new Notes(join(dir, 'notes'))
    const first = deckIn('First', null)
    card(deckIn('Hallo', first))
    const hallo = deckIn('Hallo', null)
    card(deckIn('Test', hallo))
    await service.foldersFromSubdecks(notes)
    expect(service.hasSubdecks()).toBe(false)
    expect(find('Hallo')).toMatchObject({ parentId: null, folderPath: 'First', total: 1 })
    expect(find('Test')).toMatchObject({ parentId: null, folderPath: 'Hallo', total: 1 })
  })

  it('names the folder of a deck so that it can be made on Windows too', async () => {
    const notes = new Notes(join(dir, 'notes'))
    card(deckIn('Algebra', deckIn('Aux', null)))
    card(deckIn('Basics', deckIn('Week 1.', null)))
    await service.foldersFromSubdecks(notes)
    expect(find('Algebra')?.folderPath).toBe('Aux deck')
    expect(find('Basics')?.folderPath).toBe('Week 1')
  })

  it('reuses a folder of the same name, puts the folder where the deck was filed, and leaves decks without subdecks', async () => {
    const notes = new Notes(join(dir, 'notes'))
    notes.createFolder('', 'Study')
    notes.createFolder('Study', 'term')
    const term = deckIn('Term', null)
    card(deckIn('Algebra', term))
    service.moveDeckToFolder(term, 'Study', notes.tree())
    const empty = deckIn('Empty', null)
    await service.foldersFromSubdecks(notes)
    expect(find('Algebra')).toMatchObject({ parentId: null, folderPath: 'Study/term' })
    expect(find('Empty')?.id).toBe(empty)
    const [study] = notes.tree()
    expect(study.kind === 'folder' && study.children.map((e) => e.path)).toEqual(['Study/term'])
  })
})

describe('the activity of some decks', () => {
  it('counts only the reviews of the decks asked for, with their subdecks', () => {
    const a = service.createDeck('A', null).id
    const sub = service.createDeck('Sub', a).id
    const b = service.createDeck('B', null).id
    const inSub = service.addCard({ deckId: sub, front: 'in sub', back: 'x', tags: '' })
    const inB = service.addCard({ deckId: b, front: 'in b', back: 'x', tags: '' })
    service.answer(inSub.id, 3)
    service.answer(inB.id, 3)
    const days = (scope: Parameters<Service['heatmap']>[0]): number => service.heatmap(scope).days.reduce((n, d) => n + d.count, 0)
    expect(days(null)).toBe(2)
    expect(days([a])).toBe(1)
    expect(days([b])).toBe(1)
    expect(days([a, b])).toBe(2)
    expect(days([])).toBe(0)
  })
})

describe('the deck list', () => {
  it('counts the cards of a deck with its subdecks by progress, in one pass over the cards', () => {
    const parent = service.createDeck('Parent', null).id
    const child = service.createDeck('Child', parent).id
    const other = service.createDeck('Other', null).id
    for (const deckId of [parent, child, child, other]) service.addCard({ deckId, front: `c${deckId}${Math.random()}`, back: 'x', tags: '' })
    const [first, second] = service.searchCards('', child, 5)
    service.answer(first.id, 3)
    service.setSuspended([second.id], true)
    const store = (service as unknown as { store: { deckProgress(id: number): unknown; cardCount(id: number): number } }).store
    const decks = service.decks()
    expect(decks.length).toBeGreaterThanOrEqual(4)
    for (const deck of decks) {
      expect(deck.progress).toEqual(store.deckProgress(deck.id))
      expect(deck.total).toBe(store.cardCount(deck.id))
    }
    expect(decks.find((d) => d.id === parent)).toMatchObject({ total: 3, progress: { suspended: 1 } })
  })
})

describe('studying several decks together', () => {
  it('adds up their counts and takes learning cards first, then reviews, then new cards', () => {
    const fresh = service.createDeck('Fresh', null).id
    const other = service.createDeck('Other', null).id
    const newCard = service.addCard({ deckId: fresh, front: 'new one', back: 'a', tags: '' })
    const learnt = service.addCard({ deckId: other, front: 'in learning', back: 'b', tags: '' })
    service.answer(learnt.id, 1)
    now += 10 * 60_000
    const session = service.study([fresh, other])
    expect(session.counts).toMatchObject({ new: 1, learning: 1 })
    expect(session.item?.card.id).toBe(learnt.id)
    service.answer(learnt.id, 4)
    expect(service.study([fresh, other]).item?.card.id).toBe(newCard.id)
    expect(service.study([]).item).toBeNull()
  })

  it('gives the same answer as asking each deck on its own, in one read', () => {
    const ids = ['A', 'B', 'C', 'D'].map((name) => service.createDeck(name, null).id)
    ids.forEach((deckId, i) => {
      for (let n = 0; n < 3; n++) service.addCard({ deckId, front: `${i}-${n}`, back: 'x', tags: '' })
    })
    const first = service.searchCards('1-0', null, 5)[0]
    service.answer(first.id, 1)
    const second = service.searchCards('2-0', null, 5)[0]
    service.answer(second.id, 3)
    now += 11 * 60_000
    const each = (service as unknown as { studyEach(list: number[]): ReturnType<Service['study']> }).studyEach(ids)
    const together = service.study(ids)
    expect(together.counts).toEqual(each.counts)
    expect(together.item?.card.id).toBe(each.item?.card.id)
    expect(together.item?.intervals).toEqual(each.item?.intervals)
    expect(together.nextLearningAt).toEqual(each.nextLearningAt)
    expect(together.showQuestionWithAnswer).toBe(each.showQuestionWithAnswer)
  })

  const deckWith = (name: string, reviews: number, fresh: number): number => {
    const id = service.createDeck(name, null).id
    for (let n = 0; n < reviews; n++) service.answer(add(`${name} review ${n}`, 'x', id).id, 4)
    for (let n = 0; n < fresh; n++) add(`${name} new ${n}`, 'x', id)
    return id
  }
  const studyAll = (ids: number[], folder?: string): string[] => {
    const seen: string[] = []
    for (let s = service.study(ids, folder); s.item; s = service.study(ids, folder)) {
      const { deckId } = service.getCard(s.item.card.id)
      seen.push(`${service.decks().find((d) => d.id === deckId)!.name}${s.item.queue === 'review' ? 'r' : s.item.queue === 'new' ? 'n' : 'l'}`)
      service.answer(s.item.card.id, 4)
    }
    return seen
  }
  const studyEach = (ids: number[]): ReturnType<Service['study']> =>
    (service as unknown as { studyEach(list: number[]): ReturnType<Service['study']> }).studyEach(ids)

  it('takes turns between equal decks, with the new cards spread between the reviews', () => {
    const ids = ['A', 'B', 'C'].map((name) => deckWith(name, 4, 2))
    now += 30 * DAY
    const rounds = ['r', 'r', 'n', 'r', 'r', 'n'].flatMap((queue) => ['A', 'B', 'C'].map((name) => name + queue))
    expect(studyAll(ids)).toEqual(rounds)
  })

  it('takes turns in proportion to what each deck has left, so they run out together', () => {
    const ids = [deckWith('A', 0, 12), deckWith('B', 0, 3)]
    const round = ['An', 'An', 'An', 'An', 'Bn']
    expect(studyAll(ids)).toEqual([...round, ...round, ...round])
  })

  it('lets a deck that was studied before wait until the others have caught up', () => {
    const ids = [deckWith('A', 0, 4), deckWith('B', 0, 4)]
    for (let n = 0; n < 2; n++) service.answer(service.study(ids[0]).item!.card.id, 4)
    expect(studyAll(ids)).toEqual(['Bn', 'Bn', 'An', 'Bn', 'An', 'Bn'])
  })

  it('counts the subdecks of a deck as part of it', () => {
    const a = deckWith('A', 0, 1)
    const child = service.createDeck('Child', a).id
    add('child new', 'x', child)
    const b = deckWith('B', 0, 2)
    expect(studyAll([a, b])).toEqual(['An', 'Bn', 'Childn', 'Bn'])
  })

  it('takes the learning card that is due first of all decks, and one that is not due yet only at the end', () => {
    const ids = [deckWith('A', 0, 2), deckWith('B', 0, 2)]
    const [later, sooner] = ids.map((id) => service.study(id).item!.card.id)
    service.answer(sooner, 1)
    now += 10_000
    service.answer(later, 1)
    expect(studyAll(ids).slice(0, 2)).toEqual(['An', 'Bn'])
    expect(service.study(ids).item).toBeNull()
    service.forgetDeck(ids[0])
    service.forgetDeck(ids[1])
    service.answer(sooner, 1)
    now += 10_000
    service.answer(later, 1)
    now += 5 * MIN
    expect(service.study(ids).item?.card.id).toBe(sooner)
    expect(studyEach(ids).item?.card.id).toBe(sooner)
    service.answer(sooner, 4)
    expect(service.study(ids).item?.card.id).toBe(later)
  })

  it('keeps the daily limits of each deck and counts down one card at a time', () => {
    const ids = [deckWith('A', 0, 6), deckWith('B', 0, 6)]
    service.setDeckOptions(ids[0], { ...service.getDeckOptions(ids[0]), newPerDay: 2 })
    service.setDeckOptions(ids[1], { ...service.getDeckOptions(ids[1]), newPerDay: 4 })
    expect(service.study(ids).counts).toEqual({ new: 6, learning: 0, review: 0 })
    service.answer(service.study(ids).item!.card.id, 4)
    expect(service.study(ids).counts).toEqual({ new: 5, learning: 0, review: 0 })
    expect(studyAll(ids)).toEqual(['An', 'Bn', 'Bn', 'An', 'Bn'])
  })

  it('shows the same card when loaded again, and again after its answer is taken back', () => {
    const ids = [deckWith('A', 3, 2), deckWith('B', 1, 4), deckWith('C', 2, 0)]
    now += 30 * DAY
    let answers = 0
    for (let s = service.study(ids); s.item; s = service.study(ids)) {
      const shown = s.item.card.id
      expect(service.study(ids)).toEqual(s)
      service.answer(shown, 4)
      service.undo()
      expect(service.study(ids).item?.card.id).toBe(shown)
      service.answer(shown, 4)
      answers++
    }
    expect(answers).toBe(12)
  })

  it('gives the same order when each deck is asked on its own', () => {
    const ids = [deckWith('A', 3, 2), deckWith('B', 1, 4), deckWith('C', 2, 0)]
    now += 30 * DAY
    service.answer(service.study(ids[1]).item!.card.id, 1)
    for (let s = service.study(ids); s.item; s = service.study(ids)) {
      expect(studyEach(ids)).toEqual(s)
      service.answer(s.item.card.id, 4)
    }
    expect(studyEach(ids).item).toBeNull()
  })

  it('takes turns between decks that start their day at different hours', () => {
    const ids = [deckWith('A', 0, 3), deckWith('B', 0, 3)]
    store.setDeckConfig(ids[1], { rolloverHour: 0 })
    expect(studyAll(ids)).toEqual(['An', 'Bn', 'An', 'Bn', 'An', 'Bn'])
  })
})

describe('daily limits of a folder or space', () => {
  const tree = [
    {
      kind: 'folder' as const,
      path: 'School',
      name: 'School',
      children: [
        { kind: 'folder' as const, path: 'School/Bio', name: 'Bio', children: [] },
        { kind: 'folder' as const, path: 'School/Chem', name: 'Chem', children: [] }
      ]
    }
  ]
  const filedDeck = (name: string, folder: string, cards: number): number => {
    const id = service.createDeck(name, null).id
    service.moveDeckToFolder(id, folder, tree)
    for (let n = 0; n < cards; n++) service.addCard({ deckId: id, front: `${name} ${n}`, back: 'x', tags: '' })
    return id
  }

  it('counts a folder’s day as the window does, whatever hour the first deck’s day starts at', () => {
    const bio = filedDeck('Bio', 'School/Bio', 6)
    store.setDeckConfig(bio, { rolloverHour: 0 })
    service.setFolderOptions('School', { newPerDay: 3, reviewsPerDay: null })
    for (let n = 0; n < 2; n++) service.answer(service.study([bio], 'School').item!.card.id, 3)
    now = new Date(2026, 2, 11, 2).getTime()
    expect(service.folderRooms().School.new).toBe(1)
    expect(service.study([bio], 'School').counts.new).toBe(1)
  })

  it('counts decks with different day starts each on its own day when no limit covers them', () => {
    const early = filedDeck('Early', 'School/Bio', 4)
    const usual = filedDeck('Usual', 'School/Chem', 3)
    store.setDeckConfig(early, { rolloverHour: 0, newPerDay: 2 })
    service.setFolderOptions('Elsewhere', { newPerDay: 1, reviewsPerDay: null })
    for (let n = 0; n < 2; n++) service.answer(service.study(early).item!.card.id, 3)
    now = new Date(2026, 2, 11, 2).getTime()
    expect(service.study([usual, early], 'School').counts.new).toBe(5)
  })

  it('stores them by folder, and none by default', () => {
    expect(service.getFolderOptions('School')).toEqual({ newPerDay: null, reviewsPerDay: null })
    service.setFolderOptions('School', { newPerDay: 5, reviewsPerDay: null })
    expect(new Service(store, () => now).getFolderOptions('School')).toEqual({ newPerDay: 5, reviewsPerDay: null })
    service.setFolderOptions('School', { newPerDay: null, reviewsPerDay: null })
    expect(service.getFolderOptions('School')).toEqual({ newPerDay: null, reviewsPerDay: null })
    expect(() => service.setFolderOptions('School', { newPerDay: -1, reviewsPerDay: null })).toThrow('0 or more')
    expect(() => service.setFolderOptions('School', { newPerDay: 1.5, reviewsPerDay: null })).toThrow('whole number')
    expect(() => service.setFolderOptions('', { newPerDay: 1, reviewsPerDay: null })).toThrow('Choose a folder')
  })

  it('keeps them with a folder that is moved or renamed, and drops them with one that is trashed', () => {
    service.setFolderOptions('School/Bio', { newPerDay: 3, reviewsPerDay: 9 })
    service.setFolderOptions('School', { newPerDay: 4, reviewsPerDay: null })
    service.relocateDeckFolders('School', 'Term 1/School')
    expect(service.getFolderOptions('Term 1/School/Bio')).toEqual({ newPerDay: 3, reviewsPerDay: 9 })
    expect(service.getFolderOptions('Term 1/School')).toEqual({ newPerDay: 4, reviewsPerDay: null })
    expect(service.getFolderOptions('School/Bio')).toEqual({ newPerDay: null, reviewsPerDay: null })
    service.relocateDeckFolders('Term 1/School/Bio', null)
    expect(service.getFolderOptions('Term 1/School/Bio')).toEqual({ newPerDay: null, reviewsPerDay: null })
    expect(service.getFolderOptions('Term 1/School').newPerDay).toBe(4)
  })

  it('caps the new cards of all decks studied through the folder together, with what is left after answers', () => {
    const bio = filedDeck('Bio', 'School/Bio', 4)
    const chem = filedDeck('Chem', 'School/Chem', 4)
    service.setFolderOptions('School', { newPerDay: 3, reviewsPerDay: null })

    const session = service.study([bio, chem], 'School')
    expect(session.counts.new).toBe(3)
    expect(session.limitedBy).toEqual(['School'])
    expect(service.study([bio, chem]).counts.new).toBe(8)
    expect(service.study([bio, chem]).limitedBy).toBeUndefined()
    expect(service.study(bio).counts.new).toBe(4)

    service.answer(session.item!.card.id, 3)
    service.answer(service.study([bio, chem], 'School').item!.card.id, 3)
    const left = service.study([bio, chem], 'School')
    expect(left.counts.new).toBe(1)
    service.answer(left.item!.card.id, 3)
    const done = service.study([bio, chem], 'School')
    expect(done.counts.new).toBe(0)
    expect(done.item?.queue).not.toBe('new')
  })

  it('takes turns between the decks with the cards the limit leaves them', () => {
    const bio = filedDeck('Bio', 'School/Bio', 6)
    const chem = filedDeck('Chem', 'School/Chem', 6)
    service.setDeckOptions(bio, { ...service.getDeckOptions(bio), newPerDay: 2 })
    service.setFolderOptions('School', { newPerDay: 4, reviewsPerDay: null })
    const seen: number[] = []
    for (let s = service.study([bio, chem], 'School'); s.item; s = service.study([bio, chem], 'School')) {
      expect(s.counts).toEqual({ new: 4 - seen.length, learning: 0, review: 0 })
      seen.push(service.getCard(s.item.card.id).deckId)
      service.answer(s.item.card.id, 4)
    }
    expect(seen).toEqual([bio, chem, bio, chem])
  })

  it('counts what was answered in the folder when only some of its decks are studied', () => {
    const bio = filedDeck('Bio', 'School/Bio', 3)
    const chem = filedDeck('Chem', 'School/Chem', 3)
    service.setFolderOptions('School', { newPerDay: 2, reviewsPerDay: null })
    service.answer(service.study([chem], 'School').item!.card.id, 3)
    expect(service.study([bio], 'School').counts.new).toBe(1)
  })

  it('shows reviews that a deck still has when its new cards are cut, and new cards when its reviews are', () => {
    const bio = filedDeck('Bio', 'School/Bio', 2)
    const chem = filedDeck('Chem', 'School/Chem', 2)
    const first = service.searchCards('Bio 0', null, 1)[0]
    service.answer(first.id, 4)
    now += 60 * DAY
    service.setFolderOptions('School', { newPerDay: 0, reviewsPerDay: null })
    const noNew = service.study([bio, chem], 'School')
    expect(noNew.counts).toMatchObject({ new: 0, review: 1 })
    expect(noNew.item?.card.id).toBe(first.id)

    service.setFolderOptions('School', { newPerDay: null, reviewsPerDay: 0 })
    const noReviews = service.study([bio, chem], 'School')
    expect(noReviews.counts).toMatchObject({ new: 0, review: 0 })
    expect(noReviews.item).toBeNull()
  })

  it('applies a nested folder’s own limit to its decks and the outer limit to all', () => {
    const bio = filedDeck('Bio', 'School/Bio', 5)
    const chem = filedDeck('Chem', 'School/Chem', 5)
    service.setFolderOptions('School', { newPerDay: 6, reviewsPerDay: null })
    service.setFolderOptions('School/Bio', { newPerDay: 2, reviewsPerDay: null })
    const session = service.study([bio, chem], 'School')
    expect(session.counts.new).toBe(6)
    expect(service.study([bio], 'School/Bio').counts.new).toBe(2)
    expect(service.study([chem], 'School/Chem').counts.new).toBe(5)
  })

  it('tells what is left of each limit today, for the window to show the same counts as studying', () => {
    const bio = filedDeck('Bio', 'School/Bio', 4)
    expect(service.folderRooms()).toEqual({})
    service.setFolderOptions('School', { newPerDay: 3, reviewsPerDay: 10 })
    service.setFolderOptions('School/Chem', { newPerDay: null, reviewsPerDay: 7 })
    expect(service.folderRooms()).toEqual({ School: { new: 3, review: 10 }, 'School/Chem': { new: null, review: 7 } })
    service.answer(service.study([bio], 'School').item!.card.id, 3)
    expect(service.folderRooms()).toEqual({ School: { new: 2, review: 9 }, 'School/Chem': { new: null, review: 7 } })
    now += DAY
    expect(service.folderRooms().School).toEqual({ new: 3, review: 10 })
  })

  it('keeps each deck’s own limits as well', () => {
    const bio = filedDeck('Bio', 'School/Bio', 5)
    service.setDeckOptions(bio, { ...service.getDeckOptions(bio), newPerDay: 2 })
    service.setFolderOptions('School', { newPerDay: 10, reviewsPerDay: null })
    expect(service.study([bio], 'School').counts.new).toBe(2)
  })
})

describe('a card with the same front', () => {
  it('is found whatever its capitals and formatting, in the deck and its subdecks only', () => {
    const cells = add('<p>What is a <b>cell</b>?</p>')
    const other = service.createDeck('Other', null).id
    const sub = service.createDeck('Sub', 1).id
    const inSub = add('Mitosis', 'x', sub)
    expect(service.sameFront('what is  a CELL?', 1, null)?.id).toBe(cells.id)
    expect(service.sameFront('Mitosis', 1, null)?.id).toBe(inSub.id)
    expect(service.sameFront('what is a cell', 1, null)).toBeNull()
    expect(service.sameFront('What is a cell?', other, null)).toBeNull()
  })

  it('is not the card itself, an empty front, or one with another picture', () => {
    const card = add('Name this <img src="a.png">')
    expect(service.sameFront(card.front, 1, card.id)).toBeNull()
    expect(service.sameFront('<p><br></p>', 1, null)).toBeNull()
    expect(service.sameFront('Name this <img src="b.png">', 1, null)).toBeNull()
    expect(service.sameFront('name this <img alt="" src="a.png">', 1, null)?.id).toBe(card.id)
  })

  it('tells pictures apart however an import wrote them', () => {
    const quoted = add("Name this <img src='a.png'>")
    const bare = add('Name this <img src=b.png>')
    expect(service.sameFront('Name this', 1, null)).toBeNull()
    expect(service.sameFront('Name this <img src="a.png">', 1, null)?.id).toBe(quoted.id)
    expect(service.sameFront('Name this <img src="b.png">', 1, null)?.id).toBe(bare.id)
  })
})

describe('the card graph of a space', () => {
  it('takes the cards of several decks, and remembers its topics apart from each deck', () => {
    const a = service.createDeck('Verbs', null).id
    const b = service.createDeck('Nouns', null).id
    const c = service.createDeck('Other', null).id
    service.addCard({ deckId: a, front: 'essere', back: 'to be', tags: '' })
    service.addCard({ deckId: b, front: 'casa', back: 'house', tags: '' })
    service.addCard({ deckId: c, front: 'elsewhere', back: 'x', tags: '' })
    expect(service.graphCards([a, b]).map((card) => card.front).sort()).toEqual(['casa', 'essere'])
    expect(service.graphCards(a).map((card) => card.front)).toEqual(['essere'])
  })
})

it('prints the cards of several decks with their subdecks, in the order they were made', () => {
  const biology = service.createDeck('Biology')
  const cells = service.createDeck('Cells', biology.id)
  const spanish = service.createDeck('Spanish')
  add('mitosis', 'x', cells.id)
  add('hola', 'x', spanish.id)
  add('elsewhere')
  add('organs', 'x', biology.id)
  expect(service.printCards([biology.id, spanish.id]).map((c) => c.front)).toEqual(['mitosis', 'hola', 'organs'])
  expect(service.printCards(spanish.id).map((c) => c.front)).toEqual(['hola'])
})
