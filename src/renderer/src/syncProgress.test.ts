import { expect, it } from 'vitest'
import { fraction, movement, shortTimeLeft, timeLeft, transferred } from './syncProgress'

const MINUTE = 60_000
const MB = 1024 * 1024

it.each([
  [0, 'less than a minute left', '< 1 min'],
  [59_000, 'less than a minute left', '< 1 min'],
  [MINUTE, 'about 1 min left', '1 min'],
  [2.2 * MINUTE, 'about 2 min left', '2 min'],
  [9.6 * MINUTE, 'about 10 min left', '10 min'],
  [23 * MINUTE, 'about 25 min left', '25 min'],
  [58 * MINUTE, 'about 1 h left', '1 h'],
  [85 * MINUTE, 'about 1 h 30 min left', '1 h 30 min'],
  [300 * MINUTE, 'about 5 h left', '5 h']
])('rounds %i ms for people', (ms, long, short) => {
  expect(timeLeft(ms)).toBe(long)
  expect(shortTimeLeft(ms)).toBe(short)
})

it('tells both amounts in the unit of the total', () => {
  expect(transferred({ done: 34.9 * MB, total: 120 * MB })).toBe('34 of 120 MB')
  expect(transferred({ done: 0.42 * MB, total: 3.5 * MB })).toBe('0.4 of 3.5 MB')
  expect(transferred({ done: 300 * MB, total: 5.2 * 1024 * MB })).toBe('0.3 of 5.2 GB')
  expect(transferred({ done: 12 * 1024, total: 400 * 1024 })).toBe('12 of 400 KB')
  expect(movement({ phase: 'uploading', done: MB, total: 2 * MB, remainingMs: null })).toBe('Uploading 1.0 of 2.0 MB')
})

it('keeps the share between nothing and all', () => {
  expect(fraction({ phase: 'uploading', done: 5, total: 0, remainingMs: null })).toBe(0)
  expect(fraction({ phase: 'uploading', done: 9, total: 3, remainingMs: null })).toBe(1)
})
