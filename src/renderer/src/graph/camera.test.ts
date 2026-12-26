import { describe, expect, it } from 'vitest'
import type { Point } from '../edgeBundles'
import { cameraOn, fitCamera, glideZoom, layerFor, layerPlace, MAX_ZOOM, MIN_ZOOM, seenBox, tweenCamera, worldAt, zoomAt } from './camera'
import type { Camera, Size } from './scene'

const view = { width: 800, height: 600 }

const screenAt = (camera: Camera, view: Size, p: Point): Point => ({
  x: p.x * camera.k + view.width / 2 + camera.x,
  y: p.y * camera.k + view.height / 2 + camera.y
})

describe('fitCamera', () => {
  it('shows all of the bounds, in the middle, with room at the edges', () => {
    const bounds = { left: -100, right: 300, top: -50, bottom: 150 }
    const camera = fitCamera(bounds, view)
    // the wider side decides: 400 units in 800 - 2 × 48 pixels
    expect(camera.k).toBeCloseTo(704 / 400)
    const middle = screenAt(camera, view, { x: 100, y: 50 })
    expect(middle.x).toBeCloseTo(400)
    expect(middle.y).toBeCloseTo(300)
    const seen = seenBox(camera, view)
    expect(seen.left).toBeLessThan(bounds.left)
    expect(seen.right).toBeGreaterThan(bounds.right)
    expect(seen.top).toBeLessThan(bounds.top)
    expect(seen.bottom).toBeGreaterThan(bounds.bottom)
  })

  it('does not zoom in beyond the most, nor out to nothing in a tiny view', () => {
    expect(fitCamera({ left: 0, right: 10, top: 0, bottom: 10 }, view).k).toBe(4)
    expect(fitCamera({ left: 0, right: 10, top: 0, bottom: 10 }, view, 48, 2).k).toBe(2)
    expect(fitCamera({ left: 0, right: 1000, top: 0, bottom: 1000 }, { width: 50, height: 50 }).k).toBe(MIN_ZOOM)
  })
})

describe('worldAt', () => {
  it('undoes the way a world point is shown on screen', () => {
    const camera = { x: 30, y: -12, k: 1.7 }
    const world = worldAt(camera, view, 123, 456)
    const back = screenAt(camera, view, world)
    expect(back.x).toBeCloseTo(123)
    expect(back.y).toBeCloseTo(456)
  })
})

describe('zoomAt', () => {
  it('keeps the world point under the pointer where it is', () => {
    const camera = { x: 40, y: 10, k: 1 }
    const at = { x: 120, y: -80 }
    const before = worldAt(camera, view, at.x + view.width / 2, at.y + view.height / 2)
    const zoomed = zoomAt(camera, at, 2.5)
    const after = worldAt(zoomed, view, at.x + view.width / 2, at.y + view.height / 2)
    expect(zoomed.k).toBe(2.5)
    expect(after.x).toBeCloseTo(before.x)
    expect(after.y).toBeCloseTo(before.y)
  })

  it('stays within the limits', () => {
    expect(zoomAt({ x: 0, y: 0, k: 1 }, { x: 0, y: 0 }, 1000).k).toBe(MAX_ZOOM)
    expect(zoomAt({ x: 0, y: 0, k: 1 }, { x: 0, y: 0 }, 0).k).toBe(MIN_ZOOM)
  })
})

