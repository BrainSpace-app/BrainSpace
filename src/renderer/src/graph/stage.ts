import type { Point } from '../edgeBundles'
import { cameraOn, fitCamera, layerFor, layerPlace, seenBox, tweenCamera, worldAt, zoomAt } from './camera'
import type { Camera, Grab, Hit, Scene, Size, Target, Theme } from './scene'

// The card graph's stage: the canvas, the camera (pan, zoom, gliding) and the pointer, for whichever scene is shown.
// A scene only draws itself and says what lies under a point (scene.ts).
//
// Drawing thousands of shapes on every move of the pointer made panning lag (in WebKit most). So the scene is drawn
// on a layer a margin larger than the view, at most once a frame, and panning only moves that layer until it leaves
// the margin. Zooming draws a small scene anew each frame; a large one is shown scaled meanwhile, and drawn anew
// now and then and once the zooming stops. Nothing runs while nothing changes.
//
// What moves by itself (the brain's impulses) is drawn on a second canvas over the scene, at one pixel per CSS
// pixel, and only where something is: a frame of it costs a few small drawings, not a repaint of the scene. It runs
// 30 times a second at most, half as often and with half the impulses while the window is not in front, and not at
// all while the window is hidden, with the system's "reduce motion", or when the user turned it off.

/** The layer's memory at most, in pixels (four bytes each): on Linux less, where WebKitGTK often draws without a GPU. */
const MAX_LAYER_PIXELS = 16e6
const MAX_LAYER_PIXELS_LINUX = 8e6

/** A scene drawn within this many milliseconds is drawn anew on every frame of a zoom. */
const CHEAP_MS = 8
/** A scene that takes longer is drawn anew this often at most while zooming, and four times its own time apart. */
const REFRESH_MS = 150
/** ... and this long after the zooming stopped. */
const SETTLE_MS = 120
/** ... and at once when it is shown this much smaller or larger than drawn. */
const MOST_SCALED = 2

/** How long gliding to a topic or group takes, in milliseconds; to all of the scene; one step of zooming. */
const GLIDE_MS = 400
const FIT_MS = 300
const ZOOM_MS = 150

/** The impulses that may travel at once: fewer on Linux, and fewer still when drawing them proves slow. */
const IMPULSES = 24
const IMPULSES_LINUX = 8
const IMPULSES_LEAST = 4
/** Drawing the overlay may take this long, in milliseconds, before the impulses are halved. */
const OVERLAY_MS = 2
/** The overlay is drawn this many milliseconds apart at least: in front, and behind another window. */
const MOTION_MS = 33
const MOTION_MS_BEHIND = 66

/** Holding the pointer still on a topic for this long, in milliseconds, picks it up to move it; a drag before that pans. */
const HOLD_MS = 280

/** A step of zooming by key or button, and of panning by key (pixels). */
export const ZOOM_STEP = 1.4
const PAN_STEP = 60

/** Safari's and WKWebView's event for pinching on a trackpad. */
type GestureEvent = MouseEvent & { scale: number }

export interface StageHost {
  /** A card was clicked. */
  onOpenCard(id: number): void
  /** The element that names what the pointer is over: the stage fills, moves and hides it. */
  tip: HTMLElement
  /** A canvas over the scene's, for what moves (see the top of this file); without one nothing moves. */
  overlay?: HTMLCanvasElement
  /** A topic or a group was moved by hand and put down. */
  onMoved?(): void
}

export interface Stage {
  /** Shows a scene, fitted to the view; null for none. */
  show(scene: Scene | null): void
  /** Sets the chosen topic off from the others and glides to it; null for none. */
  focus(topic: number | null): void
  /** Draws the scene anew: something it draws by has changed. */
  invalidate(): void
  /** Glides to where all of the scene shows. */
  fit(): void
  /** Zooms in (above 1) or out by this factor, around the view's middle. */
  zoomBy(factor: number): void
  /** Whether the scene may move by itself: the user's choice. */
  setMotion(on: boolean): void
  destroy(): void
}

