// @vitest-environment happy-dom
// happy-dom does not split shorthands such as `overflow` into `overflow-y`: the boxes use the longhands.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { keyScroll, listenForScrolling, scroller, scrollTarget, wheelDeltas } from './wheelScroll'

/** A box with the given overflow style and scroll sizes (happy-dom lays nothing out). */
function box(
  style: string,
  size: { height?: number; scrollHeight?: number; width?: number; scrollWidth?: number } = {},
  parent: Element = document.body
): HTMLDivElement {
  const el = document.createElement('div')
  el.setAttribute('style', style)
  const { height = 100, scrollHeight = 100, width = 100, scrollWidth = 100 } = size
  Object.defineProperty(el, 'clientHeight', { configurable: true, value: height })
  Object.defineProperty(el, 'scrollHeight', { configurable: true, value: scrollHeight })
  Object.defineProperty(el, 'clientWidth', { configurable: true, value: width })
  Object.defineProperty(el, 'scrollWidth', { configurable: true, value: scrollWidth })
  parent.append(el)
  return el
}

/** The document itself does not scroll here, like the app's window (its main area does). */
function rootWithoutScroll(): void {
  const root = document.scrollingElement ?? document.documentElement
  Object.defineProperty(root, 'clientHeight', { configurable: true, value: 500 })
  Object.defineProperty(root, 'scrollHeight', { configurable: true, value: 500 })
  Object.defineProperty(root, 'clientWidth', { configurable: true, value: 500 })
  Object.defineProperty(root, 'scrollWidth', { configurable: true, value: 500 })
}

/** A wheel event; happy-dom's WheelEvent leaves out the modifier keys, so they are set here. */
function wheelEvent(init: WheelEventInit): WheelEvent {
  const e = new WheelEvent('wheel', { bubbles: true, cancelable: true, ...init })
  for (const key of ['shiftKey', 'ctrlKey'] as const) Object.defineProperty(e, key, { value: !!init[key] })
  return e
}

