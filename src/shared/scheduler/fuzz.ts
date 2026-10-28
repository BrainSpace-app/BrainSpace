// TypeScript port of Anki's card state machine (rslib/src/scheduler/states/).
// Original: Copyright Ankitects Pty Ltd and contributors.
// License: GNU AGPL, version 3 or later; http://www.gnu.org/licenses/agpl.html

import { toU32, type StateContext } from './types'

/** A range of days for which a certain amount of fuzz is applied to the new interval. */
const FUZZ_RANGES = [
  { start: 2.5, end: 7.0, factor: 0.15 },
  { start: 7.0, end: 20.0, factor: 0.1 },
  { start: 20.0, end: Number.MAX_VALUE, factor: 0.05 }
]

/** Apply fuzz, respecting the passed bounds. */
export function ctxReviewFuzz(
  ctx: StateContext,
  interval: number,
  minimum: number,
  maximum: number
): number {
  return withReviewFuzz(ctx.fuzzFactor, interval, minimum, maximum)
}

export function withReviewFuzz(
  fuzzFactor: number | null,
  interval: number,
  minimum: number,
  maximum: number
): number {
  if (fuzzFactor !== null) {
    const [lower, upper] = constrainedFuzzBounds(interval, minimum, maximum)
    return Math.floor(lower + fuzzFactor * (1 + upper - lower))
  }
  return Math.min(Math.max(toU32(Math.round(interval)), minimum), maximum)
}

/**
 * Return the minimum interval to use when fuzzing a review/reschedule
 * interval, based on the previously scheduled interval.
 */
export function minimumReviewFuzzInterval(
  interval: number,
  previousInterval: number,
  maximumInterval: number
): number {
  const rounded = toU32(Math.round(interval))
  const [, upper] = constrainedFuzzBounds(interval, 1, maximumInterval)
  if (rounded > previousInterval) return previousInterval + 1
  // interval may not have grown much, but don't let fuzz reduce it
  if (previousInterval <= upper) return previousInterval
  // interval shrunk, possibly due to changed FSRS params or DR
  return 0
}

/**
 * Return the bounds of the fuzz range, respecting `minimum` and `maximum`.
 * Ensure the upper bound is larger than the lower bound, if `maximum` allows
 * it and it is larger than 1.
 */
export function constrainedFuzzBounds(
  interval: number,
  minimum: number,
  maximum: number
): [number, number] {
  minimum = Math.min(minimum, maximum)
  interval = Math.min(Math.max(interval, minimum), maximum)
  let [lower, upper] = fuzzBounds(interval)

  // ensure minimum <= lower <= upper <= maximum
  lower = Math.min(Math.max(lower, minimum), maximum)
  upper = Math.min(Math.max(upper, minimum), maximum)

  if (upper === lower && upper > 2 && upper < maximum) {
    upper = lower + 1
  }
  return [lower, upper]
}

export function fuzzBounds(interval: number): [number, number] {
  const delta = fuzzDelta(interval)
  return [toU32(Math.round(interval - delta)), toU32(Math.round(interval + delta))]
}

/**
 * Return the amount of fuzz to apply to the interval in both directions.
 * Short intervals do not get fuzzed. All other intervals get fuzzed by 1 day
 * plus the number of its days in each defined fuzz range multiplied with the
 * given factor.
 */
function fuzzDelta(interval: number): number {
  if (interval < 2.5) return 0
  return FUZZ_RANGES.reduce(
    (delta, range) => delta + range.factor * Math.max(Math.min(interval, range.end) - range.start, 0),
    1
  )
}
