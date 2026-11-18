import type { Point } from '../edgeBundles'
import { fitCamera, glideCamera, seenBox, worldAt, zoomAt } from './camera'
import type { Camera, Scene, Size, Target, Theme } from './scene'

// The card graph's stage: the canvas, the camera (pan, zoom, gliding) and the pointer, for whichever scene is shown.
// A scene only draws itself and says what lies under a point (scene.ts).

/**
 * The scene is drawn this share of the view larger on each side, so that panning only moves it (see `frame`). Its
 * memory grows with the square: at 0.2, about twice the view's (some 47 MB for a large window on a Retina screen).
 */
const LAYER_MARGIN = 0.2

/** How long gliding to a topic or group takes, in milliseconds. */
const GLIDE_MS = 400

export interface StageHost {
  /** A card was clicked. */
  onOpenCard(id: number): void
  /** What the pointer is over, at this place in the canvas (CSS pixels); null for nothing. */
  onTip(tip: { text: string; x: number; y: number } | null): void
}

export interface Stage {
  /** Shows a scene, fitted to the view; null for none. */
  show(scene: Scene | null): void
  /** Sets the chosen topic off from the others and glides to it; null for none. */
  focus(topic: number | null): void
  /** Draws the scene anew: something it draws by has changed. */
  invalidate(): void
  destroy(): void
}

