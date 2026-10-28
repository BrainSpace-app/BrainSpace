// TypeScript port of Anki's card state machine (rslib/src/scheduler/states/).
// Original: Copyright Ankitects Pty Ltd and contributors.
// License: GNU AGPL, version 3 or later; http://www.gnu.org/licenses/agpl.html

import type { MemoryState, NextStates } from './fsrs'
import { ctxReviewFuzz, minimumReviewFuzzInterval } from './fuzz'
import {
  EASE_FACTOR_AGAIN_DELTA,
  EASE_FACTOR_EASY_DELTA,
  EASE_FACTOR_HARD_DELTA,
  MINIMUM_EASE_FACTOR,
  learnState,
  minAndMaxReviewIntervals,
  relearnState,
  toU32,
  type CardState,
  type ReviewState,
  type SchedulingStates,
  type StateContext
} from './types'

export function daysLate(state: ReviewState): number {
  return state.elapsedDays - state.scheduledDays
}

export function reviewNextStates(state: ReviewState, ctx: StateContext): SchedulingStates {
  const [hard, good, easy] = passingReviewIntervals(state, ctx)
  return {
    current: state,
    again: answerAgain(state, ctx),
    hard: answerHard(state, hard, ctx),
    good: answerGood(state, good, ctx),
    easy: answerEasy(state, easy, ctx)
  }
}

/** Interval in days (unrounded) and memory state after a lapse. */
export function failingReviewInterval(
  state: ReviewState,
  ctx: StateContext
): [number, MemoryState | null] {
  const states = ctx.fsrsNextStates
  if (states) {
    // In FSRS, fuzz is applied when the card leaves the relearning stage
    return [states.again.interval, states.again.memory]
  }
  const [minimum, maximum] = minAndMaxReviewIntervals(ctx, ctx.minimumLapseInterval)
  const interval = ctxReviewFuzz(
    ctx,
    Math.max(state.scheduledDays, 1) * ctx.lapseMultiplier,
    minimum,
    maximum
  )
  return [interval, null]
}

function answerAgain(state: ReviewState, ctx: StateContext): CardState {
  const lapses = state.lapses + 1
  const leeched = leechThresholdMet(lapses, ctx.leechThreshold)
  const [scheduledDays, memoryState] = failingReviewInterval(state, ctx)
  const againReview: ReviewState = {
    kind: 'review',
    scheduledDays: toU32(Math.max(Math.round(scheduledDays), 1)),
    elapsedDays: 0,
    easeFactor: Math.max(state.easeFactor + EASE_FACTOR_AGAIN_DELTA, MINIMUM_EASE_FACTOR),
    lapses,
    leeched,
    memoryState
  }

  const againDelay = ctx.relearnSteps.againDelaySecsLearn()
  if (againDelay !== null) {
    return relearnState(
      learnState({
        remainingSteps: ctx.relearnSteps.remainingForFailed(),
        scheduledSecs: againDelay,
        elapsedSecs: 0,
        memoryState
      }),
      againReview
    )
  }
  if (
    ctx.fsrsAllowShortTerm &&
    (ctx.fsrsShortTermWithStepsEnabled || ctx.relearnSteps.isEmpty()) &&
    scheduledDays < 0.5
  ) {
    return relearnState(
      learnState({
        remainingSteps: ctx.relearnSteps.remainingForFailed(),
        scheduledSecs: toU32(scheduledDays * 86_400),
        elapsedSecs: 0,
        memoryState
      }),
      againReview
    )
  }
  return againReview
}

function answerHard(state: ReviewState, scheduledDays: number, ctx: StateContext): ReviewState {
  return {
    ...state,
    scheduledDays,
    elapsedDays: 0,
    easeFactor: Math.max(state.easeFactor + EASE_FACTOR_HARD_DELTA, MINIMUM_EASE_FACTOR),
    memoryState: ctx.fsrsNextStates?.hard.memory ?? null
  }
}

function answerGood(state: ReviewState, scheduledDays: number, ctx: StateContext): ReviewState {
  return {
    ...state,
    scheduledDays,
    elapsedDays: 0,
    memoryState: ctx.fsrsNextStates?.good.memory ?? null
  }
}

function answerEasy(state: ReviewState, scheduledDays: number, ctx: StateContext): ReviewState {
  return {
    ...state,
    scheduledDays,
    elapsedDays: 0,
    easeFactor: state.easeFactor + EASE_FACTOR_EASY_DELTA,
    memoryState: ctx.fsrsNextStates?.easy.memory ?? null
  }
}

