import type { Point } from '../edgeBundles'
import type { Box } from '../graphLayout'
import type { Camera, Size, Target } from './scene'

// The card graph's camera maths: fitting, zooming around a point, gliding to a target. Pure, so the tests use it in
// Node; the stage (stage.ts) holds the camera itself.

export const MIN_ZOOM = 0.02
export const MAX_ZOOM = 8

/** The camera that shows all of `bounds`, with room at the edges for the names that reach out, at most at zoom `most`. */
export function fitCamera(bounds: Box, view: Size, margin = 48, most = 4): Camera {
  const k = Math.max(
    MIN_ZOOM,
    Math.min(most, (view.width - 2 * margin) / Math.max(1, bounds.right - bounds.left), (view.height - 2 * margin) / Math.max(1, bounds.bottom - bounds.top))
  )
  return { x: -((bounds.left + bounds.right) / 2) * k, y: -((bounds.top + bounds.bottom) / 2) * k, k }
}

/** The world point at a point of the view (CSS pixels from its top left). */
export const worldAt = (camera: Camera, view: Size, px: number, py: number): Point => ({
  x: (px - view.width / 2 - camera.x) / camera.k,
  y: (py - view.height / 2 - camera.y) / camera.k
})

/** Where a world point lies in the view (CSS pixels from its top left). */
export const screenAt = (camera: Camera, view: Size, p: Point): Point => ({
  x: p.x * camera.k + view.width / 2 + camera.x,
  y: p.y * camera.k + view.height / 2 + camera.y
})

/** What of the world a canvas of this size around the view's middle shows. */
export const seenBox = (camera: Camera, size: Size): Box => ({
  left: (-size.width / 2 - camera.x) / camera.k,
  right: (size.width / 2 - camera.x) / camera.k,
  top: (-size.height / 2 - camera.y) / camera.k,
  bottom: (size.height / 2 - camera.y) / camera.k
})

/** Zooms to `k` (within the limits), so that the point `at` of the view (pixels from its middle) stays where it is. */
export function zoomAt(camera: Camera, at: Point, k: number): Camera {
  const to = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, k))
  return { x: at.x - ((at.x - camera.x) * to) / camera.k, y: at.y - ((at.y - camera.y) * to) / camera.k, k: to }
}

/** The zoom at which a target fills most of the view. */
export const glideZoom = (target: Target, view: Size): number => Math.min((0.8 * Math.min(view.width, view.height)) / (2 * target.r), target.most)

/** The camera that shows a target in the view's middle, filling most of it. */
export function cameraOn(target: Target, view: Size): Camera {
  const k = glideZoom(target, view)
  return { x: -target.x * k, y: -target.y * k, k }
}

/**
 * The camera a share `t` (0 to 1) of the way from one to another: eased in and out, the zoom by its logarithm, so
 * that it looks as fast far out as close up.
 */
export function tweenCamera(from: Camera, to: Camera, t: number): Camera {
  const e = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2
  const k = Math.exp(Math.log(from.k) + (Math.log(to.k) - Math.log(from.k)) * e)
  // the world point in the view's middle moves in a line
  const [x, y] = [-from.x / from.k, -from.y / from.k]
  return { x: -(x + (-to.x / to.k - x) * e) * k, y: -(y + (-to.y / to.k - y) * e) * k, k }
}

/** The camera a share `t` of the way from `from` to showing `target`. */
export const glideCamera = (from: Camera, target: Target, view: Size, t: number): Camera => tweenCamera(from, cameraOn(target, view), t)
