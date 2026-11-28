// Expected values from open-spaced-repetition/fsrs-rs v6.6.2 (src/inference.rs). BSD-3-Clause.
// fsrs-rs computes in f32, this port in f64, so values are compared to 4 decimals.
import { describe, expect, it } from 'vitest'
import { FSRS, type NextStates } from '../fsrs'

const TEST_PARAMETERS = [
  0.6845422, 1.6790825, 4.7349424, 10.042885, 7.4410233, 0.64219797, 1.071918, 0.0025195254,
  1.432437, 0.1544, 0.8692766, 2.0696752, 0.0953, 0.2975, 2.4691248, 0.19542035, 3.201072,
  0.18046261, 0.121442534
]

function expectStates(actual: NextStates, expected: Record<keyof NextStates, [number, number]>) {
  for (const key of ['again', 'hard', 'good', 'easy'] as const) {
    const [stability, difficulty] = expected[key]
    expect(actual[key].memory.stability).toBeCloseTo(stability, 4)
    expect(actual[key].memory.difficulty).toBeCloseTo(difficulty, 4)
    expect(actual[key].interval).toBeCloseTo(stability, 4)
  }
}

describe('FSRS', () => {
  it('next states for a new card with default parameters', () => {
    expectStates(new FSRS().nextStates(null, 0.9, 0), {
      again: [0.212, 6.4133],
      hard: [1.2931, 5.1121707],
      good: [2.3065, 2.118104],
      easy: [8.2956, 1.0]
    })
  })

  it('next states after a review history', () => {
    const fsrs = new FSRS(TEST_PARAMETERS)
    const state = fsrs.memoryState([
      { rating: 1, deltaT: 0 },
      { rating: 3, deltaT: 1 },
      { rating: 3, deltaT: 3 },
      { rating: 3, deltaT: 8 }
    ])
    expectStates(fsrs.nextStates(state, 0.9, 21), {
      again: [2.9691455, 8.000659],
      hard: [17.091452, 7.6913934],
      good: [31.722992, 7.382128],
      easy: [71.7502, 7.0728626]
    })
    expect(fsrs.nextInterval(121.01552, 0.9, 1)).toBeCloseTo(121.01551, 3)
  })

  it('same-day ratings floor stability at its old value only for Good and Easy', () => {
    const next = new FSRS().nextStates({ stability: 10, difficulty: 5 }, 0.9, 0)
    expect(next.again.memory.stability).toBeCloseTo(3.0512489, 4)
    expect(next.hard.memory.stability).toBeCloseTo(5.2490704, 4)
    expect(next.good.memory.stability).toBeCloseTo(10, 4)
    expect(next.easy.memory.stability).toBeCloseTo(15.5343079, 4)
  })

  it('retrievability equals desired retention after the next interval', () => {
    const fsrs = new FSRS()
    const state = { stability: 10, difficulty: 5 }
    const days = fsrs.nextInterval(state.stability, 0.85, 3)
    expect(fsrs.retrievability(state, days)).toBeCloseTo(0.85, 6)
  })
})
