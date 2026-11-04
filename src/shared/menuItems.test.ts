import { describe, expect, test } from 'vitest'
import { isWindowAction, shortcutAction, type ShortcutEvent } from './menuItems'

/** A key press, e.g. press('n', 'ctrl', 'shift'). */
const press = (key: string, ...modifiers: ('ctrl' | 'meta' | 'shift' | 'alt')[]): ShortcutEvent => ({
  key,
  ctrlKey: modifiers.includes('ctrl'),
  metaKey: modifiers.includes('meta'),
  shiftKey: modifiers.includes('shift'),
  altKey: modifiers.includes('alt')
})

const linux = { mac: false, dev: false }
const linuxDev = { mac: false, dev: true }

describe('shortcutAction off the Mac', () => {
  test('menu commands', () => {
    expect(shortcutAction(press('n', 'ctrl'), linux)).toBe('addCards')
    expect(shortcutAction(press('N', 'ctrl', 'shift'), linux)).toBe('newDeck')
    expect(shortcutAction(press('n', 'ctrl', 'shift'), linux)).toBe('newDeck')
    expect(shortcutAction(press('I', 'ctrl', 'shift'), linux)).toBe('importApkg')
    expect(shortcutAction(press('e', 'ctrl'), linux)).toBe('exportDeck')
    expect(shortcutAction(press('E', 'ctrl', 'shift'), linux)).toBe('exportAll')
    expect(shortcutAction(press('B', 'ctrl', 'shift'), linux)).toBe('backup')
    expect(shortcutAction(press('p', 'ctrl'), linux)).toBe('print')
    expect(shortcutAction(press(',', 'ctrl'), linux)).toBe('settings')
    expect(shortcutAction(press('\\', 'ctrl'), linux)).toBe('toggleSidebar')
    expect(shortcutAction(press('H', 'ctrl', 'shift'), linux)).toBe('allDecks')
    expect(shortcutAction(press('[', 'ctrl'), linux)).toBe('back')
    expect(shortcutAction(press(']', 'ctrl'), linux)).toBe('forward')
    expect(shortcutAction(press('k', 'ctrl'), linux)).toBe('search')
    expect(shortcutAction(press('S', 'ctrl', 'shift'), linux)).toBe('study')
  })

  test('zoom', () => {
    expect(shortcutAction(press('=', 'ctrl'), linux)).toBe('zoomIn')
    expect(shortcutAction(press('+', 'ctrl'), linux)).toBe('zoomIn')
    expect(shortcutAction(press('+', 'ctrl', 'shift'), linux)).toBe('zoomIn')
    expect(shortcutAction(press('-', 'ctrl'), linux)).toBe('zoomOut')
    expect(shortcutAction(press('0', 'ctrl'), linux)).toBe('resetZoom')
  })

  test('the developing-only items only while developing', () => {
    expect(shortcutAction(press('r', 'ctrl'), linux)).toBeNull()
    expect(shortcutAction(press('r', 'ctrl'), linuxDev)).toBe('reload')
    expect(shortcutAction(press('i', 'ctrl', 'alt'), linux)).toBeNull()
    expect(shortcutAction(press('i', 'ctrl', 'alt'), linuxDev)).toBe('devTools')
  })

  test('no match', () => {
    // the dialog mode is macOS-only
    expect(shortcutAction(press('D', 'ctrl', 'shift'), linuxDev)).toBeNull()
    // CommandOrControl is Ctrl here
    expect(shortcutAction(press('n', 'meta'), linuxDev)).toBeNull()
    expect(shortcutAction(press('n'), linuxDev)).toBeNull()
    expect(shortcutAction(press('N', 'shift'), linuxDev)).toBeNull()
    expect(shortcutAction(press('n', 'ctrl', 'alt'), linuxDev)).toBeNull()
    expect(shortcutAction(press('b', 'ctrl'), linuxDev)).toBeNull()
    expect(shortcutAction(press('Enter', 'ctrl'), linuxDev)).toBeNull()
  })
})

test('shortcutAction on the Mac', () => {
  const mac = { mac: true, dev: false }
  expect(shortcutAction(press('n', 'meta'), mac)).toBe('addCards')
  expect(shortcutAction(press('n', 'ctrl'), mac)).toBeNull()
  expect(shortcutAction(press('d', 'meta', 'shift'), mac)).toBe('talk')
})

test('isWindowAction', () => {
  expect(isWindowAction('zoomIn')).toBe(true)
  expect(isWindowAction('reload')).toBe(true)
  expect(isWindowAction('addCards')).toBe(false)
})
