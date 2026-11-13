// Edge bundling for the card graph: a link between two topics runs through the middles of both, and through the
// middles of their groups (topics linked to each other a lot, from main/cardGraph.ts), so that links between the same parts of the graph draw
// together into strands. Hierarchical edge bundling (Holten 2006) with cards, topics and groups of topics as the
// hierarchy: cheap enough to recompute on every frame.

export interface Point {
  x: number
  y: number
}

/** A piece of a curve: a quadratic Bézier curve from `from` past `control` to `to`. */
export interface Segment {
  from: Point
  control: Point
  to: Point
}

/** How strongly links run through the middles: 0 straight, 1 right through them. */
export const BUNDLE_STRENGTH = {
  /** between two topics: tight strands */
  between: 0.85,
  /** within a topic: a gentle bend toward its middle, so a topic's links do not all meet in one point */
  within: 0.4
}

/** The middle of each group of positioned nodes, by `key` (null: in no group). */
export function centres<N extends { x?: number; y?: number }>(nodes: readonly N[], key: (node: N) => number | null | undefined): Map<number, Point> {
  const sums = new Map<number, { x: number; y: number; n: number }>()
  for (const node of nodes) {
    const k = key(node)
    if (k == null || node.x === undefined || node.y === undefined) continue
    const s = sums.get(k) ?? { x: 0, y: 0, n: 0 }
    s.x += node.x
    s.y += node.y
    s.n++
    sums.set(k, s)
  }
  return new Map([...sums].map(([k, s]) => [k, { x: s.x / s.n, y: s.y / s.n }]))
}

/** The width of a strand of this many links, in screen pixels: about one link's line for one, up to 10. */
export const strandWidth = (links: number): number => Math.min(10, 0.6 + 0.9 * Math.sqrt(links))

const lerp = (a: Point, b: Point, t: number): Point => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })

/**
 * The curve of a link from `from` to `to` through these middles in order (its topics' and groups'), each pulled
 * toward the straight line by 1 - `strength`: a quadratic B-spline, which keeps close to the line between the middles,
 * so links through the same middles run together. Straight without middles.
 */
export function bundledPath(from: Point, to: Point, middles: readonly Point[], strength: number): Segment[] {
  const m = middles.length + 1
  const points = [from, ...middles.map((p, i) => lerp(lerp(from, to, (i + 1) / m), p, strength)), to]
  if (points.length === 2) return [{ from, control: lerp(from, to, 0.5), to }]
  const segments: Segment[] = []
  let start = from
  for (let i = 1; i < points.length - 2; i++) {
    const end = lerp(points[i], points[i + 1], 0.5)
    segments.push({ from: start, control: points[i], to: end })
    start = end
  }
  segments.push({ from: start, control: points[points.length - 2], to })
  return segments
}

/** The middles a link runs through: its ends' topics', and their groups' when the groups differ. */
export function linkMiddles(
  ends: { topic: number | null; group: number | null }[],
  topicMiddle: (topic: number) => Point | undefined,
  groupMiddle: (group: number) => Point | undefined
): Point[] {
  const [a, b] = ends
  const middles: (Point | undefined)[] = []
  if (a.topic !== null && a.topic === b.topic) return [topicMiddle(a.topic)].filter((p) => p !== undefined)
  if (a.topic !== null) middles.push(topicMiddle(a.topic))
  if (a.group !== null && b.group !== null && a.group !== b.group) middles.push(groupMiddle(a.group), groupMiddle(b.group))
  if (b.topic !== null) middles.push(topicMiddle(b.topic))
  return middles.filter((p) => p !== undefined)
}

/** A point on a path, for t from 0 to 1 (each segment an equal share). */
export function pathPoint(path: readonly Segment[], t: number): Point {
  const scaled = Math.min(path.length - 1e-9, Math.max(0, t * path.length))
  const { from, control, to } = path[Math.floor(scaled)]
  const s = scaled - Math.floor(scaled)
  const u = 1 - s
  return { x: u * u * from.x + 2 * u * s * control.x + s * s * to.x, y: u * u * from.y + 2 * u * s * control.y + s * s * to.y }
}
