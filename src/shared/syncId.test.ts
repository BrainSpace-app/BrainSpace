import { describe, expect, it } from 'vitest'
import { isDeckUid, isSyncId } from './syncId'

describe('sync ids', () => {
  it('accepts UUIDs and names of letters, digits, _ and -', () => {
    for (const id of ['0b7e2c3a-9f1d-4a6e-8c55-2d1f3e4a5b6c', 'd-x', 'a_B-9']) expect(isSyncId(id)).toBe(true)
  })

  it('refuses what could leave the folder or is not one name', () => {
    for (const id of ['', '.', '..', '.hidden', 'a/b', '/../../tmp/pwn', 'a\\b', 'a\0b', 'bad name', 'a\n', 'x'.repeat(129)]) expect(isSyncId(id)).toBe(false)
  })

  it('takes the d- of a deck uid into account, so that its document id fits', () => {
    expect(isDeckUid('x'.repeat(126))).toBe(true)
    expect(isDeckUid('x'.repeat(127))).toBe(false)
    expect(isSyncId(`d-${'x'.repeat(126)}`)).toBe(true)
  })
})
