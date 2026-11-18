import { describe, expect, it } from 'vitest'
import { fitCamera, glideCamera, glideZoom, MAX_ZOOM, MIN_ZOOM, screenAt, seenBox, worldAt, zoomAt } from './camera'

const view = { width: 800, height: 600 }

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

describe('worldAt and screenAt', () => {
  it('undo each other', () => {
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
    // the pointer, from the view's middle and from its top left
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

describe('glideCamera', () => {
  const from = { x: 100, y: 50, k: 0.5 }
  const target = { x: 300, y: -200, r: 40, most: 8 }

  it('starts where the camera is and ends on the target, filling most of the view', () => {
    const start = glideCamera(from, target, view, 0)
    expect(start.x).toBeCloseTo(from.x)
    expect(start.y).toBeCloseTo(from.y)
    expect(start.k).toBeCloseTo(from.k)
    const end = glideCamera(from, target, view, 1)
    // 80 % of the shorter side for the circle's diameter
    expect(end.k).toBeCloseTo((0.8 * 600) / 80)
    expect(end.k).toBeCloseTo(glideZoom(target, view))
    const middle = screenAt(end, view, target)
    expect(middle.x).toBeCloseTo(400)
    expect(middle.y).toBeCloseTo(300)
  })

  it('zooms in no further than the target allows', () => {
    expect(glideCamera(from, { ...target, most: 2 }, view, 1).k).toBeCloseTo(2)
  })

  it('moves steadily closer', () => {
    const zooms = [0, 0.25, 0.5, 0.75, 1].map((t) => glideCamera(from, target, view, t).k)
    expect([...zooms].sort((a, b) => a - b)).toEqual(zooms)
  })
})
