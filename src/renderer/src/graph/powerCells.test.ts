import { describe, expect, it } from 'vitest'
import { polygonArea } from './brainOutline'
import { centroid, clip, inset, inside, powerCell, powerCells, type Site } from './powerCells'

const box = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }]

/** A number generator that gives the same numbers each time. */
function random(seed: number): () => number {
  let s = seed
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

/** Discs at random places in the box that do not overlap. */
function discs(count: number, seed: number): Site[] {
  const next = random(seed)
  const sites: Site[] = []
  for (let tries = 0; sites.length < count && tries < 10_000; tries++) {
    // all of it in the box
    const site = { x: 7 + 86 * next(), y: 7 + 86 * next(), r: 1 + 5 * next() }
    if (sites.every((s) => Math.hypot(s.x - site.x, s.y - site.y) >= s.r + site.r + 0.5)) sites.push(site)
  }
  return sites
}

describe('clip', () => {
  it('keeps the part of a polygon on one side of a line', () => {
    expect(polygonArea(clip(box, 1, 0, 30))).toBeCloseTo(3000)
    expect(polygonArea(clip(box, -1, -1, -150))).toBeCloseTo(1250)
    expect(clip(box, 1, 0, 200)).toEqual(box)
    expect(clip(box, 1, 0, -5)).toEqual([])
  })
})

describe('powerCell', () => {
  it('is the whole shape for a single site', () => {
    expect(powerCells([{ x: 30, y: 30, r: 5 }], box)).toEqual([box])
  })

  it('divides two sites along the line of equal power distance: nearer to the smaller disc', () => {
    const [a, b] = powerCells([{ x: 20, y: 50, r: 10 }, { x: 70, y: 50, r: 4 }], box)
    // (d² + r₁² - r₂²) / 2d from the first site
    const line = 20 + (50 * 50 + 100 - 16) / 100
    expect(Math.max(...a.map((p) => p.x))).toBeCloseTo(line)
    expect(Math.min(...b.map((p) => p.x))).toBeCloseTo(line)
    expect(polygonArea(a) + polygonArea(b)).toBeCloseTo(10_000)
  })

  it('gives every disc a cell that holds it, the cells together the whole shape, no two of them overlapping', () => {
    for (const seed of [1, 2, 3]) {
      const sites = discs(60, seed)
      const cells = powerCells(sites, box)
      expect(cells.reduce((sum, cell) => sum + polygonArea(cell), 0)).toBeCloseTo(10_000, 3)
      sites.forEach((site, i) => {
        // points on the disc's edge
        for (let k = 0; k < 12; k++) {
          const angle = (k / 12) * 2 * Math.PI
          expect(inside(cells[i], site.x + site.r * 0.999 * Math.cos(angle), site.y + site.r * 0.999 * Math.sin(angle))).toBe(true)
        }
      })
      const next = random(seed + 10)
      for (let k = 0; k < 300; k++) {
        const [x, y] = [100 * next(), 100 * next()]
        expect(cells.filter((cell) => inside(inset(cell, 1e-6), x, y)).length).toBeLessThanOrEqual(1)
      }
    }
  })

  it('divides a cell among sites within it: the parts make up the cell', () => {
    const outer = powerCells([{ x: 30, y: 50, r: 25 }, { x: 80, y: 50, r: 15 }], box)[0]
    const inner = powerCells([{ x: 22, y: 40, r: 6 }, { x: 38, y: 44, r: 8 }, { x: 28, y: 62, r: 7 }], outer)
    expect(inner.reduce((sum, cell) => sum + polygonArea(cell), 0)).toBeCloseTo(polygonArea(outer))
  })

  it('leaves nothing to a disc that lies inside a larger one\'s share', () => {
    const sites = [{ x: 50, y: 50, r: 30 }, { x: 52, y: 50, r: 2 }]
    expect(powerCell(1, sites, box)).toEqual([])
    expect(polygonArea(powerCell(0, sites, box))).toBeCloseTo(10_000)
  })
})

describe('inset', () => {
  it('moves every side inward', () => {
    const smaller = inset(box, 10)
    expect(polygonArea(smaller)).toBeCloseTo(6400)
    expect(centroid(smaller).x).toBeCloseTo(50)
    expect(inset(box, 60)).toEqual([])
    // whichever way round the polygon runs
    expect(polygonArea(inset([...box].reverse(), 10))).toBeCloseTo(6400)
  })
})

describe('inside', () => {
  it('tells whether a point lies in a convex polygon', () => {
    expect(inside(box, 50, 50)).toBe(true)
    expect(inside(box, 101, 50)).toBe(false)
    expect(inside([...box].reverse(), 1, 99)).toBe(true)
    expect(inside([], 1, 1)).toBe(false)
  })
})
