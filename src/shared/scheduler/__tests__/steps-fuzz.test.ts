// Ported from Anki's rslib/src/scheduler/states/{steps,fuzz,review}.rs tests. AGPL-3.0-or-later.
import { describe, expect, it } from 'vitest'
import { LearningSteps } from '../steps'
import { maybeRoundInDays } from '../steps'
import { constrainedFuzzBounds, minimumReviewFuzzInterval, withReviewFuzz } from '../fuzz'
import { leechThresholdMet } from '../review'
import { minAndMaxReviewIntervals } from '../types'
import { defaultsForTesting } from './helpers'

const DAY = 86_400

describe('LearningSteps', () => {
  it.each([
    [[10], 1, 600, 900, null],
    [[(3 * DAY) / 60], 1, 3 * DAY, 4 * DAY, null],
    [[1, 10], 2, 60, 330, 600],
    [[1, 10], 1, 60, 600, null],
    [[1, 10, 100], 3, 60, 330, 600],
    [[1, 10, 100], 2, 60, 600, 6000],
    [[1, 10, 100], 1, 60, 6000, null]
  ])('steps %j remaining %i', (steps, remaining, again, hard, good) => {
    const s = new LearningSteps(steps)
    expect(s.againDelaySecsLearn()).toBe(again)
    expect(s.hardDelaySecs(remaining)).toBe(hard)
    expect(s.goodDelaySecs(remaining)).toBe(good)
  })

  it('rounds to days', () => {
    expect(maybeRoundInDays(DAY - 1)).toBe(DAY - 1)
    expect(maybeRoundInDays(1.5 * DAY)).toBe(2 * DAY)
  })
})

describe('fuzz', () => {
  it('without fuzz factor rounds and clamps', () => {
    expect(withReviewFuzz(null, 1.5, 1, 100)).toBe(2)
    expect(withReviewFuzz(null, 0.1, 1, 100)).toBe(1)
    expect(withReviewFuzz(null, 101, 1, 100)).toBe(100)
  })

  it.each([
    [1.0, 1, 1000, 1, 1, 1],
    [2.49, 1, 1000, 2, 2, 2],
    [2.5, 1, 1000, 2, 3, 4],
    [7.0, 1, 1000, 5, 7, 9],
    [17.0, 1, 1000, 14, 17, 20],
    [37.0, 1, 1000, 33, 37, 41],
    [2.0, 2, 1000, 2, 2, 2],
    [2.0, 3, 1000, 3, 4, 4],
    [2.0, 3, 3, 3, 3, 3],
    [6.9, 3, 1000, 5, 7, 9],
    [7.0, 3, 1000, 5, 7, 9],
    [7.1, 3, 1000, 5, 7, 9],
    [19.9, 3, 1000, 17, 20, 23],
    [20.0, 3, 1000, 17, 20, 23],
    [20.1, 3, 1000, 17, 20, 23],
    [100.0, 101, 1000, 101, 105, 108],
    [100.0, 1, 99, 92, 96, 99],
    [100.0, 97, 103, 97, 100, 103]
  ])('interval %d in [%i, %i] gives %i/%i/%i', (interval, min, max, lower, middle, upper) => {
    expect(withReviewFuzz(0, interval, min, max)).toBe(lower)
    expect(withReviewFuzz(0.5, interval, min, max)).toBe(middle)
    expect(withReviewFuzz(0.99, interval, min, max)).toBe(upper)
  })

  it('invalid bounds do not throw', () => {
    expect(() => constrainedFuzzBounds(1, 3, 2)).not.toThrow()
  })

  it('minimum fuzz interval preserves previous only within range', () => {
    expect(minimumReviewFuzzInterval(2.7269483, 4, 36500)).toBe(4)
    expect(minimumReviewFuzzInterval(2.7269483, 5, 36500)).toBe(0)
    expect(minimumReviewFuzzInterval(4.591988, 4, 36500)).toBe(5)
  })
})

describe('context', () => {
  it('min and max review intervals', () => {
    const ctx = defaultsForTesting({ maximumReviewInterval: 0 })
    expect(minAndMaxReviewIntervals(ctx, 0)).toEqual([1, 1])
    expect(minAndMaxReviewIntervals(ctx, 2)).toEqual([1, 1])
    ctx.maximumReviewInterval = 3
    expect(minAndMaxReviewIntervals(ctx, 0)).toEqual([1, 3])
    expect(minAndMaxReviewIntervals(ctx, 2)).toEqual([2, 3])
    expect(minAndMaxReviewIntervals(ctx, 4)).toEqual([3, 3])
  })
})

describe('leech threshold', () => {
  it.each([
    [0, 3, false], [1, 3, false], [2, 3, false], [3, 3, true], [4, 3, false], [5, 3, true],
    [6, 3, false], [7, 3, true], [7, 8, false], [8, 8, true], [9, 8, false], [10, 8, false],
    [11, 8, false], [12, 8, true], [13, 8, false], [0, 0, false], [0, 1, false], [1, 1, true],
    [2, 1, true], [3, 1, true]
  ])('lapses %i threshold %i is %s', (lapses, threshold, expected) => {
    expect(leechThresholdMet(lapses, threshold)).toBe(expected)
  })
})
