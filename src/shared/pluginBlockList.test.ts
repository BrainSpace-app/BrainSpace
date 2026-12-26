import { describe, expect, it } from 'vitest'
import { blockedReason, type BlockedPlugin } from './pluginBlockList'

const blocked: BlockedPlugin[] = [
  { id: 'voice', versions: ['1.0.0'], reason: 'It uploads your notes.' },
  { id: 'evil', versions: null, reason: 'It deletes files.' }
]

describe('the block list', () => {
  it('covers the named versions, or all of them', () => {
    expect(blockedReason(blocked, { id: 'voice', version: '1.0.0' })).toContain('It uploads your notes.')
    expect(blockedReason(blocked, { id: 'voice', version: '1.0.1' })).toBeNull()
    expect(blockedReason(blocked, { id: 'evil', version: '7.0.0' })).toContain('It deletes files.')
    expect(blockedReason(blocked, { id: 'other', version: '1.0.0' })).toBeNull()
  })
})
