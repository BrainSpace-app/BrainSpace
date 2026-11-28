import type { Point } from '../edgeBundles'
import type { Box } from '../graphLayout'

// A side view looking left, drawn by hand, in outline units: the brain is about 100 wide, and brainLayout.ts scales it
// to the graph. The same paths draw the loader.

export type BrainPart = 'cerebrum' | 'cerebellum' | 'stem'

/** Absolute M, C, L and Z only, as that is all `flatten` reads. Back to front: the stem lies behind. */
export const BRAIN_PATHS: Record<BrainPart, string> = {
  stem: 'M57 60 C54 63 53 70 56 74 C58 76 60 79 60 85 L68 85 C67 79 67 74 68 69 C68 65 67 62 66 60 Z',
  cerebellum: 'M64 63 C65 58 73 55 83 55 C91 55 97 58 97 64 C97 71 90 77 80 78 C72 79 66 76 64 70 Z',
  cerebrum:
    'M6 46 C2 36 4 22 14 14 C24 6 40 3 54 4 C70 5 84 11 91 21 C96 28 98 37 96 44 C94 50 89 53 83 55 C77 57 71 58 67 61 C63 65 57 68 49 69 C41 70 34 68 30 64 C26 61 26 56 29 53 C24 52 19 52 14 51 C10 50 7 49 6 46 Z'
}
export const BRAIN_PARTS: readonly BrainPart[] = ['stem', 'cerebellum', 'cerebrum']

export const BRAIN_VIEW_BOX = '0 0 100 86'

/** The cerebellum grows and shrinks about this point, so that it stays attached to the cerebrum. */
export const CEREBELLUM_ANCHOR: Point = { x: 72, y: 57 }

export const BACK_UNDERSIDE: Point = { x: 78, y: 46 }

/** Each curve in `steps` straight pieces. */
export function flatten(path: string, steps = 10): Point[] {
  const points: Point[] = []
  const tokens = path.match(/[MCLZ]|-?\d+(?:\.\d+)?/g) ?? []
  let i = 0
  const point = (): Point => ({ x: Number(tokens[i++]), y: Number(tokens[i++]) })
  let at: Point = { x: 0, y: 0 }
  while (i < tokens.length) {
    const command = tokens[i++]
    if (command === 'M' || command === 'L') {
      at = point()
      points.push(at)
    } else if (command === 'C') {
      const [a, b, c, from] = [point(), point(), point(), at]
      for (let step = 1; step <= steps; step++) {
        const t = step / steps
        const u = 1 - t
        points.push({
          x: u * u * u * from.x + 3 * u * u * t * a.x + 3 * u * t * t * b.x + t * t * t * c.x,
          y: u * u * u * from.y + 3 * u * u * t * a.y + 3 * u * t * t * b.y + t * t * t * c.y
        })
      }
      at = c
    }
  }
  const [first, last] = [points[0], points[points.length - 1]]
  if (points.length > 1 && Math.hypot(first.x - last.x, first.y - last.y) < 1e-9) points.pop()
  return points
}

export function polygonArea(polygon: readonly Point[]): number {
  let sum = 0
  for (let i = 0; i < polygon.length; i++) {
    const [p, q] = [polygon[i], polygon[(i + 1) % polygon.length]]
    sum += p.x * q.y - q.x * p.y
  }
  return Math.abs(sum) / 2
}

/** For a polygon of any shape. */
export function contains(polygon: readonly Point[], x: number, y: number): boolean {
  let inside = false
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [p, q] = [polygon[i], polygon[j]]
    if (p.y > y !== q.y > y && x < ((q.x - p.x) * (y - p.y)) / (q.y - p.y) + p.x) inside = !inside
  }
  return inside
}

export function boxOf(polygon: readonly Point[]): Box {
  return {
    left: Math.min(...polygon.map((p) => p.x)),
    right: Math.max(...polygon.map((p) => p.x)),
    top: Math.min(...polygon.map((p) => p.y)),
    bottom: Math.max(...polygon.map((p) => p.y))
  }
}

function edgeDistance(polygon: readonly Point[], x: number, y: number): number {
  let least = Infinity
  for (let i = 0; i < polygon.length; i++) {
    const [p, q] = [polygon[i], polygon[(i + 1) % polygon.length]]
    const [dx, dy] = [q.x - p.x, q.y - p.y]
    const t = Math.min(1, Math.max(0, ((x - p.x) * dx + (y - p.y) * dy) / (dx * dx + dy * dy || 1)))
    least = Math.min(least, Math.hypot(x - p.x - t * dx, y - p.y - t * dy))
  }
  return least
}

export interface Field {
  /** distance from the edge, negative outside */
  at: (x: number, y: number) => number
  /** inward near the edge, of length 1 or less */
  gradient: (x: number, y: number) => Point
  /** the largest circle that fits in the shape */
  pole: { x: number; y: number; r: number }
}

/** Sampled on a grid and read between its points: exact enough to keep discs inside, as a grid cell is about a hundredth of the shape. */
export function distanceField(polygon: readonly Point[], columns = 96): Field {
  const box = boxOf(polygon)
  const room = 0.15 * Math.max(box.right - box.left, box.bottom - box.top)
  const [left, top] = [box.left - room, box.top - room]
  const cell = (box.right - box.left + 2 * room) / (columns - 1)
  const rows = Math.ceil((box.bottom - box.top + 2 * room) / cell) + 1
  const values = new Float64Array(columns * rows)
  let pole = { x: polygon[0]?.x ?? 0, y: polygon[0]?.y ?? 0, r: -Infinity }
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const [x, y] = [left + column * cell, top + row * cell]
      const d = edgeDistance(polygon, x, y) * (contains(polygon, x, y) ? 1 : -1)
      values[row * columns + column] = d
      if (d > pole.r) pole = { x, y, r: d }
    }
  }
  const at = (x: number, y: number): number => {
    // beyond the grid: as at its edge, less the way there
    const gx = Math.min(columns - 1, Math.max(0, (x - left) / cell))
    const gy = Math.min(rows - 1, Math.max(0, (y - top) / cell))
    const [c, r] = [Math.min(columns - 2, Math.floor(gx)), Math.min(rows - 2, Math.floor(gy))]
    const [u, v] = [gx - c, gy - r]
    const i = r * columns + c
    const inside = (values[i] * (1 - u) + values[i + 1] * u) * (1 - v) + (values[i + columns] * (1 - u) + values[i + columns + 1] * u) * v
    return inside - Math.hypot(x - (left + gx * cell), y - (top + gy * cell))
  }
  const gradient = (x: number, y: number): Point => {
    const dx = at(x + cell, y) - at(x - cell, y)
    const dy = at(x, y + cell) - at(x, y - cell)
    const length = Math.max(2 * cell, Math.hypot(dx, dy))
    return { x: dx / length, y: dy / length }
  }
  return { at, gradient, pole }
}

const polygons = new Map<BrainPart, Point[]>()
const fields = new Map<BrainPart, Field>()

export function brainPolygon(part: BrainPart): Point[] {
  let polygon = polygons.get(part)
  if (!polygon) {
    polygon = flatten(BRAIN_PATHS[part])
    polygons.set(part, polygon)
  }
  return polygon
}

export function brainField(part: BrainPart): Field {
  let field = fields.get(part)
  if (!field) {
    field = distanceField(brainPolygon(part))
    fields.set(part, field)
  }
  return field
}
