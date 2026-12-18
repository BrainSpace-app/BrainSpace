// Scrolling done by the window itself, for Linux only (App.tsx installs it when hasOwnTitleBar, which the main process
// sets on Linux). WebKitGTK 2.54 under X11, which Electrobun always uses, can stop drawing the page for good once its
// threaded scrolling scrolls: the page keeps running but shows nothing new until the window is resized (issue #51).
// Wheel, touchpad and keyboard scrolls start it, so the window scrolls for them itself and WebKit's threaded scrolling
// stays idle.

import { prefersReducedMotion } from './motion'

export type Axis = 'x' | 'y'
export type Scroll = (el: Element, axis: Axis, delta: number) => void

/** How many pixels one line scrolls: a line-based wheel step (deltaMode 1) or an arrow key. */
const LINE = 40
/** A page key scrolls this share of the scrolled element's height, as browsers do. */
const PAGE = 0.875
/** Steps of at least a line (a mouse wheel's, a key's) are animated; smaller ones (a touchpad's) are not. */
const ANIMATE_FROM = LINE
const DURATION = 120
/** A wheel event within this many ms of the last one, over the same element, is part of the same gesture. */
const BURST = 250

const scrolls = (overflow: string): boolean => overflow === 'auto' || overflow === 'scroll' || overflow === 'overlay'

/** The room left to scroll on the axis in the direction of the delta. */
function room(el: Element, axis: Axis, delta: number): number {
  if (axis === 'y') return delta > 0 ? el.scrollHeight - el.clientHeight - el.scrollTop : el.scrollTop
  return delta > 0 ? el.scrollWidth - el.clientWidth - el.scrollLeft : el.scrollLeft
}

/** The elements a scroll from an element can move on one axis, nearest first, and whether the document is the last one. */
export interface ScrollChain {
  /** The ancestors that scroll on the axis; `passes` is false when their `overscroll-behavior` keeps a scroll from going further. */
  links: { el: Element; passes: boolean }[]
  /** The document, or null when it does not scroll on the axis. */
  root: Element | null
}

/** Reads the styles of the ancestors of `start`, which forces style recalculation: `listenForScrolling` keeps a chain for a burst of wheel events. */
export function scrollChain(start: Element, axis: Axis): ScrollChain {
  const doc = start.ownerDocument
  const view = doc.defaultView
  if (!view) return { links: [], root: null }
  const root = doc.scrollingElement ?? doc.documentElement
  const links: ScrollChain['links'] = []
  for (let el: Element | null = start; el && el !== root && el !== doc.body; el = el.parentElement) {
    const style = view.getComputedStyle(el)
    if (!scrolls(axis === 'y' ? style.overflowY : style.overflowX)) continue
    const behavior = axis === 'y' ? style.overscrollBehaviorY : style.overscrollBehaviorX
    links.push({ el, passes: !behavior || behavior === 'auto' })
  }
  const hidden = (el: Element): boolean => {
    const style = view.getComputedStyle(el)
    return (axis === 'y' ? style.overflowY : style.overflowX) === 'hidden'
  }
  return { links, root: hidden(doc.documentElement) || (doc.body && hidden(doc.body)) ? null : root }
}

/**
 * The element a scroll moves, as the browser chains scrolls: the nearest of the chain that has room in the delta's
 * direction, else the next one out, ending with the document. Null when nothing scrolls.
 */
export function chainTarget(chain: ScrollChain, axis: Axis, delta: number): Element | null {
  for (const { el, passes } of chain.links) {
    if (room(el, axis, delta) > 0.5) return el
    if (!passes) return null
  }
  return chain.root && room(chain.root, axis, delta) > 0.5 ? chain.root : null
}

/** The element a scroll from `start` moves; see `chainTarget`. */
export function scrollTarget(start: Element, axis: Axis, delta: number): Element | null {
  return chainTarget(scrollChain(start, axis), axis, delta)
}

/** The wheel's deltas in pixels, with Shift turning a vertical wheel horizontal. */
export function wheelDeltas(e: WheelEvent, pageHeight: number): { x: number; y: number } {
  const unit = e.deltaMode === 1 ? LINE : e.deltaMode === 2 ? pageHeight * PAGE : 1
  const x = e.deltaX * unit
  const y = e.deltaY * unit
  return e.shiftKey && !x ? { x: y, y: 0 } : { x, y }
}

