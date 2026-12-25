import { expect, it } from 'vitest'
import { daysToStart, effortOf, minutesPerDay, NO_LIMITS, paceOf, parseLimit, STUDY_PACES, workload } from './studyPace'

it('knows a preset by its limits, and own numbers as none', () => {
  for (const pace of STUDY_PACES) expect(paceOf({ ...pace.options })?.id).toBe(pace.id)
  expect(paceOf({ newPerDay: 7, reviewsPerDay: null })).toBeNull()
})

it('leaves room in every preset for the reviews its new cards bring', () => {
  for (const { options } of STUDY_PACES) {
    if (options.newPerDay && options.reviewsPerDay !== null) expect(options.reviewsPerDay).toBeGreaterThanOrEqual(options.newPerDay * 9)
  }
})

it('guesses the time a day, more for a faster pace, and none without a number of new cards', () => {
  const minutes = STUDY_PACES.slice(0, 4).map((pace) => minutesPerDay(pace.options)!)
  expect(minutes).toEqual([5, 15, 30, 55])
  expect(minutesPerDay(NO_LIMITS)).toBeNull()
  expect(minutesPerDay({ newPerDay: 0, reviewsPerDay: null })).toBeNull()
  expect(minutesPerDay({ newPerDay: 20, reviewsPerDay: 0 })).toBeNull()
  expect(minutesPerDay({ newPerDay: null, reviewsPerDay: 50 })).toBeNull()
})

it('says how many days it takes to start every new card', () => {
  expect(daysToStart({ newPerDay: 10, reviewsPerDay: 100 }, 59)).toBe(6)
  expect(daysToStart({ newPerDay: 10, reviewsPerDay: 5 }, 10)).toBe(2)
  expect(daysToStart(NO_LIMITS, 59)).toBeNull()
  expect(daysToStart({ newPerDay: 0, reviewsPerDay: null }, 59)).toBeNull()
  expect(daysToStart({ newPerDay: 10, reviewsPerDay: null }, 0)).toBeNull()
})

it('goes from no effort to all of it', () => {
  expect(effortOf({ newPerDay: 0, reviewsPerDay: null })).toBe(0)
  expect(effortOf({ newPerDay: 10, reviewsPerDay: null })).toBe(0.5)
  expect(effortOf({ newPerDay: 500, reviewsPerDay: null })).toBe(1)
  expect(effortOf(NO_LIMITS)).toBe(1)
  expect(effortOf({ newPerDay: 20, reviewsPerDay: 0 })).toBe(0)
  expect(effortOf({ newPerDay: null, reviewsPerDay: 10 })).toBe(0.5)
})

it('reads a typed limit, and nothing typed as no limit', () => {
  expect([parseLimit('12'), parseLimit(' '), parseLimit('-3'), parseLimit('1.5')]).toEqual([12, null, null, null])
})

it('says how much a pace is a day and when every new card is started', () => {
  expect(workload({ newPerDay: 10, reviewsPerDay: 100 }, 59)).toBe('About 15 min a day. All 59 new cards are started in 6 days.')
  expect(workload({ newPerDay: 10, reviewsPerDay: 100 }, 0)).toBe('About 15 min a day.')
  expect(workload({ newPerDay: 0, reviewsPerDay: null }, 59)).toBe('No new cards, only the reviews that are due.')
  expect(workload(NO_LIMITS, 59)).toBe('Everything that is due, however long it takes.')
})

it('says what a review limit does to the day, as new cards use it up too', () => {
  expect(workload({ newPerDay: null, reviewsPerDay: 50 }, 59)).toBe('Reviews first, then new cards, at most 50 cards a day.')
  expect(workload({ newPerDay: null, reviewsPerDay: 1 }, 59)).toBe('Reviews first, then new cards, at most 1 card a day.')
  expect(workload({ newPerDay: 0, reviewsPerDay: 50 }, 59)).toBe('No new cards, and at most 50 reviews a day.')
  for (const newPerDay of [null, 0, 20]) expect(workload({ newPerDay, reviewsPerDay: 0 }, 59)).toBe('No cards at all: new cards count as reviews too.')
})