export function createStage(canvas: HTMLCanvasElement, host: StageHost): Stage {
  const screenContext = canvas.getContext('2d')!
  // the scene is drawn here, a margin larger than the view all round; the view shows a part of it (see `frame`)
  const layer = document.createElement('canvas')
  const context = layer.getContext('2d')!
  let scene: Scene | null = null
  // the view: pan and zoom, in CSS pixels; it fits the scene until the user pans or zooms
  let camera: Camera = { x: 0, y: 0, k: 1 }
  let fitting = true
  let focused: number | null = null
  let size: Size = { width: 0, height: 0 }
  let animation = 0

  const theme = (): Theme => {
    const style = getComputedStyle(canvas)
    return {
      text: style.color,
      font: style.fontFamily,
      halo: getComputedStyle(document.documentElement).getPropertyValue('--bg').trim() || 'white'
    }
  }

  // Drawing thousands of shapes on every move of the pointer made panning lag (in WebKit most). So the scene is
  // drawn at most once a frame, and panning only moves what was drawn, until it leaves the margin; zooming, a
  // chosen topic and the like draw it anew.
  let scheduled = 0
  /** The camera the scene was drawn for (null: to be drawn anew). */
  let drawn: Camera | null = null

  /** Shows the view at the next frame (moving the drawn scene if only panned). */
  function render(): void {
    if (!scheduled) scheduled = requestAnimationFrame(frame)
  }
  /** Draws the scene anew at the next frame: something other than the pan changed. */
  function redraw(): void {
    drawn = null
    render()
  }

  function frame(): void {
    scheduled = 0
    const { width, height } = size
    screenContext.setTransform(1, 0, 0, 1, 0, 0)
    if (!scene || !width || !height) {
      screenContext.clearRect(0, 0, canvas.width, canvas.height)
      return
    }
    if (fitting) camera = fitCamera(scene.bounds, size)
    const ratio = devicePixelRatio
    const marginX = Math.round(width * LAYER_MARGIN)
    const marginY = Math.round(height * LAYER_MARGIN)
    if (!drawn || drawn.k !== camera.k || Math.abs(camera.x - drawn.x) > marginX || Math.abs(camera.y - drawn.y) > marginY) {
      const around: Size = { width: width + 2 * marginX, height: height + 2 * marginY }
      if (layer.width !== Math.round(around.width * ratio) || layer.height !== Math.round(around.height * ratio)) {
        layer.width = Math.round(around.width * ratio)
        layer.height = Math.round(around.height * ratio)
      }
      context.save()
      context.setTransform(ratio, 0, 0, ratio, 0, 0)
      context.clearRect(0, 0, around.width, around.height)
      scene.draw({ ctx: context, size: around, camera, seen: seenBox(camera, around), viewSize: Math.min(width, height), ratio, theme: theme(), focus: focused })
      context.restore()
      drawn = { ...camera }
    }
    screenContext.clearRect(0, 0, canvas.width, canvas.height)
    const sx = Math.round((marginX - (camera.x - drawn.x)) * ratio)
    const sy = Math.round((marginY - (camera.y - drawn.y)) * ratio)
    screenContext.drawImage(layer, sx, sy, canvas.width, canvas.height, 0, 0, canvas.width, canvas.height)
  }

  /** Glides to a circle of the world, so that it fills most of the view. */
  function glide(target: Target): void {
    fitting = false
    cancelAnimationFrame(animation)
    const from = { ...camera }
    const start = performance.now()
    const step = (now: number): void => {
      const t = Math.min(1, (now - start) / GLIDE_MS)
      camera = glideCamera(from, target, size, t)
      render()
      if (t < 1) animation = requestAnimationFrame(step)
    }
    animation = requestAnimationFrame(step)
  }

  const resize = (): void => {
    const { width, height } = canvas.getBoundingClientRect()
    size = { width, height }
    canvas.width = Math.round(width * devicePixelRatio)
    canvas.height = Math.round(height * devicePixelRatio)
    redraw()
  }

  /** Where the pointer is in the canvas, in CSS pixels. */
  const pointOf = (e: MouseEvent): Point => {
    const rect = canvas.getBoundingClientRect()
    return { x: e.clientX - rect.left, y: e.clientY - rect.top }
  }
  const under = (at: Point): ReturnType<Scene['hit']> => (scene ? scene.hit(worldAt(camera, size, at.x, at.y), camera, Math.min(size.width, size.height)) : null)

  let drag: { x: number; y: number; moved: boolean } | null = null
  const onDown = (e: PointerEvent): void => {
    cancelAnimationFrame(animation)
    drag = { x: e.clientX, y: e.clientY, moved: false }
    canvas.setPointerCapture(e.pointerId)
  }
  const onMove = (e: PointerEvent): void => {
    if (drag) {
      const dx = e.clientX - drag.x
      const dy = e.clientY - drag.y
      if (Math.abs(dx) + Math.abs(dy) > 2) {
        drag.moved = true
        fitting = false
      }
      camera = { ...camera, x: camera.x + dx, y: camera.y + dy }
      drag.x = e.clientX
      drag.y = e.clientY
      render()
    }
    const at = pointOf(e)
    const found = under(at)
    host.onTip(found && scene ? { text: scene.describe(found), ...at } : null)
  }
  const onUp = (e: PointerEvent): void => {
    if (drag && !drag.moved && scene) {
      const found = under(pointOf(e))
      if (found?.kind === 'card') host.onOpenCard(found.id)
      else if (found) {
        const target = scene.target(found)
        if (target) glide(target)
      }
    }
    drag = null
  }
  const onWheel = (e: WheelEvent): void => {
    e.preventDefault()
    cancelAnimationFrame(animation)
    const at = pointOf(e)
    fitting = false
    // zoom around the pointer
    camera = zoomAt(camera, { x: at.x - size.width / 2, y: at.y - size.height / 2 }, camera.k * Math.exp(-e.deltaY * 0.002))
    render()
  }
  const onLeave = (): void => host.onTip(null)

  canvas.addEventListener('pointerdown', onDown)
  canvas.addEventListener('pointermove', onMove)
  canvas.addEventListener('pointerup', onUp)
  canvas.addEventListener('pointerleave', onLeave)
  canvas.addEventListener('wheel', onWheel, { passive: false })
  const observer = new ResizeObserver(resize)
  observer.observe(canvas)
  resize()

  return {
    show(next) {
      cancelAnimationFrame(animation)
      scene = next
      fitting = true
      host.onTip(null)
      redraw()
    },
    focus(topic) {
      focused = topic
      const target = topic === null ? null : scene?.target({ kind: 'topic', key: topic })
      if (target) glide(target)
      redraw()
    },
    invalidate: redraw,
    destroy() {
      cancelAnimationFrame(animation)
      cancelAnimationFrame(scheduled)
      // the drawn scene's memory at once, not at the next garbage collection
      layer.width = layer.height = 0
      observer.disconnect()
      canvas.removeEventListener('pointerdown', onDown)
      canvas.removeEventListener('pointermove', onMove)
      canvas.removeEventListener('pointerup', onUp)
      canvas.removeEventListener('pointerleave', onLeave)
      canvas.removeEventListener('wheel', onWheel)
      scene = null
    }
  }
}
