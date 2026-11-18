import { describe, expect, it } from 'vitest'
import { acceleratorLabel, allowedWindowAction, isShortcut, roleShortcut, SHORTCUTS, shortcutFor, windowShortcut } from './shortcuts'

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

describe('windowShortcut', () => {
  const linux = (e: ReturnType<typeof press>) => windowShortcut(e, 'linux')
  const windows = (e: ReturnType<typeof press>) => windowShortcut(e, 'win32')

  it('finds the menu item or window action on Linux, which has no menu', () => {
    expect(linux(press('n', { ctrlKey: true }))).toBe('addCards')
    expect(linux(press('N', { ctrlKey: true, shiftKey: true }))).toBe('newDeck')
    expect(linux(press('+', { ctrlKey: true }))).toBe('zoomIn')
    expect(linux(press('n'))).toBe(null)
  })

  it('quits with Ctrl+Q and closes with Ctrl+W, as Linux apps do', () => {
    expect(linux(press('q', { ctrlKey: true }))).toBe('quit')
    expect(linux(press('w', { ctrlKey: true }))).toBe('close')
    expect(linux(press('q'))).toBe(null)
  })

  it('switches to full screen with F11 on Linux and Windows', () => {
    expect(linux(press('F11'))).toBe('fullScreen')
    expect(windows(press('F11'))).toBe('fullScreen')
    expect(windows(press('F11', { ctrlKey: true }))).toBe(null)
  })

  it('leaves the rest to the menu on Windows, and Alt+F4 to the system', () => {
    expect(windows(press('n', { ctrlKey: true }))).toBe(null)
    expect(windows(press('q', { ctrlKey: true }))).toBe(null)
    expect(windows(press('w', { ctrlKey: true }))).toBe(null)
  })

  it('catches nothing on the Mac, where the menu has every shortcut', () => {
    expect(windowShortcut(press('F11'), 'darwin')).toBe(null)
    expect(windowShortcut(press('n', { ctrlKey: true }), 'darwin')).toBe(null)
  })

  it('leaves out the dialog mode, which is macOS only', () => {
    expect(linux(press('D', { ctrlKey: true, shiftKey: true }))).toBe(null)
  })
})

describe('allowedWindowAction', () => {
  it('allows reloading and the developer tools in development only', () => {
    expect(allowedWindowAction('reload', true)).toBe(true)
    expect(allowedWindowAction('devTools', true)).toBe(true)
    expect(allowedWindowAction('reload', false)).toBe(false)
    expect(allowedWindowAction('devTools', false)).toBe(false)
  })

  it('always allows zooming, full screen, closing and quitting', () => {
    for (const action of ['zoomIn', 'zoomOut', 'resetZoom', 'fullScreen', 'close', 'quit']) expect(allowedWindowAction(action, false)).toBe(true)
  })

  it('rejects anything else', () => {
    expect(allowedWindowAction('print', true)).toBe(false)
    expect(allowedWindowAction('hide', true)).toBe(false)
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
    const items = Object.values(SHORTCUTS).map((accelerator) => accelerator.replace('CommandOrControl', 'Command'))
    for (const role of ['quit', 'hide', 'hideOthers', 'close', 'minimize', 'toggleFullScreen', 'undo', 'redo', 'cut', 'copy', 'paste', 'pasteAndMatchStyle', 'selectAll'])
      expect(items).not.toContain(roleShortcut(role, 'darwin'))
  })
})

describe('shortcut labels', () => {
  it('writes keys as the system does', () => {
    expect(acceleratorLabel('CommandOrControl+Shift+N', true)).toBe('⇧⌘N')
    expect(acceleratorLabel('CommandOrControl+Shift+N', false)).toBe('Ctrl+Shift+N')
    expect(acceleratorLabel('CommandOrControl+Option+I', false)).toBe('Ctrl+Alt+I')
    expect(acceleratorLabel('F1', false)).toBe('F1')
  })

  it('opens the help with ⌘? on the Mac and F1 elsewhere', () => {
    expect(acceleratorLabel(shortcutFor('help', true)!, true)).toBe('⌘?')
    expect(shortcutFor('help', false)).toBe('F1')
    expect(windowShortcut(press('F1'), 'linux')).toBe('help')
  })
})
