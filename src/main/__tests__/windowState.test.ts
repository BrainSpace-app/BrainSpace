import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { DEFAULT_SIZE, frameTracker, readWindowState, startFrame, writeWindowState, type WindowState } from '../windowState'

const screen = { x: 0, y: 0, width: 1920, height: 1080 }
const frame = { x: 100, y: 80, width: 900, height: 600 }

function fakeWindow() {
  return {
    frame: { ...frame },
    maximized: false,
    fullScreen: false,
    minimized: false,
    getFrame() {
      return { ...this.frame }
    },
    isMaximized() {
      return this.maximized
    },
    isFullScreen() {
      return this.fullScreen
    },
    isMinimized() {
      return this.minimized
    }
  }
}

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

test('the saved state survives writing and reading', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'brainspace-window-')), 'window.json')
  expect(readWindowState(file)).toBeNull()
  writeWindowState(file, { ...frame, maximized: true })
  expect(readWindowState(file)).toEqual({ ...frame, maximized: true })
})

test('a damaged state file counts as none', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'brainspace-window-')), 'window.json')
  for (const content of ['', 'null', '{"x":1}', '{"x":0,"y":0,"width":"wide","height":600}', '{"x":0,"y":0,"width":10,"height":10}']) {
    writeFileSync(file, content)
    expect(readWindowState(file)).toBeNull()
  }
})

test('without a saved frame the window opens in the default size, centered', () => {
  expect(startFrame(null, [screen])).toEqual(DEFAULT_SIZE)
})

test('a saved frame on a screen is used again', () => {
  expect(startFrame({ ...frame, maximized: false } as WindowState, [screen])).toEqual(frame)
  // on a second screen to the left
  const left = { ...frame, x: -1500 }
  expect(startFrame(left, [screen, { x: -1920, y: 0, width: 1920, height: 1080 }])).toEqual(left)
})

test('a saved frame off every screen falls back to the default', () => {
  // the screen it was on is gone
  expect(startFrame({ ...frame, x: -1500 }, [screen])).toEqual(DEFAULT_SIZE)
  // only a sliver is left on the screen
  expect(startFrame({ ...frame, x: 1900 }, [screen])).toEqual(DEFAULT_SIZE)
  expect(startFrame({ ...frame, y: 1060 }, [screen])).toEqual(DEFAULT_SIZE)
})

test('without known screens the saved frame is trusted', () => {
  expect(startFrame(frame, [])).toEqual(frame)
  expect(startFrame(frame, [{ x: 0, y: 0, width: 0, height: 0 }])).toEqual(frame)
})

test('resizing and moving save the frame once the window rests', () => {
  const win = fakeWindow()
  const save = vi.fn()
  const tracker = frameTracker(() => win, save, null, 500)
  tracker.changed()
  win.frame.x = 300
  tracker.changed()
  expect(save).not.toHaveBeenCalled()
  vi.advanceTimersByTime(500)
  expect(save.mock.calls).toEqual([[{ ...frame, x: 300, maximized: false }]])
})

test('a maximized window keeps the frame it had before', () => {
  const win = fakeWindow()
  const save = vi.fn()
  const tracker = frameTracker(() => win, save, null, 500)
  tracker.changed()
  win.maximized = true
  win.frame = { ...screen }
  tracker.changed()
  vi.advanceTimersByTime(500)
  expect(save).toHaveBeenLastCalledWith({ ...frame, maximized: true })

  win.maximized = false
  win.frame = { ...frame }
  tracker.changed()
  vi.advanceTimersByTime(500)
  expect(save).toHaveBeenLastCalledWith({ ...frame, maximized: false })
})

test('a window that starts maximized keeps the frame saved last time', () => {
  const win = fakeWindow()
  win.maximized = true
  win.frame = { ...screen }
  const save = vi.fn()
  const tracker = frameTracker(() => win, save, { ...frame, maximized: true }, 500)
  tracker.changed()
  vi.advanceTimersByTime(500)
  expect(save).toHaveBeenLastCalledWith({ ...frame, maximized: true })
})

test('full screen and minimized windows change nothing', () => {
  const win = fakeWindow()
  const save = vi.fn()
  const tracker = frameTracker(() => win, save, null, 500)
  win.fullScreen = true
  tracker.changed()
  win.fullScreen = false
  win.minimized = true
  win.frame = { x: -32000, y: -32000, width: 160, height: 28 }
  tracker.changed()
  vi.advanceTimersByTime(500)
  expect(save).not.toHaveBeenCalled()
})

test('flush saves a pending change at once, and only a pending one', () => {
  const win = fakeWindow()
  const save = vi.fn()
  const tracker = frameTracker(() => win, save, null, 500)
  tracker.flush()
  expect(save).not.toHaveBeenCalled()
  tracker.changed()
  tracker.flush()
  expect(save).toHaveBeenCalledOnce()
  vi.advanceTimersByTime(500)
  tracker.flush()
  expect(save).toHaveBeenCalledOnce()
})

test('nothing happens before the window is open', () => {
  const save = vi.fn()
  const tracker = frameTracker(() => null, save, null, 500)
  tracker.changed()
  vi.advanceTimersByTime(500)
  expect(save).not.toHaveBeenCalled()
})