/** How far a key scrolls: by a line, a page, or to the end; null for keys that do not scroll. */
export type KeyScroll = { axis: Axis; sign: 1 | -1; by: 'line' | 'page' | 'end' }

export function keyScroll(e: KeyboardEvent): KeyScroll | null {
  if (e.ctrlKey || e.metaKey || e.altKey) return null
  if (e.shiftKey && e.key !== ' ') return null
  switch (e.key) {
    case 'ArrowDown': return { axis: 'y', sign: 1, by: 'line' }
    case 'ArrowUp': return { axis: 'y', sign: -1, by: 'line' }
    case 'ArrowRight': return { axis: 'x', sign: 1, by: 'line' }
    case 'ArrowLeft': return { axis: 'x', sign: -1, by: 'line' }
    case 'PageDown': return { axis: 'y', sign: 1, by: 'page' }
    case 'PageUp': return { axis: 'y', sign: -1, by: 'page' }
    case ' ': return { axis: 'y', sign: e.shiftKey ? -1 : 1, by: 'page' }
    case 'End': return { axis: 'y', sign: 1, by: 'end' }
    case 'Home': return { axis: 'y', sign: -1, by: 'end' }
    default: return null
  }
}

/** The pixels a key scrolls the element by. */
export function keyDelta(key: KeyScroll, el: Element): number {
  const size = key.axis === 'y' ? el.clientHeight : el.clientWidth
  const full = key.axis === 'y' ? el.scrollHeight : el.scrollWidth
  const step = key.by === 'line' ? LINE : key.by === 'page' ? Math.max(LINE, size * PAGE) : full
  return key.sign * step
}

/** Where typing or a control's own keys go: the window leaves these keys to WebKit and the control. */
const OWN_KEYS =
  'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="combobox"], ' +
  '[role="listbox"], [role="menu"], [role="menubar"], [role="menuitem"], [role="slider"], [role="spinbutton"], ' +
  '[role="separator"], [role="tablist"], [role="tab"], [role="tree"], [role="treegrid"], [role="grid"], [role="radiogroup"], ' +
  // a menu button opens its menu with the arrow keys (Radix skips that when the key was already cancelled)
  '[aria-haspopup]:not([aria-haspopup="false"])'
/** What the space bar presses (it clicks, checks or opens them), so it does not scroll there. */
const SPACE_PRESSES = 'button, a[href], summary, label, [role="button"], [role="checkbox"], [role="switch"], [role="link"], [role="option"]'

/** Keys the window leaves to the page: typing, controls with their own keys, and the space bar on buttons. */
export function keyLeftAlone(e: KeyboardEvent): boolean {
  const target = e.target
  if (!(target instanceof Element)) return false
  if (target instanceof HTMLElement && target.isContentEditable) return true
  if (target.closest(OWN_KEYS)) return true
  return e.key === ' ' && !!target.closest(SPACE_PRESSES)
}

/**
 * Wheels the window leaves to the page: zoom, and a focused number field, which steps its value with the wheel.
 * Every other control (a slider, a select, a number field without focus) does not use the wheel, so WebKit would
 * scroll the page behind it: the window scrolls there too.
 */
function wheelLeftAlone(e: WheelEvent): boolean {
  if (e.ctrlKey) return true
  const target = e.target
  return target instanceof HTMLInputElement && target.type === 'number' && target.ownerDocument.activeElement === target
}

type Animation = { from: number; goal: number; start: number }

/**
 * Scrolls elements, large steps with a short eased animation; steps during one add up. When the window draws no
 * frames to animate with, the scroll still lands where it should.
 */
