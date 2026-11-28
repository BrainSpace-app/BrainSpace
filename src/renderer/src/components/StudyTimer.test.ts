import { expect, it } from 'vitest'
import { formatElapsed } from './StudyTimer'

it('shows minutes and seconds under an hour', () => {
  expect(formatElapsed(0)).toBe('0:00')
  expect(formatElapsed(9_999)).toBe('0:09')
  expect(formatElapsed(65_000)).toBe('1:05')
  expect(formatElapsed(59 * 60_000 + 59_000)).toBe('59:59')
})

it('shows hours, minutes and seconds from an hour on', () => {
  expect(formatElapsed(3_600_000)).toBe('1:00:00')
  expect(formatElapsed(2 * 3_600_000 + 5 * 60_000 + 7_000)).toBe('2:05:07')
})