const wheel = (on: EventTarget, init: WheelEventInit): WheelEvent => {
  const e = wheelEvent(init)
  on.dispatchEvent(e)
  return e
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('scrollTarget', () => {
  it('picks the nearest ancestor that scrolls and has room', () => {
    rootWithoutScroll()
    const outer = box('overflow-y: auto', { scrollHeight: 400 })
    const inner = box('overflow-y: auto', { scrollHeight: 300 }, outer)
    const child = box('', {}, inner)
    expect(scrollTarget(child, 'y', 50)).toBe(inner)
  })

  it('passes the scroll on when the inner scroller is at its end', () => {
    rootWithoutScroll()
    const outer = box('overflow-y: auto', { scrollHeight: 400 })
    const inner = box('overflow-y: auto', { scrollHeight: 300 }, outer)
    inner.scrollTop = 200
    expect(scrollTarget(inner, 'y', 50)).toBe(outer)
    expect(scrollTarget(inner, 'y', -50)).toBe(inner)
  })

  it('passes nothing on from an element with overscroll-behavior contain', () => {
    rootWithoutScroll()
    const outer = box('overflow-y: auto', { scrollHeight: 400 })
    const table = box('overflow-y: auto; overscroll-behavior-y: contain', { scrollHeight: 300 }, outer)
    table.scrollTop = 200
    expect(scrollTarget(table, 'y', 50)).toBeNull()
  })

  it('skips elements that do not scroll on the axis', () => {
    rootWithoutScroll()
    const outer = box('overflow-y: auto', { scrollHeight: 400 })
    const clipped = box('overflow-x: hidden; overflow-y: hidden', { scrollHeight: 300 }, outer)
    expect(scrollTarget(clipped, 'y', 50)).toBe(outer)
    expect(scrollTarget(clipped, 'x', 50)).toBeNull()
  })

  it('ends with nothing when no element and not the document can scroll', () => {
    rootWithoutScroll()
    const plain = box('', { scrollHeight: 300 })
    expect(scrollTarget(plain, 'y', 50)).toBeNull()
  })
})

describe('wheelDeltas', () => {
  it('turns lines and pages into pixels', () => {
    expect(wheelDeltas(new WheelEvent('wheel', { deltaY: 3, deltaMode: 1 }), 800)).toEqual({ x: 0, y: 120 })
    expect(wheelDeltas(new WheelEvent('wheel', { deltaY: 1, deltaMode: 2 }), 800)).toEqual({ x: 0, y: 700 })
    expect(wheelDeltas(new WheelEvent('wheel', { deltaX: 5, deltaY: -7 }), 800)).toEqual({ x: 5, y: -7 })
  })

  it('scrolls sideways with Shift and a vertical wheel', () => {
    expect(wheelDeltas(wheelEvent({ deltaY: 53, shiftKey: true }), 800)).toEqual({ x: 53, y: 0 })
  })
})

describe('listenForScrolling', () => {
  const scroll = vi.fn()
  let stop = (): void => {}

  afterEach(() => {
    stop()
    vi.clearAllMocks()
    vi.useRealTimers()
  })

  /** Starts listening with fake timers: the window scrolls after the event has gone through the page. */
  function listen(): void {
    vi.useFakeTimers()
    rootWithoutScroll()
    stop = listenForScrolling(window, scroll)
  }

  const press = (on: EventTarget, init: KeyboardEventInit): KeyboardEvent => {
    const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
    on.dispatchEvent(e)
    vi.runAllTimers()
    return e
  }
  const roll = (on: EventTarget, init: WheelEventInit): WheelEvent => {
    const e = wheel(on, init)
    vi.runAllTimers()
    return e
  }

  it('scrolls the element under the pointer and cancels WebKit scrolling', () => {
    listen()
    const main = box('overflow-y: auto', { scrollHeight: 400 })
    const row = box('', {}, main)
    expect(roll(row, { deltaY: 53 }).defaultPrevented).toBe(true)
    expect(scroll.mock.calls).toEqual([[main, 'y', 53]])
  })

  it('reads the styles once for the wheel events of one gesture, and again for another element', () => {
    listen()
    const main = box('overflow-y: auto', { scrollHeight: 400 })
    const row = box('', {}, main)
    const other = box('', {}, main)
    const styles = vi.spyOn(window, 'getComputedStyle')
    roll(row, { deltaY: 10 })
    const first = styles.mock.calls.length
    expect(first).toBeGreaterThan(0)
    roll(row, { deltaY: 10 })
    roll(row, { deltaY: -10 })
    expect(styles.mock.calls.length).toBe(first)
    expect(scroll).toHaveBeenCalledTimes(2)
    roll(other, { deltaY: 10 })
    expect(styles.mock.calls.length).toBeGreaterThan(first)
    styles.mockRestore()
  })

  it('cancels the scroll even where nothing can scroll', () => {
    listen()
    expect(roll(box(''), { deltaY: 53 }).defaultPrevented).toBe(true)
    expect(scroll).not.toHaveBeenCalled()
  })

  it('leaves zoom, wheels the page took and a focused number field alone', () => {
    listen()
    const main = box('overflow-y: auto', { scrollHeight: 400 })
    expect(roll(main, { deltaY: 53, ctrlKey: true }).defaultPrevented).toBe(false)

    const own = box('', {}, main)
    own.addEventListener('wheel', (e) => e.preventDefault())
    roll(own, { deltaY: 53 })

    const number = document.createElement('input')
    number.type = 'number'
    main.append(number)
    number.focus()
    expect(roll(number, { deltaY: 53 }).defaultPrevented).toBe(false)
    expect(scroll).not.toHaveBeenCalled()
    number.remove()
  })

  it('scrolls over controls that do not use the wheel', () => {
    listen()
    const main = box('overflow-y: auto', { scrollHeight: 400 })
    const range = document.createElement('input')
    range.type = 'range'
    const select = document.createElement('select')
    const number = document.createElement('input')
    number.type = 'number'
    main.append(range, select, number)
    for (const control of [range, select, number]) expect(roll(control, { deltaY: 53 }).defaultPrevented).toBe(true)
    expect(scroll.mock.calls).toEqual([[main, 'y', 53], [main, 'y', 53], [main, 'y', 53]])
  })

  it('scrolls with arrow and page keys in the focused element, also in a dialog that stops key presses', () => {
    listen()
    const body = box('overflow-y: auto', { height: 200, scrollHeight: 800 })
    body.addEventListener('keydown', (e) => e.stopPropagation())
    const item = box('', {}, body)
    expect(press(item, { key: 'ArrowDown' }).defaultPrevented).toBe(true)
    press(item, { key: 'PageDown' })
    body.scrollTop = 300
    press(item, { key: ' ', shiftKey: true })
    press(item, { key: 'End' })
    expect(scroll.mock.calls).toEqual([[body, 'y', 40], [body, 'y', 175], [body, 'y', -175], [body, 'y', 800]])
  })

  it('scrolls with keys in the element last clicked when nothing has focus', () => {
    listen()
    const main = box('overflow-y: auto', { scrollHeight: 400 })
    const row = box('', {}, main)
    row.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    press(document.body, { key: 'ArrowDown' })
    expect(scroll.mock.calls).toEqual([[main, 'y', 40]])
  })

  it('leaves keys to fields, controls, buttons and the page’s own handling', () => {
    listen()
    const main = box('overflow-y: auto', { scrollHeight: 400 })
    const field = document.createElement('textarea')
    const button = document.createElement('button')
    const slider = box('', {}, main)
    slider.setAttribute('role', 'separator')
    const menuButton = document.createElement('button')
    menuButton.setAttribute('aria-haspopup', 'menu')
    main.append(field, button, menuButton)
    expect(press(field, { key: 'ArrowDown' }).defaultPrevented).toBe(false)
    expect(press(button, { key: ' ' }).defaultPrevented).toBe(false)
    expect(press(slider, { key: 'ArrowLeft' }).defaultPrevented).toBe(false)
    expect(press(menuButton, { key: 'ArrowDown' }).defaultPrevented).toBe(false)
    expect(press(main, { key: 'ArrowDown', ctrlKey: true }).defaultPrevented).toBe(false)

    // like studying, where the space bar shows the answer
    const study = (e: KeyboardEvent): void => e.preventDefault()
    window.addEventListener('keydown', study)
    expect(press(main, { key: ' ' }).defaultPrevented).toBe(true)
    window.removeEventListener('keydown', study)
    expect(scroll).not.toHaveBeenCalled()
  })

  it('stops listening', () => {
    listen()
    stop()
    const main = box('overflow-y: auto', { scrollHeight: 400 })
    expect(roll(main, { deltaY: 53 }).defaultPrevented).toBe(false)
    expect(press(main, { key: 'ArrowDown' }).defaultPrevented).toBe(false)
  })
})

describe('keyScroll', () => {
  it('knows the keys that scroll', () => {
    const key = (init: KeyboardEventInit): ReturnType<typeof keyScroll> => keyScroll(new KeyboardEvent('keydown', init))
    expect(key({ key: 'ArrowUp' })).toEqual({ axis: 'y', sign: -1, by: 'line' })
    expect(key({ key: 'ArrowRight' })).toEqual({ axis: 'x', sign: 1, by: 'line' })
    expect(key({ key: 'Home' })).toEqual({ axis: 'y', sign: -1, by: 'end' })
    expect(key({ key: ' ', shiftKey: true })).toEqual({ axis: 'y', sign: -1, by: 'page' })
    expect(key({ key: 'ArrowDown', shiftKey: true })).toBeNull()
    expect(key({ key: 'ArrowDown', altKey: true })).toBeNull()
    expect(key({ key: 'a' })).toBeNull()
  })
})

describe('scroller', () => {
  /** A window whose animation frames run when `frame` is called, at the given time. */
  function fakeView(): { view: Window; frame: (now: number) => void; timeout: (now: number) => void; at: (now: number) => void } {
    let callbacks: FrameRequestCallback[] = []
    const timers: (() => void)[] = []
    let now = 0
    const view = {
      performance: { now: () => now },
      requestAnimationFrame: (cb: FrameRequestCallback) => callbacks.push(cb),
      setTimeout: (cb: () => void) => timers.push(cb)
    } as unknown as Window
    return {
      view,
      frame: (at) => {
        now = at
        const run = callbacks
        callbacks = []
        for (const cb of run) cb(at)
      },
      /** Runs the oldest timer, at the given time. */
      timeout: (at) => {
        now = at
        timers.shift()?.()
      },
      at: (at) => {
        now = at
      }
    }
  }

  it('scrolls small steps directly and animates a line', () => {
    const { view, frame } = fakeView()
    const el = box('overflow-y: auto', { scrollHeight: 400 })
    const scroll = scroller(view)
    scroll(el, 'y', 20)
    expect(el.scrollTop).toBe(20)
    // an arrow key's step
    scroll(el, 'y', 40)
    expect(el.scrollTop).toBe(20)
    frame(60)
    expect(el.scrollTop).toBeGreaterThan(20)
    expect(el.scrollTop).toBeLessThan(60)
    frame(1000)
    expect(el.scrollTop).toBe(60)
  })

  it('animates wheel steps, adds steps during an animation and stops at the end', () => {
    const { view, frame } = fakeView()
    const el = box('overflow-y: auto', { scrollHeight: 400 })
    const scroll = scroller(view)
    scroll(el, 'y', 120)
    frame(60)
    expect(el.scrollTop).toBeGreaterThan(0)
    expect(el.scrollTop).toBeLessThan(120)
    scroll(el, 'y', 120)
    frame(1000)
    expect(el.scrollTop).toBe(240)
    scroll(el, 'y', 500)
    frame(2000)
    expect(el.scrollTop).toBe(300)
  })

  it('lands the scroll without frames, as when the window draws none', () => {
    const { view, timeout } = fakeView()
    const el = box('overflow-y: auto', { scrollHeight: 400 })
    scroller(view)(el, 'y', 120)
    expect(el.scrollTop).toBe(0)
    timeout(240)
    expect(el.scrollTop).toBe(120)
  })

  it('finishes only the animations that are overdue without frames', () => {
    const { view, timeout, at } = fakeView()
    const a = box('overflow-y: auto', { scrollHeight: 400 })
    const b = box('overflow-y: auto', { scrollHeight: 400 })
    const scroll = scroller(view)
    scroll(a, 'y', 120)
    at(230)
    scroll(b, 'y', 120)
    // the first step's timer, 10 ms after the second step started
    timeout(240)
    expect(a.scrollTop).toBe(120)
    expect(b.scrollTop).toBeGreaterThan(0)
    expect(b.scrollTop).toBeLessThan(120)
    timeout(470)
    expect(b.scrollTop).toBe(120)
  })
})
