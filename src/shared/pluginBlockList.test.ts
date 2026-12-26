import { describe, expect, it } from 'vitest'
import { blockedReason, isBlockList, type BlockedPlugin } from './pluginBlockList'

const blocked: BlockedPlugin[] = [
  { id: 'voice', versions: ['1.0.0'], reason: 'It uploads your notes.' },
  { id: 'evil', versions: null, reason: 'It deletes files.' }
]

describe('the block list', () => {
  it('is recognised only when every entry can be read', () => {
    expect(isBlockList(blocked)).toBe(true)
    expect(isBlockList([])).toBe(true)
    for (const broken of [null, {}, { blocked }, 'voice', [null], [{ id: 'voice' }], [{ id: 'voice', versions: 'all', reason: 'x' }], [{ id: 'voice', versions: [1], reason: 'x' }]]) {
      expect(isBlockList(broken)).toBe(false)
    }
  })

  it('covers the named versions, or all of them', () => {
    expect(blockedReason(blocked, { id: 'voice', version: '1.0.0' })).toContain('It uploads your notes.')
    expect(blockedReason(blocked, { id: 'voice', version: '1.0.1' })).toBeNull()
    expect(blockedReason(blocked, { id: 'evil', version: '7.0.0' })).toContain('It deletes files.')
    expect(blockedReason(blocked, { id: 'other', version: '1.0.0' })).toBeNull()
  })
})
