// Ported from Anki's rslib/src/scheduler/states/{learning,review,relearning}.rs tests. AGPL-3.0-or-later.
import { describe, expect, it } from 'vitest'
import {
  LearningSteps,
  learnState,
  nextStates,
  relearnState,
  reviewState,
  type CardState,
  type NextStates,
  type RelearnState,
  type ReviewState
} from '..'
import { defaultsForTesting } from './helpers'

const asReview = (s: CardState): ReviewState => {
  expect(s.kind).toBe('review')
  return s as ReviewState
}
const asRelearn = (s: CardState): RelearnState => {
  expect(s.kind).toBe('relearning')
  return s as RelearnState
}
const reviewIntervals = (state: ReviewState, ctx = defaultsForTesting()) => {
  const s = nextStates(state, ctx)
  return [asReview(s.hard), asReview(s.good), asReview(s.easy)].map((r) => r.scheduledDays)
}

describe('learning', () => {
  const learning = (remainingSteps: number) =>
    learnState({ remainingSteps, scheduledSecs: 60, elapsedSecs: 0, memoryState: null })

  it('again on any step resets to first step', () => {
    for (const remaining of [1, 2]) {
      expect(nextStates(learning(remaining), defaultsForTesting()).again).toMatchObject({
        kind: 'learning',
        remainingSteps: 2,
        scheduledSecs: 60
      })
    }
  })

  it('again and hard with no steps graduate to review', () => {
    const ctx = defaultsForTesting({ steps: new LearningSteps([]) })
    expect(nextStates(learning(0), ctx).again).toMatchObject({ kind: 'review', scheduledDays: 1 })
    expect(nextStates(learning(1), ctx).hard).toMatchObject({ kind: 'review', scheduledDays: 1 })
  })

  it('hard stays on the same step', () => {
    const ctx = defaultsForTesting()
    expect(nextStates(learning(2), ctx).hard).toMatchObject({ remainingSteps: 2, scheduledSecs: 330 })
    expect(nextStates(learning(1), ctx).hard).toMatchObject({ remainingSteps: 1, scheduledSecs: 600 })
  })

  it('good advances, and graduates from the last step', () => {
    const ctx = defaultsForTesting()
    expect(nextStates(learning(2), ctx).good).toMatchObject({ remainingSteps: 1, scheduledSecs: 600 })
    expect(nextStates(learning(1), ctx).good).toMatchObject({ kind: 'review', scheduledDays: 1 })
  })

  it('easy always graduates, with a longer interval than good', () => {
    const ctx = defaultsForTesting()
    for (const remaining of [1, 2]) expect(nextStates(learning(remaining), ctx).easy.kind).toBe('review')
    const s = nextStates(learning(1), ctx)
    expect(asReview(s.easy).scheduledDays).toBeGreaterThan(asReview(s.good).scheduledDays)
  })

  it('new card behaves like a failed learning card', () => {
    const s = nextStates({ kind: 'new', position: 0 }, defaultsForTesting())
    expect(s.current.kind).toBe('new')
    expect(s.again).toMatchObject({ kind: 'learning', scheduledSecs: 60 })
    expect(s.good).toMatchObject({ kind: 'learning', remainingSteps: 1, scheduledSecs: 600 })
    expect(s.easy).toMatchObject({ kind: 'review', scheduledDays: 4 })
  })
})

describe('review', () => {
  it('extreme multipliers with fuzz', () => {
    const state = reviewState({ scheduledDays: 1, elapsedDays: 1, easeFactor: 1.3 })
    expect(reviewIntervals(state, defaultsForTesting({ fuzzFactor: 0 }))).toEqual([2, 3, 4])
    expect(
      reviewIntervals(state, defaultsForTesting({ fuzzFactor: 0, intervalMultiplier: 0.1 }))
    ).toEqual([2, 3, 4])
    expect(
      reviewIntervals(state, defaultsForTesting({ fuzzFactor: 0.99, intervalMultiplier: 0.1 }))
    ).toEqual([2, 4, 6])
    expect(
      reviewIntervals(
        state,
        defaultsForTesting({ fuzzFactor: 0.99, intervalMultiplier: 10, maximumReviewInterval: 5 })
      )
    ).toEqual([5, 5, 5])
  })

  it('low hard multiplier does not pull good down', () => {
    const state = reviewState({ scheduledDays: 2, elapsedDays: 2, easeFactor: 1.3 })
    expect(reviewIntervals(state, defaultsForTesting({ hardMultiplier: 0.1, fuzzFactor: 0 }))).toEqual([
      1, 3, 4
    ])
  })

  it('again lapses into relearning and lowers ease', () => {
    const state = reviewState({ scheduledDays: 10, elapsedDays: 10, easeFactor: 2.5 })
    const again = asRelearn(nextStates(state, defaultsForTesting()).again)
    expect(again.learning.scheduledSecs).toBe(600)
    expect(again.review).toMatchObject({ lapses: 1, scheduledDays: 1, easeFactor: 2.3 })
  })
})

describe('relearning', () => {
  const memory = { stability: 4, difficulty: 5 }
  const fsrs = (again: number, hard: number, good: number, easy: number): NextStates => ({
    again: { memory, interval: again },
    hard: { memory, interval: hard },
    good: { memory, interval: good },
    easy: { memory, interval: easy }
  })
  const relearn = () =>
    relearnState(
      learnState({ remainingSteps: 1, scheduledSecs: 600, elapsedSecs: 0, memoryState: null }),
      reviewState({ scheduledDays: 3, elapsedDays: 3, easeFactor: 2.5, lapses: 1 })
    )
  const noSteps = { relearnSteps: new LearningSteps([]) }

  it('again stays in relearning with lapse penalty', () => {
    expect(asRelearn(nextStates(relearn(), defaultsForTesting()).again).review.scheduledDays).toBe(1)
  })

  it('without steps, again/hard exit to review', () => {
    const s = nextStates(relearn(), defaultsForTesting(noSteps))
    expect(s.again.kind).toBe('review')
    expect(s.hard.kind).toBe('review')
  })

  it('hard keeps the same step', () => {
    expect(asRelearn(nextStates(relearn(), defaultsForTesting()).hard).learning.remainingSteps).toBe(1)
  })

  it('good from last step and easy graduate to review', () => {
    const s = nextStates(relearn(), defaultsForTesting())
    expect(s.good.kind).toBe('review')
    expect(asReview(s.easy).scheduledDays).toBe(4)
  })

  it('FSRS intervals are used when leaving relearning', () => {
    const s = nextStates(relearn(), defaultsForTesting({ ...noSteps, fsrsNextStates: fsrs(2, 3, 5, 7) }))
    expect(asReview(s.again).scheduledDays).toBe(2)
    expect(asReview(s.hard).scheduledDays).toBe(3)
    expect(asReview(s.good).scheduledDays).toBe(5)
  })

  it('FSRS short-term intervals stay in relearning', () => {
    const s = nextStates(
      relearn(),
      defaultsForTesting({ ...noSteps, fsrsNextStates: fsrs(0.2, 0.3, 0.4, 7), fsrsAllowShortTerm: true })
    )
    expect(asRelearn(s.again).learning.scheduledSecs).toBe(17280)
    expect(asRelearn(s.hard).learning.scheduledSecs).toBe(25920)
    expect(asRelearn(s.good).learning.scheduledSecs).toBe(34560)
  })

  it('FSRS easy uses the algorithm interval', () => {
    const s = nextStates(relearn(), defaultsForTesting({ fsrsNextStates: fsrs(1, 2, 3, 7) }))
    expect(asReview(s.easy).scheduledDays).toBe(7)
  })
})
