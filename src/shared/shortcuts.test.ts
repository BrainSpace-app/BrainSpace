import { describe, expect, it } from 'vitest'
import { allowedWindowAction, isShortcut, linuxShortcut, roleShortcut, SHORTCUTS } from './shortcuts'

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

  it('zooms in on a German keyboard and from the number pad', () => {
    // = is Shift+0 on QWERTZ
    expect(isShortcut(SHORTCUTS.zoomIn!, press('=', { ctrlKey: true, shiftKey: true }))).toBe(true)
    // + has its own key on QWERTZ and on the number pad
    expect(isShortcut(SHORTCUTS.zoomIn!, press('+', { ctrlKey: true }))).toBe(true)
    expect(isShortcut(SHORTCUTS.zoomIn!, press('+', { ctrlKey: true, shiftKey: true }))).toBe(true)
    expect(isShortcut(SHORTCUTS.zoomOut!, press('+', { ctrlKey: true }))).toBe(false)
  })

  it('needs Alt only where the shortcut has it', () => {
    expect(isShortcut(SHORTCUTS.devTools!, press('i', { ctrlKey: true, altKey: true }))).toBe(true)
    expect(isShortcut(SHORTCUTS.devTools!, press('i', { ctrlKey: true }))).toBe(false)
    expect(isShortcut(SHORTCUTS.print!, press('p', { ctrlKey: true, altKey: true }))).toBe(false)
  })

  it('ignores presses with the Super or Windows key', () => {
    expect(isShortcut(SHORTCUTS.addCards!, press('n', { ctrlKey: true, metaKey: true }))).toBe(false)
    expect(isShortcut(SHORTCUTS.addCards!, press('n', { metaKey: true }))).toBe(false)
  })
})

describe('linuxShortcut', () => {
  it('finds the menu item or window action', () => {
    expect(linuxShortcut(press('n', { ctrlKey: true }))).toBe('addCards')
    expect(linuxShortcut(press('N', { ctrlKey: true, shiftKey: true }))).toBe('newDeck')
    expect(linuxShortcut(press('+', { ctrlKey: true }))).toBe('zoomIn')
    expect(linuxShortcut(press('n'))).toBe(null)
  })

  it('quits with Ctrl+Q, as Linux apps do', () => {
    expect(linuxShortcut(press('q', { ctrlKey: true }))).toBe('quit')
    expect(linuxShortcut(press('q'))).toBe(null)
  })

  it('leaves out the dialog mode, which is macOS only', () => {
    expect(linuxShortcut(press('D', { ctrlKey: true, shiftKey: true }))).toBe(null)
  })
})

describe('allowedWindowAction', () => {
  it('allows reloading and the developer tools in development only', () => {
    expect(allowedWindowAction('reload', true)).toBe(true)
    expect(allowedWindowAction('devTools', true)).toBe(true)
    expect(allowedWindowAction('reload', false)).toBe(false)
    expect(allowedWindowAction('devTools', false)).toBe(false)
  })

  it('always allows zooming and quitting', () => {
    for (const action of ['zoomIn', 'zoomOut', 'resetZoom', 'quit']) expect(allowedWindowAction(action, false)).toBe(true)
  })

  it('rejects anything else', () => {
    expect(allowedWindowAction('print', true)).toBe(false)
    expect(allowedWindowAction('close', true)).toBe(false)
  })
})

describe('roleShortcut', () => {
  it('gives the menu roles their standard macOS keys', () => {
    expect(roleShortcut('quit', 'darwin')).toBe('Command+Q')
    expect(roleShortcut('close', 'darwin')).toBe('Command+W')
    expect(roleShortcut('hide', 'darwin')).toBe('Command+H')
    expect(roleShortcut('hideOthers', 'darwin')).toBe('Command+Option+H')
    expect(roleShortcut('minimize', 'darwin')).toBe('Command+M')
    expect(roleShortcut('toggleFullScreen', 'darwin')).toBe('Control+Command+F')
    expect(roleShortcut('copy', 'darwin')).toBe('Command+C')
    expect(roleShortcut('redo', 'darwin')).toBe('Command+Shift+Z')
  })

  it('leaves roles without a standard key alone', () => {
    expect(roleShortcut('about', 'darwin')).toBeUndefined()
    expect(roleShortcut('bringAllToFront', 'darwin')).toBeUndefined()
  })

  it('sets none on Windows, where Alt+F4 and the webview handle them', () => {
    for (const role of ['quit', 'close', 'copy', 'paste', 'undo']) expect(roleShortcut(role, 'win32')).toBeUndefined()
  })

  it('takes no key that a menu item already uses', () => {
    // quit is the same action: Linux's Ctrl+Q is the Mac's Quit role
    const items = Object.entries(SHORTCUTS)
      .filter(([action]) => action !== 'quit')
      .map(([, accelerator]) => accelerator.replace('CommandOrControl', 'Command'))
    for (const role of ['quit', 'hide', 'hideOthers', 'close', 'minimize', 'toggleFullScreen', 'undo', 'redo', 'cut', 'copy', 'paste', 'pasteAndMatchStyle', 'selectAll'])
      expect(items).not.toContain(roleShortcut(role, 'darwin'))
  })
})
