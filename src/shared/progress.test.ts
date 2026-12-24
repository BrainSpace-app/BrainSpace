import { expect, it } from 'vitest'
import { wellKnownShare } from './progress'

const none = { new: 0, learning: 0, young: 0, mature: 0, suspended: 0 }

it('does not count familiar cards as well known', () => {
  expect(wellKnownShare({ ...none, young: 7 })).toBe(0)
  expect(wellKnownShare({ ...none, new: 1, learning: 1, young: 1, mature: 1 })).toBe(25)
})

it('leaves suspended cards out', () => {
  expect(wellKnownShare({ ...none, mature: 2, suspended: 6 })).toBe(100)
  expect(wellKnownShare({ ...none, suspended: 3 })).toBe(0)
})