export function createStage(canvas: HTMLCanvasElement, host: StageHost): Stage {
  const screenContext = canvas.getContext('2d')!
  // the scene is drawn here, a margin larger than the view all round; the view shows a part of it (see `frame`)
  const layer = document.createElement('canvas')
  const context = layer.getContext('2d')!
  const linux = document.documentElement.dataset.linux !== undefined
  const maxPixels = linux ? MAX_LAYER_PIXELS_LINUX : MAX_LAYER_PIXELS
  const overlayContext = host.overlay?.getContext('2d') ?? null
  let scene: Scene | null = null
  // the view: pan and zoom, in CSS pixels; it fits the scene until the user pans or zooms
  let camera: Camera = { x: 0, y: 0, k: 1 }
  let fitting = true
  let focused: number | null = null
  // the canvas' size and place in the window, in CSS pixels, and its pixels per CSS pixel: as last measured
  let size: Size = { width: 0, height: 0 }
  let origin: Point = { x: 0, y: 0 }
  let screenRatio = 1
  let animation = 0
  // with the system's "reduce motion", the camera jumps instead of gliding
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)')

  // the page's colors and font, read when first drawn and again when the theme changes
  let theme: Theme | null = null
  const themeNow = (): Theme => {
    if (!theme) {
      const style = getComputedStyle(canvas)
      const values = new Map<string, string>()
      theme = {
        text: style.color,
        font: style.fontFamily,
        halo: style.getPropertyValue('--bg').trim() || 'white',
        value(name) {
          let value = values.get(name)
          if (value === undefined) {
            value = style.getPropertyValue(name).trim()
            values.set(name, value)
          }
          return value
        }
      }
    }
    return theme
  }

  let scheduled = 0
  /** What the layer shows: the camera and the size (CSS pixels) it was drawn for, at how many pixels per CSS pixel. */
  let drawn: { camera: Camera; size: Size; ratio: number } | null = null
  /** Set when the scene is to be drawn anew whatever the camera. */
  let stale = true
  /** How long drawing the scene takes, in milliseconds, smoothed. */
  let drawMs = 0
  let drawnAt = 0
  /**
   * The last drawing's own time, until the frame after it: WebKit draws in another process, so a drawing's cost can
   * show only in how late the next frame comes after it was asked for (`askedAt`).
   */
  let probe: number | null = null
  let askedAt = 0
  let settle = 0

  // --- the overlay: what the pointer is over, and what moves ---

  let motion = true
  let impulses = linux ? IMPULSES_LINUX : IMPULSES
  let hovered: Hit | null = null
  /** The boxes drawn in last time, four numbers each: left, top, right, bottom. */
  const dirty: number[] = []
  let overlayAt = 0
  let overlayMs = 0
  /** Whether the scene said that something is moving. */
  let moving = false
  let ticking = 0
  const mayMove = (): boolean => motion && !reduceMotion.matches

  function drawOverlay(now: number): void {
    overlayAt = now
    if (!overlayContext || !host.overlay) return
    // clear where something was drawn; all of it when that is much
    if (dirty.length > 4 * 48) overlayContext.clearRect(0, 0, host.overlay.width, host.overlay.height)
    else for (let i = 0; i < dirty.length; i += 4) overlayContext.clearRect(dirty[i] - 2, dirty[i + 1] - 2, dirty[i + 2] - dirty[i] + 4, dirty[i + 3] - dirty[i + 1] + 4)
    dirty.length = 0
    moving = false
    if (!scene?.overlay || !size.width || !size.height) return
    const started = performance.now()
    overlayContext.save()
    moving = scene.overlay({
      ctx: overlayContext,
      size,
      camera,
      theme: themeNow(),
      focus: focused,
      hover: drag && !grabbed ? null : hovered,
      now,
      impulses: mayMove() ? (document.hasFocus() ? impulses : impulses >> 1) : 0,
      dirty: (left, top, right, bottom) => dirty.push(Math.floor(left), Math.floor(top), Math.ceil(right), Math.ceil(bottom))
    })
    overlayContext.restore()
    // too slow here: fewer impulses from now on
    const took = performance.now() - started
    overlayMs = overlayMs ? 0.8 * overlayMs + 0.2 * took : took
    if (overlayMs > OVERLAY_MS && impulses > IMPULSES_LEAST) {
      impulses = Math.max(IMPULSES_LEAST, impulses >> 1)
      overlayMs = 0
    }
  }
  function tick(now: number): void {
    ticking = 0
    if (document.hidden || !scene?.overlay) return
    if (now - overlayAt >= (document.hasFocus() ? MOTION_MS : MOTION_MS_BEHIND) - 3) drawOverlay(now)
    if (moving && mayMove()) ticking = requestAnimationFrame(tick)
  }
  /** Draws the overlay soon: the pointer is over something else, or something may start to move. */
  function wake(): void {
    overlayAt = 0
    if (!ticking && !document.hidden) ticking = requestAnimationFrame(tick)
  }

  /** Shows the view at the next frame (moving or scaling the drawn scene where that will do). */
  function render(): void {
    if (scheduled) return
    askedAt = performance.now()
    scheduled = requestAnimationFrame(frame)
  }
  /** Draws the scene anew at the next frame: something other than the camera changed. */
  function redraw(): void {
    stale = true
    render()
  }

  function drawLayer(now: number): void {
    const { width, height } = size
    const { margin, ratio } = layerFor(size, screenRatio, maxPixels)
    const around: Size = { width: width + 2 * Math.round(width * margin), height: height + 2 * Math.round(height * margin) }
    if (layer.width !== Math.round(around.width * ratio) || layer.height !== Math.round(around.height * ratio)) {
      layer.width = Math.round(around.width * ratio)
      layer.height = Math.round(around.height * ratio)
    }
    context.save()
    context.setTransform(ratio, 0, 0, ratio, 0, 0)
    context.clearRect(0, 0, around.width, around.height)
    scene!.draw({ ctx: context, size: around, camera, seen: seenBox(camera, around), viewSize: Math.min(width, height), ratio, theme: themeNow(), focus: focused })
    context.restore()
    drawn = { camera: { ...camera }, size: around, ratio }
    stale = false
    drawnAt = now
    probe = performance.now() - now
    clearTimeout(settle)
  }

  function frame(now: number): void {
    scheduled = 0
    const { width, height } = size
    screenContext.setTransform(1, 0, 0, 1, 0, 0)
    if (!scene || !width || !height) {
      screenContext.clearRect(0, 0, canvas.width, canvas.height)
      return
    }
    if (probe !== null) {
      // how long the last drawing took: its own time, or how late this frame comes (a frame is 17 ms at most)
      const took = Math.max(probe, now - askedAt - 17)
      drawMs = drawMs ? 0.6 * drawMs + 0.4 * took : took
      probe = null
    }
    if (fitting) camera = fitCamera(scene.bounds, size)
    let place = drawn && !stale ? layerPlace(drawn.camera, camera, size, drawn.size) : null
    let anew = !place || !place.covers
    if (place && !anew && place.scale !== 1) {
      // zoomed since it was drawn
      if (drawMs <= CHEAP_MS || place.scale > MOST_SCALED || place.scale < 1 / MOST_SCALED || now - drawnAt >= Math.max(REFRESH_MS, 4 * drawMs)) anew = true
      else {
        clearTimeout(settle)
        settle = window.setTimeout(redraw, SETTLE_MS)
      }
    }
    if (anew) {
      drawLayer(now)
      place = layerPlace(drawn!.camera, camera, size, drawn!.size)
    }
    screenContext.clearRect(0, 0, canvas.width, canvas.height)
    if (place!.scale === 1 && drawn!.ratio === screenRatio) {
      // pixel for pixel
      screenContext.drawImage(layer, Math.round(place!.x * screenRatio), Math.round(place!.y * screenRatio))
    } else {
      screenContext.imageSmoothingQuality = 'low'
      screenContext.drawImage(
        layer,
        place!.x * screenRatio,
        place!.y * screenRatio,
        drawn!.size.width * place!.scale * screenRatio,
        drawn!.size.height * place!.scale * screenRatio
      )
    }
    // what lies over the scene moves with it, in the same frame
    if (scene.overlay) {
      drawOverlay(now)
      if (moving && mayMove() && !ticking) ticking = requestAnimationFrame(tick)
    }
  }

  /** Moves the camera to another over `ms` milliseconds; `then` runs once it is there. */
  function tween(to: Camera, ms: number, then?: () => void): void {
    fitting = false
    cancelAnimationFrame(animation)
    const from = { ...camera }
    const start = performance.now()
    const step = (now: number): void => {
      const t = reduceMotion.matches ? 1 : Math.min(1, (now - start) / ms)
      camera = tweenCamera(from, to, t)
      render()
      if (t < 1) animation = requestAnimationFrame(step)
      else then?.()
    }
    if (reduceMotion.matches) step(start)
    else animation = requestAnimationFrame(step)
  }

  /** Glides to a circle of the world, so that it fills most of the view. */
  const glide = (target: Target): void => tween(cameraOn(target, size), GLIDE_MS)

  /** Glides to where all of the scene shows, and keeps fitting it from then on. */
  function fit(): void {
    if (!scene || !size.width || !size.height) return
    tween(fitCamera(scene.bounds, size), FIT_MS, () => {
      fitting = true
    })
  }

  const zoomBy = (factor: number): void => tween(zoomAt(camera, { x: 0, y: 0 }, camera.k * factor), ZOOM_MS)

  /** Zooms to `k` so that a point of the canvas (CSS pixels) stays where it is. */
  function zoomTo(at: Point, k: number): void {
    cancelAnimationFrame(animation)
    fitting = false
    camera = zoomAt(camera, { x: at.x - size.width / 2, y: at.y - size.height / 2 }, k)
    render()
  }

  const measure = (): void => {
    const rect = canvas.getBoundingClientRect()
    size = { width: rect.width, height: rect.height }
    origin = { x: rect.left, y: rect.top }
  }
  const resize = (): void => {
    measure()
    screenRatio = devicePixelRatio
    canvas.width = Math.round(size.width * screenRatio)
    canvas.height = Math.round(size.height * screenRatio)
    if (host.overlay) {
      host.overlay.width = Math.round(size.width)
      host.overlay.height = Math.round(size.height)
      dirty.length = 0
    }
    redraw()
  }
  // another screen, or the page zoomed: other pixels per CSS pixel, which no resize tells
  let ratioQuery: MediaQueryList | null = null
  const onRatio = (): void => {
    ratioQuery?.removeEventListener('change', onRatio)
    ratioQuery = window.matchMedia(`(resolution: ${devicePixelRatio}dppx)`)
    ratioQuery.addEventListener('change', onRatio)
    if (devicePixelRatio !== screenRatio) resize()
  }

  /** Where the pointer is in the canvas, in CSS pixels. */
  const pointOf = (e: MouseEvent): Point => ({ x: e.clientX - origin.x, y: e.clientY - origin.y })
  const under = (at: Point): Hit | null => (scene ? scene.hit(worldAt(camera, size, at.x, at.y), camera, Math.min(size.width, size.height)) : null)

  // what the pointer is over is looked up once a frame, however often the pointer moves, and not while dragging
  let pointer: Point | null = null
  let looking = 0
  function tip(found: Hit | null, at: Point | null): void {
    const same = found === hovered || (found !== null && hovered !== null && JSON.stringify(found) === JSON.stringify(hovered))
    hovered = found
    if (!same) wake()
    canvas.style.cursor = found ? 'pointer' : ''
    host.tip.hidden = !found || !at
    if (!found || !at || !scene) return
    const text = scene.describe(found)
    if (host.tip.textContent !== text) host.tip.textContent = text
    host.tip.style.transform = `translate(${Math.round(at.x + 12)}px, ${Math.round(at.y + 12)}px)`
  }
  function look(): void {
    looking = 0
    if (!pointer || drag) return
    tip(under(pointer), pointer)
  }

  let drag: { x: number; y: number; moved: boolean } | null = null
  // what was picked up to be moved by hand: by holding the pointer still on it, or at once with alt held
  let grabbed: Grab | null = null
  let holding = 0
  /** Picks up what lies at a point of the canvas, if the scene lets it be moved. */
  function pickUp(at: Point): void {
    holding = 0
    if (!drag || drag.moved || !scene?.grab) return
    const found = under(at)
    grabbed = found && scene.grab(found, worldAt(camera, size, at.x, at.y))
    if (!grabbed) return
    fitting = false
    host.tip.hidden = true
    hovered = found
    canvas.style.cursor = 'grabbing'
    wake()
  }
  /** Puts down what was picked up. */
  function putDown(): void {
    if (!grabbed) return
    grabbed.drop()
    grabbed = null
    canvas.style.cursor = ''
    redraw()
    wake()
    host.onMoved?.()
  }
  const onDown = (e: PointerEvent): void => {
    cancelAnimationFrame(animation)
    measure()
    drag = { x: e.clientX, y: e.clientY, moved: false }
    canvas.setPointerCapture(e.pointerId)
    // for the keys (WebKit does not focus a canvas on a click)
    canvas.focus({ preventScroll: true })
    const at = pointOf(e)
    clearTimeout(holding)
    if (e.altKey) pickUp(at)
    else holding = window.setTimeout(() => pickUp(at), HOLD_MS)
  }
  const onMove = (e: PointerEvent): void => {
    if (grabbed) {
      const at = pointOf(e)
      grabbed.move(worldAt(camera, size, at.x, at.y))
      redraw()
      return
    }
    if (drag) {
      const dx = e.clientX - drag.x
      const dy = e.clientY - drag.y
      if (!drag.moved && Math.abs(dx) + Math.abs(dy) > 2) {
        drag.moved = true
        fitting = false
        clearTimeout(holding)
        tip(null, null)
      }
      if (!drag.moved) return
      camera = { ...camera, x: camera.x + dx, y: camera.y + dy }
      drag.x = e.clientX
      drag.y = e.clientY
      render()
      return
    }
    pointer = pointOf(e)
    if (!looking) looking = requestAnimationFrame(look)
  }
  const onUp = (e: PointerEvent): void => {
    clearTimeout(holding)
    const clicked = drag && !drag.moved && !grabbed
    drag = null
    if (grabbed) {
      putDown()
      // what is under the pointer now
      pointer = pointOf(e)
      if (!looking) looking = requestAnimationFrame(look)
    }
    if (!clicked || !scene) return
    const found = under(pointOf(e))
    if (found) {
      scene.on?.({ type: 'click', hit: found, now: performance.now() })
      wake()
    }
    if (found?.kind === 'card') host.onOpenCard(found.id)
    else if (found) {
      const target = scene.target(found)
      if (target) glide(target)
    }
  }
  const onCancel = (): void => {
    clearTimeout(holding)
    drag = null
    putDown()
  }
  const onEnter = (): void => measure()
  const onLeave = (): void => {
    pointer = null
    tip(null, null)
  }
  // The wheel zooms around the pointer; pinching on a trackpad too, which Chromium tells as the wheel with ctrl held
  // (in finer steps) and WebKit as gestures of its own. Each is marked as handled, whatever a handler before did.
  const onWheel = (e: WheelEvent): void => {
    e.preventDefault()
    zoomTo(pointOf(e), camera.k * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.002)))
  }
  let pinch: { k: number; at: Point } | null = null
  const onGestureStart = (e: Event): void => {
    e.preventDefault()
    measure()
    const at = pointOf(e as GestureEvent)
    pinch = { k: camera.k, at: Number.isFinite(at.x) && Number.isFinite(at.y) ? at : { x: size.width / 2, y: size.height / 2 } }
  }
  const onGestureChange = (e: Event): void => {
    e.preventDefault()
    if (pinch) zoomTo(pinch.at, pinch.k * (e as GestureEvent).scale)
  }
  const onGestureEnd = (e: Event): void => {
    e.preventDefault()
    pinch = null
  }
  // + and - zoom, 0 shows all, the arrows pan
  const onKey = (e: KeyboardEvent): void => {
    if (e.metaKey || e.ctrlKey || e.altKey) return
    const pan: Record<string, [number, number]> = { ArrowLeft: [PAN_STEP, 0], ArrowRight: [-PAN_STEP, 0], ArrowUp: [0, PAN_STEP], ArrowDown: [0, -PAN_STEP] }
    if (e.key === '+' || e.key === '=') zoomBy(ZOOM_STEP)
    else if (e.key === '-' || e.key === '_') zoomBy(1 / ZOOM_STEP)
    else if (e.key === '0') fit()
    else if (pan[e.key]) {
      cancelAnimationFrame(animation)
      fitting = false
      camera = { ...camera, x: camera.x + pan[e.key][0], y: camera.y + pan[e.key][1] }
      render()
    } else return
    e.preventDefault()
  }

  const onTheme = (): void => {
    theme = null
    redraw()
  }
  // back in view, in front again, or motion allowed again: what moves starts again
  const onSeen = (): void => wake()
  // the theme is set on the page's root (appearance.ts), or follows the system
  const themeWatch = new MutationObserver(onTheme)
  themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-tinted', 'data-custom-accent', 'style'] })
  const scheme = window.matchMedia('(prefers-color-scheme: dark)')
  scheme.addEventListener('change', onTheme)
  document.addEventListener('visibilitychange', onSeen)
  window.addEventListener('focus', onSeen)
  reduceMotion.addEventListener('change', onSeen)

  const listeners: [string, EventListener, AddEventListenerOptions?][] = [
    ['pointerdown', onDown as EventListener],
    ['pointermove', onMove as EventListener],
    ['pointerup', onUp as EventListener],
    ['pointercancel', onCancel],
    ['pointerenter', onEnter],
    ['pointerleave', onLeave],
    ['wheel', onWheel as EventListener, { passive: false }],
    ['gesturestart', onGestureStart],
    ['gesturechange', onGestureChange],
    ['gestureend', onGestureEnd],
    ['keydown', onKey as EventListener]
  ]
  for (const [type, listener, options] of listeners) canvas.addEventListener(type, listener, options)
  const observer = new ResizeObserver(resize)
  observer.observe(canvas)
  resize()
  onRatio()

  return {
    show(next) {
      cancelAnimationFrame(animation)
      clearTimeout(holding)
      grabbed = null
      scene = next
      fitting = true
      tip(null, null)
      redraw()
      wake()
    },
    focus(topic) {
      focused = topic
      const target = topic === null ? null : scene?.target({ kind: 'topic', key: topic })
      if (target) glide(target)
      scene?.on?.({ type: 'focus', topic, now: performance.now() })
      redraw()
      wake()
    },
    invalidate: redraw,
    fit,
    zoomBy,
    setMotion(on) {
      motion = on
      wake()
    },
    destroy() {
      cancelAnimationFrame(animation)
      cancelAnimationFrame(scheduled)
      cancelAnimationFrame(looking)
      cancelAnimationFrame(ticking)
      clearTimeout(settle)
      clearTimeout(holding)
      // the drawn scene's memory at once, not at the next garbage collection
      layer.width = layer.height = 0
      observer.disconnect()
      themeWatch.disconnect()
      scheme.removeEventListener('change', onTheme)
      document.removeEventListener('visibilitychange', onSeen)
      window.removeEventListener('focus', onSeen)
      reduceMotion.removeEventListener('change', onSeen)
      ratioQuery?.removeEventListener('change', onRatio)
      for (const [type, listener] of listeners) canvas.removeEventListener(type, listener)
      scene = null
    }
  }
}