export function scroller(view: Window): Scroll {
  const running = new Map<Element, Partial<Record<Axis, Animation>>>()
  const prop = (axis: Axis): 'scrollTop' | 'scrollLeft' => (axis === 'y' ? 'scrollTop' : 'scrollLeft')

  const advance = (now: number): void => {
    for (const [el, axes] of running) {
      for (const axis of ['x', 'y'] as const) {
        const a = axes[axis]
        if (!a) continue
        const t = Math.min(1, (now - a.start) / DURATION)
        el[prop(axis)] = a.from + (a.goal - a.from) * (1 - Math.pow(1 - t, 3))
        if (t >= 1) delete axes[axis]
      }
      if (!axes.x && !axes.y) running.delete(el)
    }
  }
  const step = (now: number): void => {
    advance(now)
    if (running.size) view.requestAnimationFrame(step)
  }

  return (el, axis, delta) => {
    const max = axis === 'y' ? el.scrollHeight - el.clientHeight : el.scrollWidth - el.clientWidth
    const axes = running.get(el) ?? {}
    const from = el[prop(axis)]
    const goal = Math.max(0, Math.min(max, (axes[axis]?.goal ?? from) + delta))
    if (Math.abs(delta) < ANIMATE_FROM || prefersReducedMotion(view)) {
      delete axes[axis]
      el[prop(axis)] = goal
      return
    }
    const start = view.performance.now()
    axes[axis] = { from, goal, start }
    // without frames the animation would never move: move all animations to where they should be by now, a little
    // after this one should have ended, which finishes this one and leaves later ones running
    view.setTimeout(() => advance(view.performance.now()), DURATION * 2)
    if (!running.has(el)) {
      running.set(el, axes)
      view.requestAnimationFrame(step)
    }
  }
}

/**
 * Runs `scroll` after the event has gone through the page, unless a listener took it (`preventDefault`): the window
 * cancels WebKit's own scroll right away, in the capture phase, as dialogs stop key presses from going further
 * (Modal.tsx), but the page's own handling (studying with the space bar, stepping through cards with arrows) wins.
 */
function afterPage(target: Window, e: Event, scroll: () => void): void {
  const cancel = e.preventDefault.bind(e)
  let taken = false
  Object.defineProperty(e, 'preventDefault', { configurable: true, value: () => ((taken = true), cancel()) })
  cancel()
  target.setTimeout(() => {
    if (!taken) scroll()
  }, 0)
}

/**
 * Scrolls in the window instead of WebKit on Linux (see above): the wheel and touchpad over the element under the
 * pointer, the keys in the focused element or the one last clicked. Returns the function that stops listening.
 */
export function listenForScrolling(target: Window, scroll: Scroll = scroller(target)): () => void {
  const doc = target.document
  let lastClicked: Element | null = null
  // the wheel events of one gesture come from the same element: its chain is read once for the burst
  let burst: { from: Element; at: number; chains: Partial<Record<Axis, ScrollChain>> } | null = null

  const chainFor = (from: Element, axis: Axis): ScrollChain => {
    const now = target.performance.now()
    if (!burst || burst.from !== from || !from.isConnected || now - burst.at > BURST) burst = { from, at: now, chains: {} }
    burst.at = now
    return (burst.chains[axis] ??= scrollChain(from, axis))
  }

  const onPointerDown = (e: PointerEvent): void => {
    if (e.target instanceof Element) lastClicked = e.target
  }

  const onWheel = (e: WheelEvent): void => {
    if (e.defaultPrevented || wheelLeftAlone(e) || !(e.target instanceof Element)) return
    const from = e.target
    const deltas = wheelDeltas(e, target.innerHeight)
    if (!deltas.x && !deltas.y) return
    afterPage(target, e, () => {
      for (const axis of ['y', 'x'] as const) {
        const delta = deltas[axis]
        const el = delta ? chainTarget(chainFor(from, axis), axis, delta) : null
        if (el) scroll(el, axis, delta)
      }
    })
  }

  const onKey = (e: KeyboardEvent): void => {
    if (e.defaultPrevented || e.isComposing) return
    const key = keyScroll(e)
    if (!key || keyLeftAlone(e)) return
    const focused = e.target instanceof Element && e.target !== doc.body && e.target !== doc.documentElement ? e.target : null
    const from = focused ?? (lastClicked?.isConnected ? lastClicked : doc.body)
    afterPage(target, e, () => {
      const el = scrollTarget(from, key.axis, key.sign)
      if (el) scroll(el, key.axis, keyDelta(key, el))
    })
  }

  target.addEventListener('pointerdown', onPointerDown, true)
  target.addEventListener('wheel', onWheel, { capture: true, passive: false })
  target.addEventListener('keydown', onKey, true)
  return () => {
    target.removeEventListener('pointerdown', onPointerDown, true)
    target.removeEventListener('wheel', onWheel, true)
    target.removeEventListener('keydown', onKey, true)
  }
}