/** Return the intervals for hard, good and easy, each of which depends on the previous. */
function passingReviewIntervals(state: ReviewState, ctx: StateContext): [number, number, number] {
  if (ctx.fsrsNextStates) return passingFsrsReviewIntervals(state, ctx, ctx.fsrsNextStates)
  if (daysLate(state) < 0) return passingEarlyReviewIntervals(state, ctx)
  return passingNonearlyReviewIntervals(state, ctx)
}

function passingFsrsReviewIntervals(
  state: ReviewState,
  ctx: StateContext,
  states: NextStates
): [number, number, number] {
  const minFuzz = (interval: number): number =>
    minimumReviewFuzzInterval(interval, state.scheduledDays, ctx.maximumReviewInterval)
  const hard = constrainPassingInterval(
    ctx,
    states.hard.interval,
    Math.max(minFuzz(states.hard.interval), 1),
    true
  )
  const good = constrainPassingInterval(
    ctx,
    states.good.interval,
    Math.max(minFuzz(states.good.interval), hard + 1),
    true
  )
  const easy = constrainPassingInterval(
    ctx,
    states.easy.interval,
    Math.max(minFuzz(states.easy.interval), good + 1),
    true
  )
  return [hard, good, easy]
}

function passingNonearlyReviewIntervals(
  state: ReviewState,
  ctx: StateContext
): [number, number, number] {
  const currentInterval = Math.max(state.scheduledDays, 1)
  const late = Math.max(daysLate(state), 0)

  // hard
  const hardFactor = ctx.hardMultiplier
  const hardMinimum = hardFactor <= 1 ? 0 : state.scheduledDays + 1
  const hardInterval = constrainPassingInterval(ctx, currentInterval * hardFactor, hardMinimum, true)
  // good
  const goodMinimum = hardFactor <= 1 ? state.scheduledDays + 1 : hardInterval + 1
  const goodInterval = constrainPassingInterval(
    ctx,
    (currentInterval + late / 2) * state.easeFactor,
    goodMinimum,
    true
  )
  // easy
  const easyInterval = constrainPassingInterval(
    ctx,
    (currentInterval + late) * state.easeFactor * ctx.easyMultiplier,
    goodInterval + 1,
    true
  )
  return [hardInterval, goodInterval, easyInterval]
}

/**
 * Mostly direct port from the Python version for now, so we can confirm
 * implementation is correct.
 * FIXME: this needs reworking in the future; it overly penalizes reviews
 * done shortly before the due date.
 */
function passingEarlyReviewIntervals(
  state: ReviewState,
  ctx: StateContext
): [number, number, number] {
  const scheduled = Math.max(state.scheduledDays, 1)
  const elapsed = state.elapsedDays

  const hardFactor = ctx.hardMultiplier
  const hardInterval = constrainPassingInterval(
    ctx,
    Math.max(elapsed * hardFactor, scheduled * (hardFactor / 2)),
    0,
    false
  )
  const goodInterval = constrainPassingInterval(
    ctx,
    Math.max(elapsed * state.easeFactor, scheduled),
    0,
    false
  )
  const reducedBonus = ctx.easyMultiplier - (ctx.easyMultiplier - 1) / 2
  const easyInterval = constrainPassingInterval(
    ctx,
    Math.max(elapsed * state.easeFactor, scheduled) * reducedBonus,
    0,
    false
  )
  return [hardInterval, goodInterval, easyInterval]
}

/**
 * True when lapses is at threshold, or every half threshold after that.
 * Non-even thresholds round up the half threshold.
 */
export function leechThresholdMet(lapses: number, threshold: number): boolean {
  if (threshold <= 0) return false
  const halfThreshold = Math.max(Math.ceil(threshold / 2), 1)
  return lapses >= threshold && (lapses - threshold) % halfThreshold === 0
}

/**
 * Transform the provided hard/good/easy interval.
 * - Apply configured interval multiplier if not FSRS.
 * - Apply fuzz.
 * - Ensure it is at least `minimum`, and at least 1.
 * - Ensure it is at or below the configured maximum interval.
 */
function constrainPassingInterval(
  ctx: StateContext,
  interval: number,
  minimum: number,
  fuzz: boolean
): number {
  const scaled = ctx.fsrsNextStates ? interval : interval * ctx.intervalMultiplier
  const [min, max] = minAndMaxReviewIntervals(ctx, minimum)
  return fuzz
    ? ctxReviewFuzz(ctx, scaled, min, max)
    : Math.min(Math.max(toU32(Math.round(scaled)), min), max)
}
