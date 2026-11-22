import { describe, expect, it } from 'vitest'
import { MIN_SYNC_PASSWORD } from './sync'
import { suggestPassphrase } from './passphrase'

describe('suggested sync passwords', () => {
  it('are six words long enough for the rule, and differ each time', () => {
    const one = suggestPassphrase()
    expect(one).toMatch(/^[a-z]+(-[a-z]+){5}$/)
    expect(one.length).toBeGreaterThanOrEqual(MIN_SYNC_PASSWORD)
    expect(suggestPassphrase()).not.toBe(one)
  })
})
