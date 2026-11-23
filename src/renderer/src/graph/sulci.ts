import type { Point } from '../edgeBundles'
import { mix } from '../graphLayout'

// The brain's furrows: winding cell borders and a relief of ridges, which brainScene.ts makes into a picture once.
// Pure, so that it is tested in Node.

/** In world units. */
export interface Wave {
  length: number
  amplitude: number
}

const STEPS_PER_BEND = 6
/** A border winds at most this far aside, as a share of its length: short ones stay nearly straight. */
const MOST_ASIDE = 0.18
/** As a share of the amplitude: a border winds up to 1.2 times that far aside, and its second winding adds a quarter. */
export const WINDING_REACH = 1.2 * 1.25

/** From 0 to 1, the same for the same ends to the thousandth of a unit. */
const seedOf = (p: Point, q: Point): number => {
  const h = mix(Math.round(p.x * 1000) ^ mix(Math.round(p.y * 1000) ^ mix(Math.round(q.x * 1000) ^ mix(Math.round(q.y * 1000)))))
  return h / 0x1_0000_0000
}

/** A border is always worked out from the same end, whichever cell asks, so that both cells get the same line. */
const before = (p: Point, q: Point): boolean => {
  const [px, qx] = [Math.round(p.x * 1000), Math.round(q.x * 1000)]
  return px < qx || (px === qx && Math.round(p.y * 1000) <= Math.round(q.y * 1000))
}

export function windingEdge(p: Point, q: Point, wave: Wave): Point[] {
  if (!before(p, q)) return windingEdge(q, p, wave).reverse()
  const [dx, dy] = [q.x - p.x, q.y - p.y]
  const length = Math.hypot(dx, dy)
  if (length < 1e-9 || wave.length <= 0) return [p, q]
  const seed = seedOf(p, q)
  // half-bends along it, so that it starts and ends on the corners
  const bends = Math.max(1, Math.round((2 * length) / wave.length))
  const aside = Math.min(wave.amplitude * (0.6 + 0.6 * seed), MOST_ASIDE * length) * (seed < 0.5 ? 1 : -1)
  const [nx, ny] = [-dy / length, dx / length]
  const steps = Math.max(2, bends * STEPS_PER_BEND)
  const points: Point[] = []
  for (let i = 0; i <= steps; i++) {
    const t = i / steps
    const off = aside * (Math.sin(Math.PI * bends * t) + 0.25 * Math.sin(Math.PI * (bends + 1) * t))
    points.push({ x: p.x + dx * t + nx * off, y: p.y + dy * t + ny * off })
  }
  points[0] = p
  points[steps] = q
  return points
}

export function windingCell(cell: readonly Point[], wave: Wave): Point[] {
  const points: Point[] = []
  for (let i = 0; i < cell.length; i++) {
    const edge = windingEdge(cell[i], cell[(i + 1) % cell.length], wave)
    points.push(...edge.slice(0, -1))
  }
  return points
}

export function windingBorders(cells: readonly (readonly Point[])[], wave: Wave): Point[][] {
  const seen = new Set<string>()
  const borders: Point[][] = []
  const key = (p: Point): string => `${Math.round(p.x * 1000)},${Math.round(p.y * 1000)}`
  for (const cell of cells) {
    for (let i = 0; i < cell.length; i++) {
      const [p, q] = before(cell[i], cell[(i + 1) % cell.length]) ? [cell[i], cell[(i + 1) % cell.length]] : [cell[(i + 1) % cell.length], cell[i]]
      const id = `${key(p)} ${key(q)}`
      if (seen.has(id)) continue
      seen.add(id)
      borders.push(windingEdge(p, q, wave))
    }
  }
  return borders
}

/** Waves `period` grid cells long, each running its own way, so that the zero lines wind like furrows; mostly between -2 and 2. */
export function waveField(columns: number, rows: number, period: number, waves = 24, seed = 1): Float32Array {
  const field = new Float32Array(columns * rows)
  const k = (2 * Math.PI) / period
  const scale = Math.sqrt(2 / waves)
  for (let w = 0; w < waves; w++) {
    const angle = (mix(seed * 7919 + 2 * w) / 0x1_0000_0000) * Math.PI
    const phase = (mix(seed * 7919 + 2 * w + 1) / 0x1_0000_0000) * 2 * Math.PI
    const [kx, ky] = [k * Math.cos(angle), k * Math.sin(angle)]
    const [cd, sd] = [Math.cos(kx), Math.sin(kx)]
    for (let row = 0; row < rows; row++) {
      // along the row by turning: cos(a + d) from cos a and sin a, without a cosine per cell
      let c = scale * Math.cos(ky * row + phase)
      let s = scale * Math.sin(ky * row + phase)
      const offset = row * columns
      for (let column = 0; column < columns; column++) {
        field[offset + column] += c
        const next = c * cd - s * sd
        s = s * cd + c * sd
        c = next
      }
    }
  }
  return field
}

export function furrowShade(value: number, width: number): number {
  const v = Math.abs(value)
  const core = Math.max(0, 1 - v / width)
  const shoulder = Math.max(0, 1 - v / (3 * width))
  return Math.min(1, 0.75 * core * core + 0.25 * shoulder * shoulder)
}

/** Lit from the upper left: -1 in shadow or deep in a furrow, 0 where it faces up, 1 lit. */
export function relief(field: Float32Array, columns: number, rows: number, period: number, furrow: number): Float32Array {
  const height = new Float32Array(field.length)
  // rounded ridges, flat on top
  for (let i = 0; i < field.length; i++) height[i] = Math.tanh(Math.abs(field[i]) / 0.7)
  const out = new Float32Array(field.length)
  // as steep as a ridge's side is long: a quarter wave
  const steep = period / 8
  const [lx, ly, lz] = [-0.55, -0.65, 0.53]
  for (let row = 0; row < rows; row++) {
    const up = row > 0 ? -columns : 0
    const down = row < rows - 1 ? columns : 0
    for (let column = 0; column < columns; column++) {
      const i = row * columns + column
      const dx = (height[column < columns - 1 ? i + 1 : i] - height[column > 0 ? i - 1 : i]) * steep
      const dy = (height[i + down] - height[i + up]) * steep
      const lit = (-dx * lx - dy * ly + lz) / Math.sqrt(dx * dx + dy * dy + 1) - lz
      const value = lit / lz - furrowShade(field[i], furrow)
      out[i] = value < -1 ? -1 : value > 1 ? 1 : value
    }
  }
  return out
}

/** The cerebellum's fine folds: wavering rings around `middle`, `period` apart, both in grid cells. */
export function foliaField(columns: number, rows: number, period: number, middle: Point, seed = 1): Float32Array {
  const waver = waveField(columns, rows, 3 * period, 8, seed)
  const field = new Float32Array(columns * rows)
  const k = (2 * Math.PI) / period
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const i = row * columns + column
      field[i] = 1.4 * Math.cos(k * Math.hypot(column - middle.x, row - middle.y) + 0.5 * waver[i])
    }
  }
  return field
}
