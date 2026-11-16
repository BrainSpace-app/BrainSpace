import { describe, expect, it } from 'vitest'
import { DEFAULT_PARAMETERS, FSRS, powerForgettingCurve, step, type MemoryState } from '../fsrs'
import { MIN_REVIEWS, fitParameters, logLoss, type CardHistory } from '../optimizer'

/** A repeatable random number in [0, 1). */
function random(seed: number): () => number {
  let t = seed
  return () => {
    t = (t + 0x6d2b79f5) | 0
    let r = Math.imul(t ^ (t >>> 15), 1 | t)
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r
    return ((r ^ (r >>> 14)) >>> 0) / 4_294_967_296
  }
}

/** Answers of a learner whose memory follows `truth`, on cards scheduled with the default parameters. */
function simulate(truth: readonly number[], cards: number, answersPerCard: number, seed: number): CardHistory[] {
  const next = random(seed)
  const scheduler = new FSRS()
  return Array.from({ length: cards }, () => {
    const first = next() < 0.3 ? 1 : 3
    const history = [{ rating: first, deltaT: 0 }]
    let real: MemoryState = step(truth, 0, first, { stability: 0, difficulty: 0 }, 0)
    let assumed = scheduler.nextStates(null, 0.9, 0)[first === 1 ? 'again' : 'good']
    for (let i = 1; i < answersPerCard; i++) {
      const deltaT = Math.max(Math.round(assumed.interval), 1)
      const rating = next() < powerForgettingCurve(truth, deltaT, real.stability) ? 3 : 1
      history.push({ rating, deltaT })
      real = step(truth, deltaT, rating, real, i)
      assumed = scheduler.nextStates(assumed.memory, 0.9, deltaT)[rating === 1 ? 'again' : 'good']
    }
    return history
  })
}

/** Forgets new cards much faster than the average learner. */
const FORGETFUL = DEFAULT_PARAMETERS.map((value, i) => (i < 4 ? value * 0.35 : value))

describe('fitParameters', () => {
  it('predicts a forgetful learner better than the default parameters, on cards it has not seen', async () => {
    const fit = (await fitParameters(simulate(FORGETFUL, 600, 6, 1)))!
    expect(fit.reviews).toBe(3000)
    expect(fit.fittedLoss).toBeLessThan(fit.defaultLoss - 0.01)
    // the first interval after "Good" moves towards the learner's real one
    expect(fit.parameters[2]).toBeLessThan(DEFAULT_PARAMETERS[2] * 0.7)

    const unseen = simulate(FORGETFUL, 400, 6, 2)
    expect(logLoss(fit.parameters, unseen).sum).toBeLessThan(logLoss(DEFAULT_PARAMETERS, unseen).sum)
  })

  it('predicts a learner the defaults already describe as well as they do', async () => {
    const fit = (await fitParameters(simulate(DEFAULT_PARAMETERS, 300, 6, 3)))!
    expect(Math.abs(fit.fittedLoss - fit.defaultLoss)).toBeLessThan(0.02)
  })

  it('does not fit on few answers', async () => {
    const few = simulate(FORGETFUL, 40, 6, 4)
    expect(logLoss(DEFAULT_PARAMETERS, few).count).toBeLessThan(MIN_REVIEWS)
    expect(await fitParameters(few)).toBeNull()
  })

  it('pauses between passes, so other work can run', async () => {
    let pauses = 0
    await fitParameters(simulate(FORGETFUL, 60, 6, 5), () => Promise.resolve(void pauses++))
    expect(pauses).toBeGreaterThan(100)
  })
})
