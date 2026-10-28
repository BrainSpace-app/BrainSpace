// TypeScript port of Anki's card state machine (rslib/src/scheduler/states/).
// Original: Copyright Ankitects Pty Ltd and contributors.
// License: GNU AGPL, version 3 or later; http://www.gnu.org/licenses/agpl.html

import type { MemoryState, NextStates } from './fsrs'
import type { LearningSteps } from './steps'

export interface NewState {
  kind: 'new'
  position: number
}

export interface LearnState {
  kind: 'learning'
  remainingSteps: number
  scheduledSecs: number
  elapsedSecs: number
  memoryState: MemoryState | null
}

export interface ReviewState {
  kind: 'review'
  scheduledDays: number
  elapsedDays: number
  easeFactor: number
  lapses: number
  leeched: boolean
  memoryState: MemoryState | null
}

export interface RelearnState {
  kind: 'relearning'
  learning: LearnState
  review: ReviewState
}

export type CardState = NewState | LearnState | ReviewState | RelearnState

export interface SchedulingStates {
  current: CardState
  again: CardState
  hard: CardState
  good: CardState
  easy: CardState
}

export type IntervalKind = { inSecs: number } | { inDays: number }

/** Info required during state transitions. */
export interface StateContext {
  /** In range `0..1`. Used to pick the final interval from the fuzz range. null disables fuzz. */
  fuzzFactor: number | null
  /** Set when FSRS is enabled; otherwise the SM-2 (ease factor) path is used. */
  fsrsNextStates: NextStates | null
  fsrsShortTermWithStepsEnabled: boolean
  fsrsAllowShortTerm: boolean
  // learning
  steps: LearningSteps
  graduatingIntervalGood: number
  graduatingIntervalEasy: number
  initialEaseFactor: number
  // reviewing
  hardMultiplier: number
  easyMultiplier: number
  intervalMultiplier: number
  maximumReviewInterval: number
  leechThreshold: number
  // relearning
  relearnSteps: LearningSteps
  lapseMultiplier: number
  minimumLapseInterval: number
}

export const INITIAL_EASE_FACTOR = 2.5
export const MINIMUM_EASE_FACTOR = 1.3
export const EASE_FACTOR_AGAIN_DELTA = -0.2
export const EASE_FACTOR_HARD_DELTA = -0.15
export const EASE_FACTOR_EASY_DELTA = 0.15

/** Rust's saturating `f32 as u32` cast. */
export const toU32 = (v: number): number => (Number.isNaN(v) ? 0 : Math.max(0, Math.trunc(v)))

/** Return the minimum and maximum review intervals. */
export function minAndMaxReviewIntervals(ctx: StateContext, minimum: number): [number, number] {
  const maximum = Math.max(ctx.maximumReviewInterval, 1)
  return [Math.min(Math.max(minimum, 1), maximum), maximum]
}

export function learnState(fields: Omit<LearnState, 'kind'>): LearnState {
  return { kind: 'learning', ...fields }
}

export function reviewState(fields: Partial<Omit<ReviewState, 'kind'>> = {}): ReviewState {
  return {
    kind: 'review',
    scheduledDays: 0,
    elapsedDays: 0,
    easeFactor: INITIAL_EASE_FACTOR,
    lapses: 0,
    leeched: false,
    memoryState: null,
    ...fields
  }
}

export function relearnState(learning: LearnState, review: ReviewState): RelearnState {
  return { kind: 'relearning', learning, review }
}
