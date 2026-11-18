import { describe, expect, it } from 'vitest'
import { BRAIN_PARTS, BRAIN_PATHS, brainField, brainPolygon, CEREBELLUM_ANCHOR, contains, distanceField, flatten, polygonArea } from './brainOutline'

describe('flatten', () => {
  it('makes a closed polygon of a path, each curve in pieces', () => {
    const square = flatten('M0 0 L10 0 L10 10 L0 10 Z')
    expect(square).toEqual([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }])
    expect(polygonArea(square)).toBe(100)
    // two curves in four pieces each: the last point is the start again, and left out
    const line = flatten('M0 0 C2 0 4 0 6 0 C4 3 2 3 0 0 Z', 4)
    expect(line).toHaveLength(8)
    expect(line[4]).toEqual({ x: 6, y: 0 })
  })
})

describe('the brain\'s outline', () => {
  it('has three parts within its box, each a polygon that does not cross itself', () => {
    expect(Object.keys(BRAIN_PATHS).sort()).toEqual([...BRAIN_PARTS].sort())
    for (const part of BRAIN_PARTS) {
      const polygon = brainPolygon(part)
      expect(polygon.length).toBeGreaterThan(8)
      for (const p of polygon) {
        expect(p.x).toBeGreaterThanOrEqual(0)
        expect(p.x).toBeLessThanOrEqual(100)
        expect(p.y).toBeGreaterThanOrEqual(0)
        expect(p.y).toBeLessThanOrEqual(88)
      }
      // no two sides that are not neighbours cross
      const crosses = (a: number, b: number): boolean => {
        const [p, q, r, s] = [polygon[a], polygon[(a + 1) % polygon.length], polygon[b], polygon[(b + 1) % polygon.length]]
        const side = (u: typeof p, v: typeof p, w: typeof p): number => Math.sign((v.x - u.x) * (w.y - u.y) - (v.y - u.y) * (w.x - u.x))
        return side(p, q, r) * side(p, q, s) < 0 && side(r, s, p) * side(r, s, q) < 0
      }
      for (let a = 0; a < polygon.length; a++) for (let b = a + 2; b < polygon.length; b++) expect(crosses(a, b)).toBe(false)
    }
  })

  it('is mostly cerebrum, and the cerebellum hangs on it', () => {
    const area = (part: (typeof BRAIN_PARTS)[number]): number => polygonArea(brainPolygon(part))
    expect(area('cerebrum')).toBeGreaterThan(5 * area('cerebellum'))
    expect(area('cerebellum')).toBeGreaterThan(area('stem'))
    expect(contains(brainPolygon('cerebrum'), CEREBELLUM_ANCHOR.x, CEREBELLUM_ANCHOR.y - 3)).toBe(true)
    expect(contains(brainPolygon('cerebellum'), CEREBELLUM_ANCHOR.x, CEREBELLUM_ANCHOR.y + 3)).toBe(true)
  })
})

describe('distanceField', () => {
  const square = [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 40 }, { x: 0, y: 40 }]
  const field = distanceField(square, 81)

  it('tells how far inside a point is, negative outside', () => {
    expect(field.at(20, 20)).toBeCloseTo(20, 0)
    expect(field.at(5, 20)).toBeCloseTo(5, 0)
    expect(field.at(20, 38)).toBeCloseTo(2, 0)
    expect(field.at(-4, 20)).toBeCloseTo(-4, 0)
    // far outside, beyond the grid: still further out the further away
    expect(field.at(-100, 20)).toBeLessThan(field.at(-50, 20))
    expect(field.at(-50, 20)).toBeLessThan(-40)
  })

  it('points inward', () => {
    expect(field.gradient(4, 20).x).toBeGreaterThan(0.8)
    expect(field.gradient(36, 20).x).toBeLessThan(-0.8)
    expect(field.gradient(20, 3).y).toBeGreaterThan(0.8)
    expect(field.gradient(-30, 20).x).toBeGreaterThan(0.5)
  })

  it('finds the largest circle that fits', () => {
    expect(field.pole.x).toBeCloseTo(20, 0)
    expect(field.pole.y).toBeCloseTo(20, 0)
    expect(field.pole.r).toBeCloseTo(20, 0)
  })

  it('of the cerebrum: its pole lies inside, with room for a large disc', () => {
    const { pole, at } = brainField('cerebrum')
    expect(contains(brainPolygon('cerebrum'), pole.x, pole.y)).toBe(true)
    expect(pole.r).toBeGreaterThan(20)
    for (const p of brainPolygon('cerebrum')) expect(Math.abs(at(p.x, p.y))).toBeLessThan(1)
  })
})
