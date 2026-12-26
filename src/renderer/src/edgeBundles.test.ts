import { describe, expect, it } from 'vitest'
import { bundledPath, centres, linkMiddles, strandWidth, type Point, type Segment } from './edgeBundles'

const distanceToSegment = (p: Point, a: Point, b: Point): number => {
  const [dx, dy] = [b.x - a.x, b.y - a.y]
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)))
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy))
}

/** A point on a path, for t from 0 to 1 (each segment an equal share). */
function pathPoint(path: readonly Segment[], t: number): Point {
  const scaled = Math.min(path.length - 1e-9, Math.max(0, t * path.length))
  const { from, control, to } = path[Math.floor(scaled)]
  const s = scaled - Math.floor(scaled)
  const u = 1 - s
  return { x: u * u * from.x + 2 * u * s * control.x + s * s * to.x, y: u * u * from.y + 2 * u * s * control.y + s * s * to.y }
}

describe('centres', () => {
  it('gives the middle of each group, leaving out nodes without a group or position', () => {
    const middles = centres(
      [
        { x: 0, y: 0, topic: 1 },
        { x: 4, y: 2, topic: 1 },
        { x: 10, y: 10, topic: 2 },
        { x: 99, y: 99, topic: null },
        { topic: 2 }
      ],
      (n) => n.topic
    )
    expect(middles).toEqual(
      new Map([
        [1, { x: 2, y: 1 }],
        [2, { x: 10, y: 10 }]
      ])
    )
  })
})

describe('bundledPath', () => {
  const a = { x: 0, y: 0 }
  const b = { x: 300, y: 0 }

  it('is a straight line without middles, or at strength 0', () => {
    for (const path of [bundledPath(a, b, [], 0.85), bundledPath(a, b, [{ x: 50, y: 80 }, { x: 250, y: -80 }], 0)]) {
      for (const t of [0.25, 0.5, 0.75]) expect(pathPoint(path, t).y).toBeCloseTo(0)
    }
  })

  it('starts and ends at the cards', () => {
    const path = bundledPath(a, b, [{ x: 50, y: 80 }, { x: 150, y: 90 }, { x: 250, y: -80 }], 0.85)
    expect(pathPoint(path, 0)).toEqual(a)
    expect(pathPoint(path, 1).x).toBeCloseTo(b.x)
    expect(pathPoint(path, 1).y).toBeCloseTo(b.y)
  })

  it('draws links through the same middles together', () => {
    const middles = [
      { x: 0, y: 0 },
      { x: 300, y: 0 }
    ]
    // two parallel links between two topics, 80 apart: one above both middles, one below
    const one = bundledPath({ x: -20, y: 40 }, { x: 320, y: 40 }, middles, 0.85)
    const two = bundledPath({ x: -20, y: -40 }, { x: 320, y: -40 }, middles, 0.85)
    for (const t of [0.4, 0.5, 0.6]) {
      const [p, q] = [pathPoint(one, t), pathPoint(two, t)]
      expect(Math.hypot(p.x - q.x, p.y - q.y)).toBeLessThan(80 / 3)
      expect(distanceToSegment(p, middles[0], middles[1])).toBeLessThan(10)
    }
  })
})

describe('linkMiddles', () => {
  const topicMiddle = (topic: number): Point => ({ x: topic, y: 0 })
  const groupMiddle = (group: number): Point => ({ x: group, y: 1 })

  it('runs a link within a topic through its middle', () => {
    expect(linkMiddles([{ topic: 5, group: 1 }, { topic: 5, group: 1 }], topicMiddle, groupMiddle)).toEqual([{ x: 5, y: 0 }])
  })

  it('runs a link between topics of one group through both topics', () => {
    expect(linkMiddles([{ topic: 5, group: 1 }, { topic: 6, group: 1 }], topicMiddle, groupMiddle)).toEqual([
      { x: 5, y: 0 },
      { x: 6, y: 0 }
    ])
  })

  it('runs a link between groups through both topics and both groups', () => {
    expect(linkMiddles([{ topic: 5, group: 1 }, { topic: 6, group: 2 }], topicMiddle, groupMiddle)).toEqual([
      { x: 5, y: 0 },
      { x: 1, y: 1 },
      { x: 2, y: 1 },
      { x: 6, y: 0 }
    ])
  })

  it('leaves out the middles of an end without a topic', () => {
    expect(linkMiddles([{ topic: null, group: null }, { topic: 6, group: 2 }], topicMiddle, groupMiddle)).toEqual([{ x: 6, y: 0 }])
  })
})

describe('strandWidth', () => {
  it('makes strands with more links wider, up to a limit', () => {
    expect(strandWidth(1)).toBeCloseTo(1.5)
    expect(strandWidth(9)).toBeGreaterThan(strandWidth(4))
    expect(strandWidth(10_000)).toBe(10)
  })
})
