import { expect, test, vi } from 'vitest'
import { ownTitleBar, titleBarStyle } from '../../shared/windowChrome'
import { maximizedWatcher, windowHandlers, type ControlledWindow } from '../windowControls'

function fakeWindow() {
  let maximized = false
  return {
    minimize: vi.fn(),
    maximize: vi.fn(() => (maximized = true)),
    unmaximize: vi.fn(() => (maximized = false)),
    isMaximized: () => maximized,
    close: vi.fn(),
    set maximized(value: boolean) {
      maximized = value
    }
  }
}

test('only Linux gets the app’s own title bar', () => {
  expect(ownTitleBar('linux')).toBe(true)
  expect(ownTitleBar('darwin')).toBe(false)
  expect(ownTitleBar('win32')).toBe(false)
})

test('the title bar style per system', () => {
  expect(titleBarStyle('linux')).toBe('hiddenInset')
  expect(titleBarStyle('darwin')).toBe('hiddenInset')
  expect(titleBarStyle('win32')).toBe('default')
})

test('the main process tells the window whether the top bar is the title bar', () => {
  expect(windowHandlers(() => null, 'linux')['window:ownTitleBar']()).toBe(true)
  expect(windowHandlers(() => null, 'darwin')['window:ownTitleBar']()).toBe(false)
  expect(windowHandlers(() => null, 'win32')['window:ownTitleBar']()).toBe(false)
})

test('the window buttons minimize, maximize, restore and close the window', () => {
  const win = fakeWindow()
  const h = windowHandlers(() => win, 'linux')
  h['window:minimize']()
  expect(win.minimize).toHaveBeenCalledOnce()

  expect(h['window:toggleMaximize']()).toBe(true)
  expect(win.maximize).toHaveBeenCalledOnce()
  expect(h['window:isMaximized']()).toBe(true)
  expect(h['window:toggleMaximize']()).toBe(false)
  expect(win.unmaximize).toHaveBeenCalledOnce()
  expect(h['window:isMaximized']()).toBe(false)

  h['window:close']()
  expect(win.close).toHaveBeenCalledOnce()
})

test('the window buttons do nothing before the window is open', () => {
  const h = windowHandlers(() => null, 'linux')
  expect(() => h['window:minimize']()).not.toThrow()
  expect(h['window:toggleMaximize']()).toBe(false)
  expect(h['window:isMaximized']()).toBe(false)
  expect(() => h['window:close']()).not.toThrow()
})

test('resizing tells the window when it was maximized or restored, once per change', () => {
  const win = fakeWindow()
  const emit = vi.fn()
  const onResize = maximizedWatcher(() => win as ControlledWindow, emit)
  onResize()
  win.maximized = true
  onResize()
  onResize()
  win.maximized = false
  onResize()
  expect(emit.mock.calls).toEqual([
    ['window:maximized', false],
    ['window:maximized', true],
    ['window:maximized', false]
  ])
})
