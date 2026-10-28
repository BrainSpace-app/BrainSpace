// TypeScript port of Anki's card state machine (rslib/src/scheduler/states/).
// Original: Copyright Ankitects Pty Ltd and contributors.
// License: GNU AGPL, version 3 or later; http://www.gnu.org/licenses/agpl.html

import { ctxReviewFuzz } from './fuzz'
import { failingReviewInterval } from './review'
import {
  learnState,
  minAndMaxReviewIntervals,
  relearnState,
  toU32,
  type CardState,
  type RelearnState,
  type ReviewState,
  type SchedulingStates,
  type StateContext
} from './types'

export function relearningNextStates(state: RelearnState, ctx: StateContext): SchedulingStates {
  return {
    current: state,
    again: answerAgain(state, ctx),
    hard: answerHard(state, ctx),
    good: answerGood(state, ctx),
    easy: answerEasy(state, ctx)
  }
}

/**
 * Once the relearning steps are exhausted under FSRS: stay in (short-term)
 * relearning when the interval is under half a day, otherwise return to review.
 */
function fsrsLeaveRelearning(
  state: RelearnState,
  ctx: StateContext,
  button: 'again' | 'hard' | 'good',
  remainingSteps: number
): CardState {
  const states = ctx.fsrsNextStates!
  const memoryState = states[button].memory
  const [minimum, maximum] = minAndMaxReviewIntervals(ctx, 1)
  const interval = states[button].interval
  const review: ReviewState = {
    ...state.review,
    scheduledDays: ctxReviewFuzz(ctx, Math.max(Math.round(interval), 1), minimum, maximum),
    memoryState
  }
  if (
    ctx.fsrsAllowShortTerm &&
    (ctx.fsrsShortTermWithStepsEnabled || ctx.relearnSteps.isEmpty()) &&
    interval < 0.5
  ) {
    const elapsedSecs = button === 'again' ? 0 : state.learning.elapsedSecs
    return relearnState(
      learnState({ remainingSteps, scheduledSecs: toU32(interval * 86_400), elapsedSecs, memoryState }),
      review
    )
  }
  return review
}

function answerAgain(state: RelearnState, ctx: StateContext): CardState {
  const [scheduledDays, memoryState] = failingReviewInterval(state.review, ctx)
  const againDelay = ctx.relearnSteps.againDelaySecsLearn()
  if (againDelay !== null) {
    return relearnState(
      learnState({
        remainingSteps: ctx.relearnSteps.remainingForFailed(),
        scheduledSecs: againDelay,
        elapsedSecs: 0,
        memoryState
      }),
      {
        ...state.review,
        scheduledDays: toU32(Math.max(Math.round(scheduledDays), 1)),
        elapsedDays: 0,
        memoryState
      }
    )
  }
  if (ctx.fsrsNextStates) {
    return fsrsLeaveRelearning(state, ctx, 'again', ctx.relearnSteps.remainingForFailed())
  }
  return state.review
}

function answerHard(state: RelearnState, ctx: StateContext): CardState {
  const memoryState = ctx.fsrsNextStates?.hard.memory ?? null
  const hardDelay = ctx.relearnSteps.hardDelaySecs(state.learning.remainingSteps)
  if (hardDelay !== null) {
    return relearnState(
      { ...state.learning, scheduledSecs: hardDelay, memoryState },
      { ...state.review, elapsedDays: 0, memoryState }
    )
  }
  if (ctx.fsrsNextStates) {
    return fsrsLeaveRelearning(state, ctx, 'hard', state.learning.remainingSteps)
  }
  return state.review
}

function answerGood(state: RelearnState, ctx: StateContext): CardState {
  const memoryState = ctx.fsrsNextStates?.good.memory ?? null
  const remainingSteps = ctx.relearnSteps.remainingForGood(state.learning.remainingSteps)
  const goodDelay = ctx.relearnSteps.goodDelaySecs(state.learning.remainingSteps)
  if (goodDelay !== null) {
    return relearnState(
      learnState({ remainingSteps, scheduledSecs: goodDelay, elapsedSecs: 0, memoryState }),
      { ...state.review, elapsedDays: 0, memoryState }
    )
  }
  if (ctx.fsrsNextStates) {
    return fsrsLeaveRelearning(state, ctx, 'good', remainingSteps)
  }
  return state.review
}

function answerEasy(state: RelearnState, ctx: StateContext): ReviewState {
  let scheduledDays: number
  const states = ctx.fsrsNextStates
  if (states) {
    let [minimum, maximum] = minAndMaxReviewIntervals(ctx, 1)
    const good = ctxReviewFuzz(ctx, states.good.interval, minimum, maximum)
    minimum = good + 1
    scheduledDays = ctxReviewFuzz(ctx, Math.max(Math.round(states.easy.interval), 1), minimum, maximum)
  } else {
    scheduledDays = state.review.scheduledDays + 1
  }
  return {
    ...state.review,
    scheduledDays,
    elapsedDays: 0,
    memoryState: states?.easy.memory ?? null
  }
}
