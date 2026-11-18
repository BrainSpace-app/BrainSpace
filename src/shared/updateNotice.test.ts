import { describe, expect, it } from 'vitest'
import { readDismissed, SECURITY_REMINDER, showUpdateNotice } from './updateNotice'

const DAY = 24 * 60 * 60 * 1000
const NOW = 100 * DAY

describe('showUpdateNotice', () => {
  const update = { version: '2.0.0', security: false }

  it('shows a release that was not dismissed', () => {
    expect(showUpdateNotice(update, null, NOW)).toBe(true)
  })

  it('shows the next release after one was dismissed', () => {
    expect(showUpdateNotice({ ...update, version: '2.0.1' }, { version: '2.0.0', at: NOW }, NOW)).toBe(true)
  })

  it('keeps a dismissed notice hidden until the next release', () => {
    expect(showUpdateNotice(update, { version: '2.0.0', at: NOW - 365 * DAY }, NOW)).toBe(false)
  })

  it('shows a dismissed security notice again after three days', () => {
    const security = { version: '2.0.0', security: true }
    expect(showUpdateNotice(security, { version: '2.0.0', at: NOW - SECURITY_REMINDER + 1 }, NOW)).toBe(false)
    expect(showUpdateNotice(security, { version: '2.0.0', at: NOW - SECURITY_REMINDER }, NOW)).toBe(true)
  })
})

describe('readDismissed', () => {
  it('reads what was stored and nothing else', () => {
    expect(readDismissed({ version: '2.0.0', at: 5 })).toEqual({ version: '2.0.0', at: 5 })
    expect(readDismissed('2.0.0')).toBeNull()
    expect(readDismissed(undefined)).toBeNull()
    expect(readDismissed({ version: '2.0.0' })).toBeNull()
  })
})
