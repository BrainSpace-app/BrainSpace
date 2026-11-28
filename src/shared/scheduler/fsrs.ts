// TypeScript port of the FSRS-6 memory model from open-spaced-repetition/fsrs-rs v6.6.2
// (src/model.rs, src/inference.rs, src/parameter_clipper.rs).
// Original: Copyright (c) 2023, Open Spaced Repetition. BSD 3-Clause License.
// See reference/fsrs-rs/LICENSE.

export type Rating = 1 | 2 | 3 | 4 // Again, Hard, Good, Easy

export interface MemoryState {
  stability: number
  difficulty: number
}

export interface ItemState {
  memory: MemoryState
  /** Interval in days, not rounded. */
  interval: number
}

export interface NextStates {
  again: ItemState
  hard: ItemState
  good: ItemState
  easy: ItemState
}

export const FSRS5_DEFAULT_DECAY = 0.5
export const FSRS6_DEFAULT_DECAY = 0.1542

/** Default parameters. Fits the average person's learning habits. */
export const DEFAULT_PARAMETERS: readonly number[] = [
  0.212, 1.2931, 2.3065, 8.2956, 6.4133, 0.8334, 3.0194, 0.001, 1.8722, 0.1666, 0.796, 1.4835,
  0.0614, 0.2629, 1.6483, 0.6014, 1.8729, 0.5425, 0.0912, 0.0658, FSRS6_DEFAULT_DECAY
]

export const S_MIN = 0.001
export const S_MAX = 36500
export const D_MIN = 1
export const D_MAX = 10
const INIT_S_MAX = 100

const clamp = (v: number, lo: number, hi: number): number => Math.min(Math.max(v, lo), hi)

export class FSRS {
  readonly w: readonly number[]

  /** Pass an empty array to use the default parameters. Accepts 17, 19 or 21 parameters. */
  constructor(parameters: readonly number[] = []) {
    this.w = clipParameters(checkAndFillParameters(parameters), 1, false)
  }

  /** The intervals and memory states for each answer button. */
  nextStates(
    current: MemoryState | null,
    desiredRetention: number,
    daysElapsed: number
  ): NextStates {
    const state = current ?? { stability: 0, difficulty: 0 }
    const nth = current ? 1 : 0
    const item = (rating: Rating): ItemState => {
      const memory = validateState(step(this.w, daysElapsed, rating, state, nth))
      return { memory, interval: nextInterval(this.w, memory.stability, desiredRetention) }
    }
    return { again: item(1), hard: item(2), good: item(3), easy: item(4) }
  }

  /** Next interval for rescheduling. Stability may be null only for new cards. */
  nextInterval(stability: number | null, desiredRetention: number, rating: Rating): number {
    return nextInterval(this.w, stability ?? initStability(this.w, rating), desiredRetention)
  }

  /** Replay a full review history to get the memory state. */
  memoryState(
    reviews: readonly { rating: number; deltaT: number }[],
    startingState: MemoryState | null = null
  ): MemoryState {
    let state: MemoryState
    let start: number
    if (startingState) {
      state = startingState
      start = 0
    } else if (reviews.length === 0) {
      state = { stability: 0, difficulty: 0 }
      start = 0
    } else {
      const first = reviews[0]
      if (first.rating === 0) {
        state = { stability: S_MIN, difficulty: D_MIN }
      } else {
        const r = clamp(first.rating, 1, 4)
        state = {
          stability: clamp(initStability(this.w, r), S_MIN, S_MAX),
          difficulty: clamp(initDifficulty(this.w, r), D_MIN, D_MAX)
        }
      }
      start = 1
    }
    for (let i = start; i < reviews.length; i++) {
      state = step(this.w, reviews[i].deltaT, reviews[i].rating, state, i)
    }
    return validateState(state)
  }

  /**
   * The memory state of a card that was scheduled without FSRS, from its interval and ease: the interval is
   * taken as the time after which `sm2Retention` of such cards are still known.
   */
  memoryStateFromSm2(easeFactor: number, interval: number, sm2Retention = 0.9): MemoryState {
    const w = this.w
    const decay = -w[20]
    const factor = Math.pow(0.9, 1 / decay) - 1
    const stability = clamp((Math.max(interval, S_MIN) * factor) / (Math.pow(sm2Retention, 1 / decay) - 1), S_MIN, S_MAX)
    const growth = Math.exp(w[8]) * Math.pow(stability, -w[9]) * (Math.exp((1 - sm2Retention) * w[10]) - 1)
    const difficulty = 11 - (easeFactor - 1) / growth
    return validateState({ stability, difficulty: clamp(Number.isFinite(difficulty) ? difficulty : D_MAX, D_MIN, D_MAX) })
  }

  retrievability(state: MemoryState, daysElapsed: number): number {
    return powerForgettingCurve(this.w, daysElapsed, state.stability)
  }
}

/** Probability of recall after `t` days for stability `s`. */
export function powerForgettingCurve(w: readonly number[], t: number, s: number): number {
  const decay = -w[20]
  const factor = Math.exp(Math.log(0.9) / decay) - 1
  return Math.pow((t / s) * factor + 1, decay)
}

/** Days until retrievability drops to `desiredRetention`. */
export function nextInterval(
  w: readonly number[],
  stability: number,
  desiredRetention: number
): number {
  const decay = -w[20]
  const factor = Math.exp(Math.log(0.9) / decay) - 1
  return (stability / factor) * (Math.pow(desiredRetention, 1 / decay) - 1)
}

