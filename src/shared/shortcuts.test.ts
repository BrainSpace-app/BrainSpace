import { describe, expect, it } from 'vitest'
import { isShortcut, SHORTCUTS } from './shortcuts'

const press = (key: string, mods: Partial<{ ctrlKey: boolean; shiftKey: boolean; altKey: boolean; metaKey: boolean }> = {}) => ({
  key,
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  metaKey: false,
  ...mods
})

describe('shortcuts off the Mac', () => {
  it('matches Ctrl and Shift exactly', () => {
    expect(isShortcut(SHORTCUTS.addCards!, press('n', { ctrlKey: true }))).toBe(true)
    expect(isShortcut(SHORTCUTS.addCards!, press('N', { ctrlKey: true, shiftKey: true }))).toBe(false)
    expect(isShortcut(SHORTCUTS.newDeck!, press('N', { ctrlKey: true, shiftKey: true }))).toBe(true)
    expect(isShortcut(SHORTCUTS.addCards!, press('n'))).toBe(false)
  })

  it('knows the sign keys', () => {
    expect(isShortcut(SHORTCUTS.toggleSidebar!, press('\\', { ctrlKey: true }))).toBe(true)
    expect(isShortcut(SHORTCUTS.zoomIn!, press('=', { ctrlKey: true }))).toBe(true)
    expect(isShortcut(SHORTCUTS.settings!, press(',', { ctrlKey: true }))).toBe(true)
  })
})
