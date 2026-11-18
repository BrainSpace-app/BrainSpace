import type { Point } from '../edgeBundles'

// Cells for discs: each disc gets the part of a shape that is "nearer" to it than to any other disc, by power
// distance (the distance squared less the radius squared), so that a larger disc gets a larger cell. The line between
// two cells never cuts a disc as long as the discs do not overlap: every disc lies in its own cell, and the cells of
// all discs fill the shape without gaps. The brain view uses them twice: lobes within the brain, topics within a lobe.

export interface Site {
  x: number
  y: number
  r: number
}

/** The part of a convex polygon where a·x + b·y ≤ c. */
export function clip(polygon: readonly Point[], a: number, b: number, c: number): Point[] {
  const kept: Point[] = []
  for (let i = 0; i < polygon.length; i++) {
    const [p, q] = [polygon[i], polygon[(i + 1) % polygon.length]]
    const [dp, dq] = [a * p.x + b * p.y - c, a * q.x + b * q.y - c]
    if (dp <= 0) kept.push(p)
    // the edge crosses the line
    if (dp < 0 !== dq < 0 && dp !== 0 && dq !== 0) {
      const t = dp / (dp - dq)
      kept.push({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t })
    }
  }
  return kept.length < 3 ? [] : kept
}

/**
 * The cell of site `i` among `sites` within a convex starting polygon: what is left of it after cutting along the
 * line to each other site near enough to matter. Empty when another site's cell takes all of it.
 */
export function powerCell(i: number, sites: readonly Site[], start: readonly Point[]): Point[] {
  const site = sites[i]
  let cell = [...start]
  /** How far the cell reaches from the site: a line further away cannot cut it. */
  const reach = (): number => cell.reduce((most, p) => Math.max(most, Math.hypot(p.x - site.x, p.y - site.y)), 0)
  // the other sites by how near to this one their line runs
  const others: { j: number; near: number }[] = []
  for (let j = 0; j < sites.length; j++) {
    if (j === i) continue
    const d = Math.hypot(sites[j].x - site.x, sites[j].y - site.y)
    // at the same place: the larger one takes it all, and of two equal ones the first
    if (d < 1e-9) {
      if (sites[j].r > site.r || (sites[j].r === site.r && j < i)) return []
      continue
    }
    others.push({ j, near: (d * d + site.r * site.r - sites[j].r * sites[j].r) / (2 * d) })
  }
  others.sort((a, b) => a.near - b.near || a.j - b.j)
  let far = reach()
  for (const { j, near } of others) {
    if (near >= far) break
    const [dx, dy] = [sites[j].x - site.x, sites[j].y - site.y]
    cell = clip(cell, 2 * dx, 2 * dy, 2 * (site.x * dx + site.y * dy) + dx * dx + dy * dy + site.r * site.r - sites[j].r * sites[j].r)
    if (!cell.length) return []
    far = reach()
  }
  return cell
}

/** The cells of all sites within one convex starting polygon. */
export const powerCells = (sites: readonly Site[], start: readonly Point[]): Point[][] => sites.map((_, i) => powerCell(i, sites, start))

/** The middle of a polygon's area. */
export function centroid(polygon: readonly Point[]): Point {
  let [area, x, y] = [0, 0, 0]
  for (let i = 0; i < polygon.length; i++) {
    const [p, q] = [polygon[i], polygon[(i + 1) % polygon.length]]
    const cross = p.x * q.y - q.x * p.y
    area += cross
    x += (p.x + q.x) * cross
    y += (p.y + q.y) * cross
  }
  if (Math.abs(area) < 1e-12) return polygon[0] ?? { x: 0, y: 0 }
  return { x: x / (3 * area), y: y / (3 * area) }
}

/** Whether a point lies in a convex polygon. */
export function inside(polygon: readonly Point[], x: number, y: number): boolean {
  let sign = 0
  for (let i = 0; i < polygon.length; i++) {
    const [p, q] = [polygon[i], polygon[(i + 1) % polygon.length]]
    const cross = (q.x - p.x) * (y - p.y) - (q.y - p.y) * (x - p.x)
    if (cross === 0) continue
    if (sign && Math.sign(cross) !== sign) return false
    sign = Math.sign(cross)
  }
  return polygon.length >= 3
}

/** A convex polygon with every side moved inward by `by`: a groove's width between two cells is twice that. */
export function inset(polygon: readonly Point[], by: number): Point[] {
  if (polygon.length < 3) return []
  const middle = centroid(polygon)
  let cell = [...polygon]
  for (let i = 0; i < polygon.length && cell.length; i++) {
    const [p, q] = [polygon[i], polygon[(i + 1) % polygon.length]]
    const length = Math.hypot(q.x - p.x, q.y - p.y)
    if (length < 1e-9) continue
    // the side's normal, pointing out of the polygon
    let [nx, ny] = [(q.y - p.y) / length, -(q.x - p.x) / length]
    if (nx * (middle.x - p.x) + ny * (middle.y - p.y) > 0) [nx, ny] = [-nx, -ny]
    cell = clip(cell, nx, ny, nx * p.x + ny * p.y - by)
  }
  return cell
}
