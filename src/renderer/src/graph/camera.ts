import type { Point } from '../edgeBundles'
import type { Box } from '../graphLayout'
import type { Camera, Size, Target } from './scene'

// Pure, so the tests use it in Node; the stage (stage.ts) holds the camera itself.

export const MIN_ZOOM = 0.02
export const MAX_ZOOM = 8

/** `margin` (pixels) leaves room at the edges for the names that reach out. */
export function fitCamera(bounds: Box, view: Size, margin = 48, most = 4): Camera {
  const k = Math.max(
    MIN_ZOOM,
    Math.min(most, (view.width - 2 * margin) / Math.max(1, bounds.right - bounds.left), (view.height - 2 * margin) / Math.max(1, bounds.bottom - bounds.top))
  )
  return { x: -((bounds.left + bounds.right) / 2) * k, y: -((bounds.top + bounds.bottom) / 2) * k, k }
}

/** `px`, `py`: CSS pixels from the view's top left. */
export const worldAt = (camera: Camera, view: Size, px: number, py: number): Point => ({
  x: (px - view.width / 2 - camera.x) / camera.k,
  y: (py - view.height / 2 - camera.y) / camera.k
})

/** In CSS pixels from the view's top left. */
export const screenAt = (camera: Camera, view: Size, p: Point): Point => ({
  x: p.x * camera.k + view.width / 2 + camera.x,
  y: p.y * camera.k + view.height / 2 + camera.y
})

export const seenBox = (camera: Camera, size: Size): Box => ({
  left: (-size.width / 2 - camera.x) / camera.k,
  right: (size.width / 2 - camera.x) / camera.k,
  top: (-size.height / 2 - camera.y) / camera.k,
  bottom: (size.height / 2 - camera.y) / camera.k
})

/** Keeps the point `at` of the view (pixels from its middle) where it is. */
export function zoomAt(camera: Camera, at: Point, k: number): Camera {
  const to = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, k))
  return { x: at.x - ((at.x - camera.x) * to) / camera.k, y: at.y - ((at.y - camera.y) * to) / camera.k, k: to }
}

export const glideZoom = (target: Target, view: Size): number => Math.min((0.8 * Math.min(view.width, view.height)) / (2 * target.r), target.most)

export function cameraOn(target: Target, view: Size): Camera {
  const k = glideZoom(target, view)
  return { x: -target.x * k, y: -target.y * k, k }
}

/** Eases in and out, and the zoom by its logarithm, so that it looks as fast far out as close up. */
export function tweenCamera(from: Camera, to: Camera, t: number): Camera {
  const e = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2
  const k = Math.exp(Math.log(from.k) + (Math.log(to.k) - Math.log(from.k)) * e)
  const [x, y] = [-from.x / from.k, -from.y / from.k]
  return { x: -(x + (-to.x / to.k - x) * e) * k, y: -(y + (-to.y / to.k - y) * e) * k, k }
}

export const glideCamera = (from: Camera, target: Target, view: Size, t: number): Camera => tweenCamera(from, cameraOn(target, view), t)

/** The share of the view the scene's layer reaches beyond it on each side, at best and when memory is short. */
const LAYER_MARGINS = [0.2, 0.1]

/** The layer's memory grows with the square of the window: too large, it first gets the smaller margin, then fewer pixels. */
export function layerFor(view: Size, ratio: number, maxPixels: number): { margin: number; ratio: number } {
  const pixels = (margin: number, r: number): number => view.width * view.height * (1 + 2 * margin) ** 2 * r * r
  for (const margin of LAYER_MARGINS) if (pixels(margin, ratio) <= maxPixels) return { margin, ratio }
  const margin = LAYER_MARGINS[LAYER_MARGINS.length - 1]
  return { margin, ratio: Math.sqrt(maxPixels / pixels(margin, 1)) }
}

/** The layer's top left (CSS pixels) in the view now, its scale since drawn, and whether it still covers the view. */
export function layerPlace(drawn: Camera, now: Camera, view: Size, layer: Size): { x: number; y: number; scale: number; covers: boolean } {
  const scale = now.k / drawn.k
  const x = (-layer.width / 2 - drawn.x) * scale + view.width / 2 + now.x
  const y = (-layer.height / 2 - drawn.y) * scale + view.height / 2 + now.y
  return { x, y, scale, covers: x <= 0 && y <= 0 && x + layer.width * scale >= view.width && y + layer.height * scale >= view.height }
}