describe('tweenCamera to a target', () => {
  const from = { x: 100, y: 50, k: 0.5 }
  const target = { x: 300, y: -200, r: 40, most: 8 }

  it('starts where the camera is and ends on the target, filling most of the view', () => {
    const start = tweenCamera(from, cameraOn(target, view), 0)
    expect(start.x).toBeCloseTo(from.x)
    expect(start.y).toBeCloseTo(from.y)
    expect(start.k).toBeCloseTo(from.k)
    const end = tweenCamera(from, cameraOn(target, view), 1)
    // 80 % of the shorter side for the circle's diameter
    expect(end.k).toBeCloseTo((0.8 * 600) / 80)
    expect(end.k).toBeCloseTo(glideZoom(target, view))
    const middle = screenAt(end, view, target)
    expect(middle.x).toBeCloseTo(400)
    expect(middle.y).toBeCloseTo(300)
  })

  it('zooms in no further than the target allows', () => {
    expect(tweenCamera(from, cameraOn({ ...target, most: 2 }, view), 1).k).toBeCloseTo(2)
  })

  it('moves steadily closer', () => {
    const zooms = [0, 0.25, 0.5, 0.75, 1].map((t) => tweenCamera(from, cameraOn(target, view), t).k)
    expect([...zooms].sort((a, b) => a - b)).toEqual(zooms)
  })
})

describe('tweenCamera', () => {
  it('goes from one camera to the other', () => {
    const from = { x: 100, y: 50, k: 0.5 }
    const to = cameraOn({ x: -40, y: 90, r: 30, most: 3 }, view)
    for (const [t, want] of [[0, from], [1, to]] as const) {
      const at = tweenCamera(from, to, t)
      expect(at.x).toBeCloseTo(want.x)
      expect(at.y).toBeCloseTo(want.y)
      expect(at.k).toBeCloseTo(want.k)
    }
  })
})

describe('layerFor', () => {
  it('takes the full margin at the screen\'s resolution while that fits', () => {
    expect(layerFor(view, 2, 16e6)).toEqual({ margin: 0.2, ratio: 2 })
  })

  it('takes the smaller margin, then fewer pixels, for a large window', () => {
    const large = { width: 2560, height: 1440 }
    // at the full margin 2560 × 1440 × 1.96 × 4 is 28.9 million pixels, at the smaller one 21.2 million
    expect(layerFor(large, 2, 22e6)).toEqual({ margin: 0.1, ratio: 2 })
    const capped = layerFor(large, 2, 16e6)
    expect(capped.margin).toBe(0.1)
    expect(capped.ratio).toBeLessThan(2)
    expect(large.width * large.height * 1.2 ** 2 * capped.ratio ** 2).toBeCloseTo(16e6, -2)
  })
})

describe('layerPlace', () => {
  const layer = { width: 800 * 1.4, height: 600 * 1.4 }
  const drawn = { x: 10, y: -20, k: 1.5 }

  it('puts the layer a margin beyond the view while the camera is as drawn', () => {
    const place = layerPlace(drawn, drawn, view, layer)
    expect(place.x).toBeCloseTo(-160)
    expect(place.y).toBeCloseTo(-120)
    expect(place.scale).toBe(1)
    expect(place.covers).toBe(true)
  })

  it('moves with the pan, and covers the view until the pan leaves the margin', () => {
    expect(layerPlace(drawn, { ...drawn, x: drawn.x + 150 }, view, layer)).toMatchObject({ x: -10, covers: true })
    expect(layerPlace(drawn, { ...drawn, x: drawn.x + 170 }, view, layer).covers).toBe(false)
    expect(layerPlace(drawn, { ...drawn, y: drawn.y - 130 }, view, layer).covers).toBe(false)
  })

  it('keeps each world point where the camera now shows it when zoomed', () => {
    const now = zoomAt(drawn, { x: 100, y: 60 }, 2.4)
    const place = layerPlace(drawn, now, view, layer)
    expect(place.scale).toBeCloseTo(1.6)
    const world = { x: 37, y: -11 }
    const inLayer = screenAt(drawn, layer, world)
    const shown = screenAt(now, view, world)
    expect(place.x + inLayer.x * place.scale).toBeCloseTo(shown.x)
    expect(place.y + inLayer.y * place.scale).toBeCloseTo(shown.y)
    expect(place.covers).toBe(true)
  })

  it('no longer covers the view when zoomed out beyond the margin', () => {
    expect(layerPlace(drawn, zoomAt(drawn, { x: 0, y: 0 }, 0.9), view, layer).covers).toBe(false)
  })
})
