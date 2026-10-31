import { describe, expect, it } from 'vitest'
import { clamp } from './clamp'

describe('clamp', () => {
  it('returns min when the value is below the range', () => {
    expect(clamp(-5, 0, 10)).toBe(0)
  })

  it('returns max when the value is above the range', () => {
    expect(clamp(15, 0, 10)).toBe(10)
  })

  it('returns the value when it is inside the range', () => {
    expect(clamp(7, 0, 10)).toBe(7)
  })

  it('returns the bounds when the value equals them', () => {
    expect(clamp(0, 0, 10)).toBe(0)
    expect(clamp(10, 0, 10)).toBe(10)
  })
})
