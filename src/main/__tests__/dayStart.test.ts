import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { dayStart } from '../study'

const ROLLOVER = 4
const at = (iso: string): number => Date.parse(iso)

describe('dayStart in a time zone with daylight saving time', () => {
  const tz = process.env.TZ
  beforeAll(() => {
    process.env.TZ = 'Europe/Berlin'
  })
  afterAll(() => {
    if (tz === undefined) delete process.env.TZ
    else process.env.TZ = tz
  })

  it('starts the day at the rollover hour on an ordinary day', () => {
    expect(dayStart(at('2026-06-10T10:00:00+02:00'), ROLLOVER)).toBe(at('2026-06-10T04:00:00+02:00'))
    expect(dayStart(at('2026-06-10T03:59:00+02:00'), ROLLOVER)).toBe(at('2026-06-09T04:00:00+02:00'))
  })

  it('keeps the previous day before the rollover on the morning the clocks go back', () => {
    const now = at('2026-10-25T03:30:00+01:00')
    expect(dayStart(now, ROLLOVER)).toBe(at('2026-10-24T04:00:00+02:00'))
  })

  it('starts today at the rollover on the morning the clocks go forward', () => {
    const now = at('2026-03-29T04:30:00+02:00')
    expect(dayStart(now, ROLLOVER)).toBe(at('2026-03-29T04:00:00+02:00'))
  })

  it.each([
    ['clocks go forward', '2026-03-28T00:00:00Z'],
    ['clocks go back', '2026-10-24T00:00:00Z']
  ])('puts every moment around the change (%s) in the study day that contains it', (_, from) => {
    for (let now = at(from); now < at(from) + 3 * 86_400_000; now += 15 * 60_000) {
      const start = new Date(dayStart(now, ROLLOVER))
      const nextStart = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1, ROLLOVER)
      expect(start.getHours()).toBe(ROLLOVER)
      expect(start.getTime()).toBeLessThanOrEqual(now)
      expect(nextStart.getTime()).toBeGreaterThan(now)
    }
  })
})
