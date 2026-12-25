import { describe, expect, it } from 'vitest'
import { examCountdown, foldersAround, limitShortfall, type ExamDeck } from './exam'
import { newModule, readSpaces } from './spaces'

const deck = (id: number, newCards: number, newPerDay: number, more: Partial<ExamDeck> = {}): ExamDeck => ({
  id,
  folder: 'Uni/Math',
  newCards,
  counts: { new: Math.min(newCards, newPerDay), learning: 0, review: 0 },
  newPerDay,
  reviewsPerDay: 200,
  ...more
})

describe('examCountdown', () => {
  it('counts today as a study day and the exam day not', () => {
    expect(examCountdown('2026-12-24', '2026-12-25', 7)).toEqual({ state: 'ahead', daysLeft: 1, newPerDay: 7 })
    expect(examCountdown('2026-12-24', '2027-01-03', 91)).toEqual({ state: 'ahead', daysLeft: 10, newPerDay: 10 })
  })

  it('counts calendar days across the changes to and from summer time, and a leap day', () => {
    expect(examCountdown('2027-03-27', '2027-03-29', 0)).toMatchObject({ daysLeft: 2 })
    expect(examCountdown('2027-10-30', '2027-11-01', 0)).toMatchObject({ daysLeft: 2 })
    expect(examCountdown('2028-02-28', '2028-03-01', 0)).toMatchObject({ daysLeft: 2 })
  })

  it('knows the exam day, a past exam and that nothing is left to start', () => {
    expect(examCountdown('2026-12-24', '2026-12-24', 5)).toEqual({ state: 'today' })
    expect(examCountdown('2026-12-24', '2026-12-21', 5)).toEqual({ state: 'past', daysAgo: 3 })
    expect(examCountdown('2026-12-24', '2026-12-30', 0)).toMatchObject({ newPerDay: 0 })
  })
})

describe('limitShortfall', () => {
  it('is nothing when the limits leave room for every new card', () => {
    expect(limitShortfall([deck(1, 100, 10)], {}, {}, 10)).toBeNull()
    expect(limitShortfall([], {}, {}, 10)).toBeNull()
  })

  it('names the deck whose own limit is too low, though the limits together look high enough', () => {
    expect(limitShortfall([deck(1, 5, 50), deck(2, 100, 5)], {}, {}, 10)).toEqual({ startable: 55, perDay: 5, decks: [2], folders: [] })
  })

  it('names the folder whose limit is too low, also one around the space', () => {
    const limits = { Uni: { newPerDay: 4, reviewsPerDay: null } }
    expect(limitShortfall([deck(1, 100, 20)], limits, { Uni: { new: 4, review: null } }, 10)).toEqual({ startable: 40, perDay: 4, decks: [], folders: ['Uni'] })
  })

  it('takes a review limit into account, which new cards use up too', () => {
    expect(limitShortfall([deck(1, 100, 20, { reviewsPerDay: 5, counts: { new: 5, learning: 0, review: 0 } })], {}, {}, 10)).toMatchObject({ startable: 50, decks: [1] })
    expect(limitShortfall([deck(1, 100, 20)], { 'Uni/Math': { newPerDay: null, reviewsPerDay: 3 } }, { 'Uni/Math': { new: null, review: 3 } }, 10)).toMatchObject({ startable: 30, folders: ['Uni/Math'] })
  })

  it('counts only what is left of today', () => {
    const used = { counts: { new: 0, learning: 0, review: 0 } }
    expect(limitShortfall([deck(1, 90, 10, used)], {}, {}, 10)).toBeNull()
    expect(limitShortfall([deck(1, 10, 20, used)], {}, {}, 1)).toEqual({ startable: 0, perDay: 0, decks: [1], folders: [] })
    expect(limitShortfall([deck(1, 10, 20)], { Uni: { newPerDay: 20, reviewsPerDay: null } }, { Uni: { new: 0, review: null } }, 1)).toMatchObject({ startable: 0, decks: [], folders: ['Uni'] })
  })
})

it('lists every folder around the decks once', () => {
  expect(foldersAround(['Uni/Math', 'Uni/Stats', null, undefined])).toEqual(['Uni', 'Uni/Math', 'Uni/Stats'])
})

describe('the stored widget', () => {
  const read = (module: object) => readSpaces({ Math: { groups: [{ id: 'g', modules: [{ id: 'm', ...module }] }] } }).Math.groups[0].modules

  it('starts at half the width and reads back as it was', () => {
    const made = newModule({ kind: 'exam', title: 'Analysis', date: '2027-02-10' })
    expect(made.w).toBe(2)
    expect(read(made)).toEqual([made])
  })

  it('stays without its date when the date is broken', () => {
    for (const date of ['2027-02-30', 'soon', 5, undefined, null]) expect(read({ kind: 'exam', title: 4, date })).toEqual([{ kind: 'exam', title: '', date: null, id: 'm', w: 2, collapsed: false }])
  })
})
