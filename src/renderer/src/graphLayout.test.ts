import { describe, expect, it } from 'vitest'
import type { CardGraph } from '../../shared/api'
import { CARD_RADIUS, discPositions, groupOpenness, layoutCards, layoutGraph, LOOSE, makeRoom, openness, replaced, topicRadius } from './graphLayout'

/** A graph of `topics` topics with `size` cards each, every card linked to the next in its topic, plus links between topics and loose cards. */
function graph(topics: number, size: number, between: [number, number, number][] = [], loose = 0): CardGraph {
  const nodes: CardGraph['nodes'] = []
  const edges: CardGraph['edges'] = []
  const card = (topic: number, i: number): number => topic * 100 + i + 1
  for (let t = 0; t < topics; t++) {
    for (let i = 0; i < size; i++) {
      nodes.push({ kind: 'card', key: `card:${card(t, i)}`, id: card(t, i), deckId: 1, label: `card ${t}/${i}`, topic: t })
      if (i > 0) edges.push({ source: `card:${card(t, i - 1)}`, target: `card:${card(t, i)}`, similarity: 0.6 })
    }
  }
  // links between topics: [topic a, topic b, how many]
  for (const [a, b, count] of between) {
    for (let i = 0; i < count; i++) edges.push({ source: `card:${card(a, i % size)}`, target: `card:${card(b, i % size)}`, similarity: 0.3 })
  }
  for (let i = 0; i < loose; i++) nodes.push({ kind: 'card', key: `card:${90_000 + i}`, id: 90_000 + i, deckId: 1, label: 'alone', topic: null })
  return { nodes, edges, topics: Array.from({ length: topics }, (_, id) => ({ id, words: [`topic${id}`], size, group: null })), groups: [] }
}

describe('layoutGraph', () => {
  const g = graph(
    12,
    6,
    [
      [0, 1, 4],
      [1, 2, 3],
      [0, 2, 1],
      [5, 6, 2]
    ],
    5
  )
  const layout = layoutGraph(g)

  it('makes one disc per topic and one for the cards without a topic, sized by their cards', () => {
    expect(layout.discs.size).toBe(13)
    expect(layout.discs.get(0)!.nodes).toHaveLength(6)
    expect(layout.discs.get(0)!.r).toBe(topicRadius(6))
    expect(layout.discs.get(LOOSE)!.nodes).toHaveLength(5)
  })

  it('lays the discs out without overlaps', () => {
    const discs = [...layout.discs.values()]
    for (const [i, a] of discs.entries()) {
      for (const b of discs.slice(i + 1)) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(a.r + b.r - 1)
    }
  })

  it('splits the links into links within topics and one pair per two linked topics', () => {
    expect(layout.inner.get(0)).toHaveLength(5)
    expect(layout.pairs.map((p) => [p.a, p.b, p.edges.length])).toEqual([
      [0, 1, 4],
      [0, 2, 1],
      [1, 2, 3],
      [5, 6, 2]
    ])
  })

  it('puts linked topics nearer each other than unlinked ones', () => {
    const distance = (a: number, b: number): number => {
      const [p, q] = [layout.discs.get(a)!, layout.discs.get(b)!]
      return Math.hypot(p.x - q.x, p.y - q.y)
    }
    expect(distance(0, 1)).toBeLessThan(distance(0, 9))
    expect(distance(5, 6)).toBeLessThan(distance(5, 11))
  })

  it('gives the same layout for the same graph in any order', () => {
    const again = layoutGraph({ ...g, nodes: [...g.nodes].reverse(), edges: [...g.edges].reverse() })
    for (const [key, disc] of layout.discs) {
      expect(again.discs.get(key)!.x).toBeCloseTo(disc.x)
      expect(again.discs.get(key)!.y).toBeCloseTo(disc.y)
    }
  })
})

describe('layoutGraph from remembered places', () => {
  const g = graph(
    10,
    5,
    [
      [0, 1, 4],
      [1, 2, 3],
      [2, 3, 2],
      [3, 4, 2],
      [6, 7, 3]
    ],
    3
  )
  const first = layoutGraph(g)
  const remembered = discPositions(first)
  const moved = (a: { x: number; y: number }, b: { x: number; y: number }): number => Math.hypot(a.x - b.x, a.y - b.y)

  it('keeps the discs where they were', () => {
    const again = layoutGraph(g, remembered)
    for (const [key, disc] of first.discs) expect(moved(again.discs.get(key)!, disc)).toBeLessThan(5)
  })

  it('finds a place for a new topic without moving the others much, and without overlaps', () => {
    // topic 10, linked to topic 0
    const grown = graph(11, 5, [[0, 1, 4], [1, 2, 3], [2, 3, 2], [3, 4, 2], [6, 7, 3], [0, 10, 3]], 3)
    const again = layoutGraph(grown, remembered)
    const discs = [...again.discs.values()]
    for (const [i, a] of discs.entries()) {
      for (const b of discs.slice(i + 1)) expect(moved(a, b)).toBeGreaterThanOrEqual(a.r + b.r - 1)
    }
    const shifts = [...first.discs.keys()].map((key) => moved(again.discs.get(key)!, first.discs.get(key)!))
    expect(Math.max(...shifts)).toBeLessThan(first.discs.get(0)!.r)
  })

  it('lays out anew without remembered places, as the first time', () => {
    expect(discPositions(layoutGraph(g, {}))).toEqual(remembered)
  })

  it('arranges the topics otherwise for each variant (Rearrange), the same each time', () => {
    const one = discPositions(layoutGraph(g, {}, 1))
    expect(one).not.toEqual(remembered)
    expect(discPositions(layoutGraph(g, {}, 2))).not.toEqual(one)
    expect(discPositions(layoutGraph(g, {}, 1))).toEqual(one)
  })
})

