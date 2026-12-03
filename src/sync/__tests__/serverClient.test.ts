import { describe, expect, it } from 'vitest'
import { retryAfter } from '../server'

const limited = (value: string | null): Response => new Response(null, { status: 429, headers: value === null ? {} : { 'Retry-After': value } })

describe('Retry-After', () => {
  it('takes seconds, or an HTTP date, and else waits a minute', () => {
    const now = Date.parse('2026-12-03T12:00:00Z')
    expect(retryAfter(limited('30'), now)).toBe(30)
    expect(retryAfter(limited('Thu, 03 Dec 2026 12:02:00 GMT'), now)).toBe(120)
    expect(retryAfter(limited('Thu, 03 Dec 2026 11:00:00 GMT'), now)).toBe(0)
    expect(retryAfter(limited('soon'), now)).toBe(60)
    expect(retryAfter(limited(null), now)).toBe(60)
  })
})
