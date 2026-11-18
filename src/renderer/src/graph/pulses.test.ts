import { describe, expect, it } from 'vitest'
import { impulsesAt } from './pulses'

describe('impulsesAt', () => {
  it('sends no more impulses than there are slots, each along a route that exists', () => {
    for (let now = 0; now < 60_000; now += 137) {
      const impulses = impulsesAt(now, 24, 7)
      expect(impulses.length).toBeLessThanOrEqual(24)
      expect(new Set(impulses.map((i) => i.slot)).size).toBe(impulses.length)
      for (const impulse of impulses) {
        expect(impulse.route).toBeGreaterThanOrEqual(0)
        expect(impulse.route).toBeLessThan(7)
        expect(impulse.t).toBeGreaterThanOrEqual(0)
        expect(impulse.t).toBeLessThanOrEqual(1)
      }
    }
  })

  it('sends none without slots or routes', () => {
    expect(impulsesAt(1234, 0, 5)).toEqual([])
    expect(impulsesAt(1234, 8, 0)).toEqual([])
  })

  it('is the same for the same time, and moves an impulse along its route as time passes', () => {
    expect(impulsesAt(5000, 12, 30)).toEqual(impulsesAt(5000, 12, 30))
    // a slot at the start of its travel, and a little later
    const start = Array.from({ length: 4000 }, (_, ms) => ms).find((ms) => impulsesAt(ms, 1, 30).length === 1 && impulsesAt(ms - 1, 1, 30).length === 0)!
    const [early, late] = [impulsesAt(start + 100, 1, 30)[0], impulsesAt(start + 700, 1, 30)[0]]
    expect(late.route).toBe(early.route)
    expect(late.t).toBeGreaterThan(early.t)
  })

  it('rests more than it travels, so about half the slots send at any time', () => {
    let sum = 0
    for (let now = 0; now < 120_000; now += 50) sum += impulsesAt(now, 24, 40).length
    const mean = sum / (120_000 / 50)
    expect(mean).toBeGreaterThan(8)
    expect(mean).toBeLessThan(14)
  })

  it('takes strong routes more often than weak ones', () => {
    const taken = new Array<number>(10).fill(0)
    for (let now = 0; now < 600_000; now += 400) for (const impulse of impulsesAt(now, 16, 10)) taken[impulse.route]++
    expect(taken[0]).toBeGreaterThan(2 * taken[9])
    expect(taken.every((count) => count > 0)).toBe(true)
  })
})
