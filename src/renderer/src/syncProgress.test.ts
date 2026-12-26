import { expect, it } from 'vitest'
import { fraction, movement, progressText, shortTimeLeft, timeLeft, transferred } from './syncProgress'

const MINUTE = 60_000
const MB = 1024 * 1024

it.each([
  [0, 'less than a minute left', '< 1 min'],
  [59_000, 'less than a minute left', '< 1 min'],
  [MINUTE, 'about 1 min left', '1 min'],
  [2.2 * MINUTE, 'about 3 min left', '3 min'],
  [9.6 * MINUTE, 'about 10 min left', '10 min'],
  [23 * MINUTE, 'about 23 min left', '23 min'],
  [58 * MINUTE, 'about 58 min left', '58 min'],
  [85 * MINUTE, 'about 1 h left', '1 h'],
  [300 * MINUTE, 'about 5 h left', '5 h']
])('rounds %i ms for people', (ms, long, short) => {
  expect(timeLeft(ms)).toBe(long)
  expect(shortTimeLeft(ms)).toBe(short)
})

it('tells both amounts, and the time when it is known', () => {
  expect(transferred({ done: 300 * MB, total: 5.2 * 1024 * MB })).toBe('300.0 MB of 5.2 GB')
  expect(movement({ phase: 'uploading', done: MB, total: 2 * MB, remainingMs: null })).toBe('Uploading 1.0 MB of 2.0 MB')
  expect(progressText({ phase: 'uploading', done: MB, total: 2 * MB, remainingMs: null })).toBe('1.0 MB of 2.0 MB')
  expect(progressText({ phase: 'uploading', done: MB, total: 2 * MB, remainingMs: 3 * MINUTE })).toBe('1.0 MB of 2.0 MB, about 3 min left')
})

it('keeps the share between nothing and all', () => {
  expect(fraction({ phase: 'uploading', done: 5, total: 0, remainingMs: null })).toBe(0)
  expect(fraction({ phase: 'uploading', done: 9, total: 3, remainingMs: null })).toBe(1)
})