describe('layoutCards', () => {
  const g = graph(2, 30, [], 40)
  const layout = layoutGraph(g)

  it('keeps every card inside its disc, for linked cards and for cards without links', () => {
    for (const key of [0, LOOSE]) {
      const disc = layout.discs.get(key)!
      const places = layoutCards(disc, layout.inner.get(key) ?? [])
      expect([...places.keys()]).toEqual(disc.nodes)
      for (const p of places.values()) expect(Math.hypot(p.x, p.y)).toBeLessThanOrEqual(disc.r - CARD_RADIUS)
    }
  })

  it('places linked cards nearer each other than cards far apart in the chain', () => {
    const disc = layout.discs.get(0)!
    const places = layoutCards(disc, layout.inner.get(0)!)
    const distance = (a: string, b: string): number => Math.hypot(places.get(a)!.x - places.get(b)!.x, places.get(a)!.y - places.get(b)!.y)
    expect(distance(disc.nodes[0], disc.nodes[1])).toBeLessThan(distance(disc.nodes[0], disc.nodes[20]))
  })
})

describe('openness', () => {
  it('is a disc when small on screen, its cards when large, and fades between', () => {
    const r = topicRadius(9)
    expect(openness(r, 0.2)).toBe(0)
    expect(openness(r, 5)).toBe(1)
    const half = openness(r, 1.45)
    expect(half).toBeGreaterThan(0)
    expect(half).toBeLessThan(1)
  })

  it('opens a big topic only once its cards are large enough to see', () => {
    const r = topicRadius(400)
    // the disc is large on screen, but its cards would be specks
    expect(r * 0.4).toBeGreaterThan(40)
    expect(openness(r, 0.4)).toBe(0)
  })
})

describe('groupOpenness', () => {
  // a group of radius 100 in a view of 1000 pixels: 10 % of it at zoom 1
  it('opens a group by its share of the view, not by pixels', () => {
    expect(groupOpenness(100, 1, 1000, 500)).toBe(groupOpenness(200, 1, 2000, 500))
  })

  it('opens the groups of a small graph early and those of a large one late', () => {
    expect(groupOpenness(100, 1, 1000, 20)).toBe(1)
    expect(groupOpenness(100, 1, 1000, 1000)).toBe(0)
    // in between, by the number of topics
    const middle = groupOpenness(100, 1.6, 1000, 95)
    expect(middle).toBeGreaterThan(0)
    expect(middle).toBeLessThan(1)
    expect(groupOpenness(100, 1.6, 1000, 60)).toBeGreaterThan(middle)
  })
})

describe('moving discs by hand', () => {
  const g = graph(
    12,
    6,
    [
      [0, 1, 4],
      [1, 2, 3],
      [5, 6, 2]
    ],
    5
  )

  it('keeps the strands\' boxes around the discs once they were moved', () => {
    const layout = layoutGraph(g)
    const disc = layout.discs.get(0)!
    disc.x += 500
    disc.y -= 300
    replaced(layout)
    for (const pair of layout.pairs) {
      for (const key of [pair.a, pair.b]) {
        const d = layout.discs.get(key)!
        expect(pair.box.left).toBeLessThanOrEqual(d.x)
        expect(pair.box.right).toBeGreaterThanOrEqual(d.x)
        expect(pair.box.top).toBeLessThanOrEqual(d.y)
        expect(pair.box.bottom).toBeGreaterThanOrEqual(d.y)
      }
    }
  })

  it('makes room for a disc put onto another: the moved one stays, the other gives way', () => {
    const layout = layoutGraph(g)
    const [moved, other] = [layout.discs.get(0)!, layout.discs.get(7)!]
    moved.x = other.x
    moved.y = other.y
    const put = { x: moved.x, y: moved.y }
    makeRoom(layout, [0])
    expect(moved).toMatchObject(put)
    const discs = [...layout.discs.values()]
    for (let i = 0; i < discs.length; i++) {
      for (let j = i + 1; j < discs.length; j++) {
        expect(Math.hypot(discs[i].x - discs[j].x, discs[i].y - discs[j].y)).toBeGreaterThan(discs[i].r + discs[j].r)
      }
    }
  })
})
