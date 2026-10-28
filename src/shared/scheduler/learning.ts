// TypeScript port of Anki's card state machine (rslib/src/scheduler/states/).
// Original: Copyright Ankitects Pty Ltd and contributors.
// License: GNU AGPL, version 3 or later; http://www.gnu.org/licenses/agpl.html

import type { ItemState } from './fsrs'
import { ctxReviewFuzz } from './fuzz'
import {
  learnState,
  minAndMaxReviewIntervals,
  reviewState,
  toU32,
  type CardState,
  type LearnState,
  type ReviewState,
  type SchedulingStates,
  type StateContext
} from './types'

type Button = 'again' | 'hard' | 'good' | 'easy'

export function learningNextStates(state: LearnState, ctx: StateContext): SchedulingStates {
  return {
    current: state,
    again: answerAgain(state, ctx),
    hard: answerHard(state, ctx),
    good: answerGood(state, ctx),
    easy: answerEasy(ctx)
  }
}

function fsrsMemory(ctx: StateContext, button: Button) {
  return ctx.fsrsNextStates?.[button].memory ?? null
}

/**
 * Shared fallback once the learning steps are exhausted: either stay in
 * (short-term) learning when FSRS predicts less than half a day, or graduate
 * to review.
 */
function graduateOrShortTerm(
  ctx: StateContext,
  button: 'again' | 'hard' | 'good',
  remainingSteps: number
): CardState {
  const [minimum, maximum] = minAndMaxReviewIntervals(ctx, 1)
  const fsrs: ItemState | undefined = ctx.fsrsNextStates?.[button]
  const memoryState = fsrsMemory(ctx, button)
  const interval = fsrs ? fsrs.interval : ctx.graduatingIntervalGood
  const shortTerm =
    fsrs !== undefined &&
    ctx.fsrsAllowShortTerm &&
    (ctx.fsrsShortTermWithStepsEnabled || ctx.steps.isEmpty()) &&
    fsrs.interval < 0.5

  if (shortTerm) {
    return learnState({
      remainingSteps,
      scheduledSecs: toU32(interval * 86_400),
      elapsedSecs: 0,
      memoryState
    })
  }
  return reviewState({
    scheduledDays: ctxReviewFuzz(ctx, Math.max(Math.round(interval), 1), minimum, maximum),
    easeFactor: ctx.initialEaseFactor,
    memoryState
  })
}

function answerAgain(_state: LearnState, ctx: StateContext): CardState {
  const againDelay = ctx.steps.againDelaySecsLearn()
  if (againDelay !== null) {
    return learnState({
      remainingSteps: ctx.steps.remainingForFailed(),
      scheduledSecs: againDelay,
      elapsedSecs: 0,
      memoryState: fsrsMemory(ctx, 'again')
    })
  }
  return graduateOrShortTerm(ctx, 'again', ctx.steps.remainingForFailed())
}

function answerHard(state: LearnState, ctx: StateContext): CardState {
  const hardDelay = ctx.steps.hardDelaySecs(state.remainingSteps)
  if (hardDelay !== null) {
    return {
      ...state,
      scheduledSecs: hardDelay,
      elapsedSecs: 0,
      memoryState: fsrsMemory(ctx, 'hard')
    }
  }
  return graduateOrShortTerm(ctx, 'hard', state.remainingSteps)
}

function answerGood(state: LearnState, ctx: StateContext): CardState {
  const goodDelay = ctx.steps.goodDelaySecs(state.remainingSteps)
  if (goodDelay !== null) {
    return learnState({
      remainingSteps: ctx.steps.remainingForGood(state.remainingSteps),
      scheduledSecs: goodDelay,
      elapsedSecs: 0,
      memoryState: fsrsMemory(ctx, 'good')
    })
  }
  return graduateOrShortTerm(ctx, 'good', state.remainingSteps)
}

function answerEasy(ctx: StateContext): ReviewState {
  let [minimum, maximum] = minAndMaxReviewIntervals(ctx, 1)
  let interval: number
  const states = ctx.fsrsNextStates
  if (states) {
    const good = ctxReviewFuzz(ctx, states.good.interval, minimum, maximum)
    minimum = good + 1
    interval = toU32(Math.max(Math.round(states.easy.interval), 1))
  } else {
    interval = ctx.graduatingIntervalEasy
  }
  return reviewState({
    scheduledDays: ctxReviewFuzz(ctx, interval, minimum, maximum),
    easeFactor: ctx.initialEaseFactor,
    memoryState: fsrsMemory(ctx, 'easy')
  })
}
