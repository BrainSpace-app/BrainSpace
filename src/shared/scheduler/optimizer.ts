// Fits the FSRS parameters to one person's answers, so the intervals follow how fast that person forgets.
// The loss and the pull towards the default parameters follow open-spaced-repetition/fsrs-rs (src/training.rs).

import { DEFAULT_PARAMETERS, clipParameters, powerForgettingCurve, step, type MemoryState } from './fsrs'

/** One answer of a card: the rating, and the days since the answer before (0 for the first, or on the same day). */
export interface ReviewItem {
  rating: number
  deltaT: number
}

/** A card's answers from its first one on, oldest first. */
export type CardHistory = readonly ReviewItem[]

export interface Fit {
  parameters: number[]
  /** Answers given a day or more after the one before: the ones a prediction can be checked against. */
  reviews: number
  /** Mean log loss on the cards kept out of the fit: with the default parameters, and with the fitted ones. */
  defaultLoss: number
  fittedLoss: number
}

/** Below this many checkable answers the default parameters are the better guess. */
export const MIN_REVIEWS = 250

/** The first four parameters are the first intervals, in days: they differ between learners by a factor. */
const FIRST_INTERVALS = 4

/**
 * How far each parameter typically lies from its default across learners: a factor of e for the first intervals,
 * a distance for the others. The fit pays for moving away from the defaults in these units, so few answers
 * change little and many answers decide.
 */
const PRIOR_SPREAD = [
  1, 1, 1, 1, 0.57, 0.28, 0.6, 0.12, 0.39, 0.18, 0.33, 0.3, 0.09, 0.16, 0.57, 0.25, 1.03, 0.31, 0.32, 0.14, 0.27
]

const ITERATIONS = 120
const LEARNING_RATE = 0.06
const NUDGE = 1e-4
const EVERY_NTH_HELD_OUT = 5

/** Summed log loss of predicting each checkable answer of the cards, and how many there were. */
export function logLoss(w: readonly number[], histories: readonly CardHistory[]): { sum: number; count: number } {
  let sum = 0
  let count = 0
  for (const history of histories) {
    let state: MemoryState = { stability: 0, difficulty: 0 }
    for (let i = 0; i < history.length; i++) {
      const { rating, deltaT } = history[i]
      if (i > 0 && deltaT > 0) {
        const recall = Math.min(Math.max(powerForgettingCurve(w, deltaT, state.stability), 1e-6), 1 - 1e-6)
        sum -= Math.log(rating > 1 ? recall : 1 - recall)
        count++
      }
      state = step(w, deltaT, rating, state, i)
    }
  }
  return { sum, count }
}

/** The parameters `offsets` away from the defaults, in units of the typical spread. */
function parametersAt(offsets: readonly number[]): number[] {
  return clipParameters(
    DEFAULT_PARAMETERS.map((value, i) =>
      i < FIRST_INTERVALS ? value * Math.exp(offsets[i] * PRIOR_SPREAD[i]) : value + offsets[i] * PRIOR_SPREAD[i]
    ),
    1,
    false
  )
}

/**
 * Fits the parameters to the cards' answers. Every fifth card is kept out of the fit, to compare the fitted
 * parameters with the defaults on answers the fit has not seen: use the result only when `fittedLoss` is lower.
 * Returns null when there are too few answers. `pause` is awaited between passes over the answers, so a caller
 * can let other work run.
 */
export async function fitParameters(
  histories: readonly CardHistory[],
  pause: () => Promise<void> = async () => {}
): Promise<Fit | null> {
  const train = histories.filter((_, i) => i % EVERY_NTH_HELD_OUT !== EVERY_NTH_HELD_OUT - 1)
  const heldOut = histories.filter((_, i) => i % EVERY_NTH_HELD_OUT === EVERY_NTH_HELD_OUT - 1)
  const defaults = logLoss(DEFAULT_PARAMETERS, heldOut)
  const reviews = logLoss(DEFAULT_PARAMETERS, train).count + defaults.count
  if (reviews < MIN_REVIEWS || defaults.count === 0) return null

  const cost = (offsets: readonly number[]): number =>
    logLoss(parametersAt(offsets), train).sum + offsets.reduce((total, offset) => total + offset * offset, 0)

  // Adam over the offsets, with the slope measured by nudging one parameter at a time
  const offsets = DEFAULT_PARAMETERS.map(() => 0)
  const mean = offsets.map(() => 0)
  const variance = offsets.map(() => 0)
  let best = { cost: cost(offsets), offsets: [...offsets] }
  for (let iteration = 1; iteration <= ITERATIONS; iteration++) {
    const here = cost(offsets)
    if (here < best.cost) best = { cost: here, offsets: [...offsets] }
    const slope: number[] = []
    for (let i = 0; i < offsets.length; i++) {
      const nudged = [...offsets]
      nudged[i] += NUDGE
      slope.push((cost(nudged) - here) / NUDGE)
      await pause()
    }
    const rate = LEARNING_RATE * 0.5 * (1 + Math.cos((Math.PI * (iteration - 1)) / ITERATIONS))
    for (let i = 0; i < offsets.length; i++) {
      mean[i] = 0.9 * mean[i] + 0.1 * slope[i]
      variance[i] = 0.999 * variance[i] + 0.001 * slope[i] * slope[i]
      const meanNow = mean[i] / (1 - Math.pow(0.9, iteration))
      const varianceNow = variance[i] / (1 - Math.pow(0.999, iteration))
      offsets[i] -= (rate * meanNow) / (Math.sqrt(varianceNow) + 1e-8)
    }
  }
  const last = cost(offsets)
  if (last < best.cost) best = { cost: last, offsets: [...offsets] }

  const parameters = parametersAt(best.offsets)
  return {
    parameters,
    reviews,
    defaultLoss: defaults.sum / defaults.count,
    fittedLoss: logLoss(parameters, heldOut).sum / defaults.count
  }
}
