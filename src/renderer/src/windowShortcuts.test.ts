// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { listenForShortcuts, listenForUndo } from './windowShortcuts'

describe('listenForShortcuts', () => {
  const onWindowAction = vi.fn()
  const onMenu = vi.fn()
  let stop = (): void => {}

  afterEach(() => {
    stop()
    document.body.innerHTML = ''
    vi.clearAllMocks()
  })

  /** A dialog like Modal.tsx: its backdrop stops every key press, with a field in it. */
  function dialogField(): HTMLInputElement {
    const backdrop = document.createElement('div')
    backdrop.addEventListener('keydown', (e) => e.stopPropagation())
    const input = document.createElement('input')
    backdrop.append(input)
    document.body.append(backdrop)
    return input
  }

  const press = (on: EventTarget, init: KeyboardEventInit): KeyboardEvent => {
    const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
    on.dispatchEvent(e)
    return e
  }

  it('runs shortcuts pressed in a dialog, which stops key presses from going further', () => {
    stop = listenForShortcuts(window, 'linux', onWindowAction, onMenu)
    const field = dialogField()
    expect(press(field, { key: '=', ctrlKey: true }).defaultPrevented).toBe(true)
    press(field, { key: '-', ctrlKey: true })
    press(field, { key: 'n', ctrlKey: true })
    expect(onWindowAction.mock.calls).toEqual([['zoomIn'], ['zoomOut']])
    expect(onMenu.mock.calls).toEqual([['addCards']])
  })

  it('catches only the system\'s own shortcuts on Windows, whose menu has the rest', () => {
    stop = listenForShortcuts(window, 'win32', onWindowAction, onMenu)
    const field = dialogField()
    expect(press(field, { key: 'F11' }).defaultPrevented).toBe(true)
    expect(press(field, { key: 'n', ctrlKey: true }).defaultPrevented).toBe(false)
    expect(press(field, { key: 'q', ctrlKey: true }).defaultPrevented).toBe(false)
    expect(onWindowAction.mock.calls).toEqual([['fullScreen']])
    expect(onMenu).not.toHaveBeenCalled()
  })

  it('leaves other keys to the page, and stops listening', () => {
    stop = listenForShortcuts(window, 'linux', onWindowAction, onMenu)
    const field = dialogField()
    expect(press(field, { key: 'a', ctrlKey: true }).defaultPrevented).toBe(false)
    stop()
    press(field, { key: '=', ctrlKey: true })
    expect(onWindowAction).not.toHaveBeenCalled()
    expect(onMenu).not.toHaveBeenCalled()
  })
})

describe('listenForUndo', () => {
  let stop = (): void => {}
  afterEach(() => {
    stop()
    document.body.innerHTML = ''
  })
  const press = (on: EventTarget, init: KeyboardEventInit): KeyboardEvent => {
    const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
    on.dispatchEvent(e)
    return e
  }

  it('undoes on the shortcut set, outside fields and editors, and keeps the key only when it did', () => {
    let shortcut = 'CommandOrControl+Z'
    let something = true
    const onUndo = vi.fn(() => something)
    stop = listenForUndo(window, () => shortcut, true, onUndo)
    expect(press(document.body, { key: 'z', metaKey: true }).defaultPrevented).toBe(true)
    expect(onUndo).toHaveBeenCalledTimes(1)

    const input = document.createElement('input')
    const editor = document.createElement('div')
    editor.setAttribute('contenteditable', 'true')
    const line = document.createElement('p')
    editor.append(line)
    document.body.append(input, editor)
    press(input, { key: 'z', metaKey: true })
    press(line, { key: 'z', metaKey: true })
    expect(onUndo).toHaveBeenCalledTimes(1)

    something = false
    expect(press(document.body, { key: 'z', metaKey: true }).defaultPrevented).toBe(false)
    shortcut = 'CommandOrControl+Shift+U'
    press(document.body, { key: 'z', metaKey: true })
    press(document.body, { key: 'U', metaKey: true, shiftKey: true })
    expect(onUndo).toHaveBeenCalledTimes(3)
  })
})
