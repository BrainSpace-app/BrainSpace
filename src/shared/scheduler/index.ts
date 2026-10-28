// TypeScript port of Anki's card state machine (rslib/src/scheduler/states/).
// Original: Copyright Ankitects Pty Ltd and contributors.
// License: GNU AGPL, version 3 or later; http://www.gnu.org/licenses/agpl.html

import { learningNextStates } from './learning'
import { relearningNextStates } from './relearning'
import { reviewNextStates } from './review'
import {
  learnState,
  type CardState,
  type IntervalKind,
  type ReviewState,
  type SchedulingStates,
  type StateContext
} from './types'

export * from './fsrs'
export * from './types'
export { LearningSteps } from './steps'

/** The possible next states for each answer button. */
export function nextStates(state: CardState, ctx: StateContext): SchedulingStates {
  switch (state.kind) {
    case 'new': {
      // New state acts like answering a failed learning card
      const next = learningNextStates(
        learnState({
          remainingSteps: ctx.steps.remainingForFailed(),
          scheduledSecs: 0,
          elapsedSecs: 0,
          memoryState: null
        }),
        ctx
      )
      // .. but with current as New, not Learning
      return { ...next, current: state }
    }
    case 'learning':
      return learningNextStates(state, ctx)
    case 'review':
      return reviewNextStates(state, ctx)
    case 'relearning':
      return relearningNextStates(state, ctx)
  }
}

export function intervalKind(state: CardState): IntervalKind {
  switch (state.kind) {
    case 'new':
      return { inSecs: 0 }
    case 'learning':
      return { inSecs: state.scheduledSecs }
    case 'review':
      return { inDays: state.scheduledDays }
    case 'relearning':
      return { inSecs: state.learning.scheduledSecs }
  }
}

/** Convert seconds-based intervals that pass the day barrier into days. */
export function maybeAsDays(kind: IntervalKind, secsUntilRollover: number): IntervalKind {
  if ('inSecs' in kind && kind.inSecs >= secsUntilRollover) {
    return { inDays: Math.trunc((kind.inSecs - secsUntilRollover) / 86_400) + 1 }
  }
  return kind
}

/** Returns the underlying review state, if it exists. */
export function reviewStateOf(state: CardState): ReviewState | null {
  if (state.kind === 'review') return state
  if (state.kind === 'relearning') return state.review
  return null
}
