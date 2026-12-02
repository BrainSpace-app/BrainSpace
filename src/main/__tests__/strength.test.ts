import { describe, expect, it } from 'vitest'
import { FSRS } from '../../shared/scheduler/fsrs'
import type { CardState } from '../../shared/scheduler/types'
import { cardStrength } from '../strength'

const DAY = 86_400_000
const fsrs = new FSRS()
const now = 1_700_000_000_000
const review = (stability: number | null): CardState => ({
  kind: 'review',
  scheduledDays: 10,
  elapsedDays: 0,
  easeFactor: 2.5,
  lapses: 0,
  leeched: false,
  memoryState: stability === null ? null : { stability, difficulty: 5 }
})

describe('cardStrength', () => {
  it('is null for a new card, and for one never answered', () => {
    expect(cardStrength({ kind: 'new', position: 0 }, null, now, fsrs)).toBeNull()
    expect(cardStrength(review(10), null, now, fsrs)).toBeNull()
  })

  it('is certain right after an answer, 90 % after as many days as the stability, and less and less later', () => {
    expect(cardStrength(review(10), now, now, fsrs)).toBe(1)
    expect(cardStrength(review(10), now - 10 * DAY, now, fsrs)).toBeCloseTo(0.9, 2)
    const later = [20, 60, 365].map((days) => cardStrength(review(10), now - days * DAY, now, fsrs)!)
    expect(later[0]).toBeLessThan(0.9)
    expect(later[1]).toBeLessThan(later[0])
    expect(later[2]).toBeLessThan(later[1])
    expect(later[2]).toBeGreaterThan(0)
  })

  it('is higher for a more stable memory after the same time', () => {
    expect(cardStrength(review(100), now - 30 * DAY, now, fsrs)!).toBeGreaterThan(cardStrength(review(10), now - 30 * DAY, now, fsrs)!)
  })

  it('tells from interval and ease for a review card without a memory state: 90 % when it is due', () => {
    expect(cardStrength(review(null), now - 10 * DAY, now, fsrs)).toBeCloseTo(0.9, 2)
  })

  it('takes a lapsed card\'s memory from after the lapse', () => {
    const learning = { kind: 'learning' as const, remainingSteps: 1, scheduledSecs: 600, elapsedSecs: 0, memoryState: { stability: 1, difficulty: 7 } }
    const lapsed: CardState = { kind: 'relearning', learning, review: review(50) as Extract<CardState, { kind: 'review' }> }
    expect(cardStrength(lapsed, now - 5 * DAY, now, fsrs)!).toBeLessThan(cardStrength(review(50), now - 5 * DAY, now, fsrs)!)
    // in its first steps with nothing known yet
    expect(cardStrength({ ...learning, memoryState: null }, now - DAY, now, fsrs)).toBeNull()
  })

  it('does not go back in time: an answer in the future counts as now', () => {
    expect(cardStrength(review(10), now + DAY, now, fsrs)).toBe(1)
  })
})
