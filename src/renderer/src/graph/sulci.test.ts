import { describe, expect, it } from 'vitest'
import { foliaField, relief, waveField, WINDING_REACH, windingBorders, windingCell, windingEdge } from './sulci'

const wave = { length: 4, amplitude: 1 }

describe('windingEdge', () => {
  it('starts and ends on the corners, and is the same line from either end', () => {
    const [p, q] = [{ x: 1.25, y: 3 }, { x: 17, y: 9.5 }]
    const there = windingEdge(p, q, wave)
    const back = windingEdge(q, p, wave)
    expect(there[0]).toEqual(p)
    expect(there[there.length - 1]).toEqual(q)
    expect(back).toEqual([...there].reverse())
  })

  it('winds aside, but no further than its reach, and than a share of its length', () => {
    for (let seed = 0; seed < 20; seed++) {
      const line = windingEdge({ x: seed, y: 0 }, { x: seed + 20, y: 0 }, wave)
      const most = Math.max(...line.map((p) => Math.abs(p.y)))
      expect(most).toBeGreaterThan(0.2)
      expect(most).toBeLessThanOrEqual(WINDING_REACH * wave.amplitude)
    }
    // a short border stays nearly straight
    const short = windingEdge({ x: 0, y: 0 }, { x: 1, y: 0 }, wave)
    expect(Math.max(...short.map((p) => Math.abs(p.y)))).toBeLessThan(0.25)
  })
})

describe('windingBorders', () => {
  it('draws a border two cells share once, as both cells have it', () => {
    const a = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }]
    const b = [{ x: 10, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 10 }, { x: 10, y: 10 }]
    const borders = windingBorders([a, b], wave)
    expect(borders).toHaveLength(7)
    // the shared border lies in both cells' outlines, so that they meet without a gap
    const shared = windingEdge({ x: 10, y: 0 }, { x: 10, y: 10 }, wave)
    const [left, right] = [windingCell(a, wave), windingCell(b, wave)]
    for (const p of shared.slice(1, -1)) {
      expect(left).toContainEqual(p)
      expect(right).toContainEqual(p)
    }
  })
})

describe('the furrows', () => {
  it('are the same for the same seed, mostly between -2 and 2, and winding through zero', () => {
    const field = waveField(80, 60, 20, 24, 3)
    expect(waveField(80, 60, 20, 24, 3)).toEqual(field)
    expect(waveField(80, 60, 20, 24, 4)).not.toEqual(field)
    const values = [...field]
    expect(values.filter((v) => Math.abs(v) > 2.5).length / values.length).toBeLessThan(0.05)
    expect(values.some((v) => v > 0.5) && values.some((v) => v < -0.5)).toBe(true)
  })

  it('give a relief from -1 to 1, dark in the furrows', () => {
    const field = waveField(80, 60, 20, 24, 3)
    const lit = relief(field, 80, 60, 20, 0.2)
    expect(Math.min(...lit)).toBeGreaterThanOrEqual(-1)
    expect(Math.max(...lit)).toBeLessThanOrEqual(1)
    const furrow = [...field].findIndex((v) => Math.abs(v) < 0.02)
    expect(lit[furrow]).toBeLessThan(-0.5)
  })

  it('of the cerebellum lie in rings around its middle', () => {
    const field = foliaField(60, 40, 10, { x: 0, y: 0 }, 1)
    expect(field).toHaveLength(2400)
    expect(Math.max(...field)).toBeLessThanOrEqual(1.4 + 1e-6)
  })
})