function initStability(w: readonly number[], rating: number): number {
  return w[Math.min(Math.max(rating - 1, 0), 3)]
}

function initDifficulty(w: readonly number[], rating: number): number {
  return w[4] - Math.exp(w[5] * Math.max(rating - 1, 0)) + 1
}

function meanReversion(w: readonly number[], newD: number): number {
  return w[7] * (initDifficulty(w, 4) - newD) + newD
}

function linearDamping(deltaD: number, oldD: number): number {
  return ((10 - oldD) * deltaD) / 9
}

function nextDifficulty(w: readonly number[], difficulty: number, rating: number): number {
  const deltaD = -w[6] * (rating - 3)
  return difficulty + linearDamping(deltaD, difficulty)
}

function stabilityAfterSuccess(
  w: readonly number[],
  lastS: number,
  lastD: number,
  r: number,
  rating: number
): number {
  const hardPenalty = rating === 2 ? w[15] : 1
  const easyBonus = rating === 4 ? w[16] : 1
  return (
    lastS *
    (Math.exp(w[8]) *
      (11 - lastD) *
      Math.pow(lastS, -w[9]) *
      (Math.exp((1 - r) * w[10]) - 1) *
      hardPenalty *
      easyBonus +
      1)
  )
}

function stabilityAfterFailure(w: readonly number[], lastS: number, lastD: number, r: number): number {
  const newS =
    w[11] *
    Math.pow(lastD, -w[12]) *
    (Math.pow(lastS + 1, w[13]) - 1) *
    Math.exp((1 - r) * w[14])
  const newSMin = lastS / Math.exp(w[17] * w[18])
  return Math.min(newS, newSMin)
}

function stabilityShortTerm(w: readonly number[], lastS: number, rating: number): number {
  const sinc = Math.exp(w[17] * (rating - 3 + w[18])) * Math.pow(lastS, -w[19])
  return lastS * (rating >= 3 ? Math.max(sinc, 1) : sinc)
}

/** The memory state after one answer; `nth` is the answer's position in the card's history. */
export function step(
  w: readonly number[],
  deltaT: number,
  rating: number,
  state: MemoryState,
  nth: number
): MemoryState {
  const lastS = clamp(state.stability, S_MIN, S_MAX)
  const lastD = clamp(state.difficulty, D_MIN, D_MAX)

  const r = powerForgettingCurve(w, deltaT, lastS)
  let newS =
    rating === 1 ? stabilityAfterFailure(w, lastS, lastD, r) : stabilityAfterSuccess(w, lastS, lastD, r, rating)
  if (deltaT === 0) {
    newS = stabilityShortTerm(w, lastS, rating)
  }

  let newD = clamp(meanReversion(w, nextDifficulty(w, lastD, rating)), D_MIN, D_MAX)

  if (nth === 0 && state.stability === 0) {
    const initRating = clamp(Math.trunc(rating), 1, 4)
    newS = initStability(w, initRating)
    newD = clamp(initDifficulty(w, initRating), D_MIN, D_MAX)
  }

  if (rating === 0) {
    newS = lastS
    newD = lastD
  }

  return { stability: clamp(newS, S_MIN, S_MAX), difficulty: newD }
}

function validateState(state: MemoryState): MemoryState {
  if (!Number.isFinite(state.stability) || !Number.isFinite(state.difficulty)) {
    throw new Error('FSRS: invalid memory state')
  }
  return state
}

export function checkAndFillParameters(parameters: readonly number[]): number[] {
  let w: number[]
  switch (parameters.length) {
    case 0:
      w = [...DEFAULT_PARAMETERS]
      break
    case 17:
      w = [...parameters]
      w[4] = w[5] * 2 + w[4]
      w[5] = Math.log(w[5] * 3 + 1) / 3
      w[6] += 0.5
      w.push(0, 0, 0, FSRS5_DEFAULT_DECAY)
      break
    case 19:
      w = [...parameters, 0, FSRS5_DEFAULT_DECAY]
      break
    case 21:
      w = [...parameters]
      break
    default:
      throw new Error(`FSRS: invalid parameter count ${parameters.length}`)
  }
  if (w.some((v) => !Number.isFinite(v))) throw new Error('FSRS: invalid parameters')
  return w
}

export function clipParameters(
  parameters: readonly number[],
  numRelearningSteps: number,
  enableShortTerm: boolean
): number[] {
  const w = parameters
  const w17w18Ceiling =
    numRelearningSteps > 1
      ? Math.min(
          Math.sqrt(
            Math.max(
              -(Math.log(w[11]) + Math.log(Math.pow(2, w[13]) - 1) + w[14] * 0.3) /
                numRelearningSteps,
              0.01
            )
          ),
          2
        )
      : 2
  const w19Floor = enableShortTerm ? 0.01 : 0
  const clamps: [number, number][] = [
    [S_MIN, INIT_S_MAX],
    [S_MIN, INIT_S_MAX],
    [S_MIN, INIT_S_MAX],
    [S_MIN, INIT_S_MAX],
    [D_MIN, D_MAX],
    [0.001, 4],
    [0.001, 4],
    [0.001, 0.75],
    [0, 4.5],
    [0, 0.8],
    [0.001, 3.5],
    [0.001, 5],
    [0.001, 0.25],
    [0.001, 0.9],
    [0, 4],
    [0, 1],
    [1, 6],
    [0, w17w18Ceiling],
    [0, w17w18Ceiling],
    [w19Floor, 0.8],
    [0.1, 0.8]
  ]
  return w.map((v, i) => clamp(v, clamps[i][0], clamps[i][1]))
}
