import { describe, expect, it } from 'vitest'
import type { CardGraph, GraphPositions } from '../../../shared/api'
import { LOOSE, topicRadius } from '../graphLayout'
import { brainLayout, brainPositions, moveLobe, moveTopic, settleLobe, settleTopic, type BrainLayout } from './brainLayout'
import { contains, polygonArea } from './brainOutline'
import { inside } from './powerCells'

/** `groupSize` topics in a row form a group (0: no groups) and are linked; every `bridge`th group is linked to the next. */
function graph(topics: number, size: (topic: number) => number, groupSize = 0, loose = 0, bridge = 2): CardGraph {
  const nodes: CardGraph['nodes'] = []
  const edges: CardGraph['edges'] = []
  const card = (topic: number, i: number): number => topic * 1000 + i + 1
  for (let t = 0; t < topics; t++) {
    for (let i = 0; i < size(t); i++) {
      nodes.push({ kind: 'card', key: `card:${card(t, i)}`, id: card(t, i), deckId: 1, label: `card ${t}/${i}`, topic: t })
      if (i > 0) edges.push({ source: `card:${card(t, i - 1)}`, target: `card:${card(t, i)}`, similarity: 0.6 })
    }
  }
  const groupOf = (t: number): number | null => (groupSize && Math.floor(t / groupSize) * groupSize + groupSize <= topics ? Math.floor(t / groupSize) : null)
  for (let t = 0; t + 1 < topics; t++) {
    const [a, b] = [groupOf(t), groupOf(t + 1)]
    if (a !== null && (a === b || (b !== null && a % bridge === 0))) edges.push({ source: `card:${card(t, 0)}`, target: `card:${card(t + 1, 0)}`, similarity: 0.3 })
  }
  for (let i = 0; i < loose; i++) nodes.push({ kind: 'card', key: `card:${9_000_000 + i}`, id: 9_000_000 + i, deckId: 1, label: 'alone', topic: null })
  const groups = [...new Set(Array.from({ length: topics }, (_, t) => groupOf(t)).filter((g): g is number => g !== null))]
  return {
    nodes,
    edges,
    topics: Array.from({ length: topics }, (_, id) => ({ id, words: [`topic${id}`], size: size(id), group: groupOf(id) })),
    groups: groups.map((id) => ({ id, words: [`group${id}`], size: 0, topics: groupSize }))
  }
}

function check(layout: BrainLayout, tolerance = 1.5): void {
  const discs = [...layout.discs.values()].filter((d) => d.key !== LOOSE)
  for (const disc of discs) {
    for (let k = 0; k < 8; k++) {
      const angle = (k / 8) * 2 * Math.PI
      const [x, y] = [disc.x + (disc.r - tolerance) * Math.cos(angle), disc.y + (disc.r - tolerance) * Math.sin(angle)]
      expect(contains(layout.parts.cerebrum, x, y), `topic ${disc.key} in the cerebrum`).toBe(true)
      expect(inside(layout.cells.get(disc.key)!, x, y), `topic ${disc.key} in its cell`).toBe(true)
      expect(inside(layout.lobes[layout.lobeOf.get(disc.key)!].cell, x, y), `topic ${disc.key} in its lobe`).toBe(true)
    }
  }
  // with room between them that grows with their size
  for (let i = 0; i < discs.length; i++) {
    for (let j = i + 1; j < discs.length; j++) {
      expect(Math.hypot(discs[i].x - discs[j].x, discs[i].y - discs[j].y), `topics ${discs[i].key} and ${discs[j].key} apart`).toBeGreaterThan(
        1.5 * (discs[i].r + discs[j].r) - tolerance
      )
    }
  }
  const loose = layout.discs.get(LOOSE)
  if (loose) {
    for (let k = 0; k < 8; k++) {
      const angle = (k / 8) * 2 * Math.PI
      expect(contains(layout.parts.cerebellum, loose.x + loose.r * Math.cos(angle), loose.y + loose.r * Math.sin(angle))).toBe(true)
    }
  }
}

const sizes = (t: number): number => 3 + ((t * 7) % 23)

/** Where the topics lay, each lobe's topics `factor` times as far from their middle. */
function spreadBy(layout: BrainLayout, factor: number): GraphPositions {
  const places = brainPositions(layout)
  return Object.fromEntries(
    layout.lobes.flatMap((lobe) => {
      const [x, y] = [0, 1].map((i) => lobe.topics.reduce((sum, key) => sum + places[key][i], 0) / lobe.topics.length)
      return lobe.topics.map((key) => [key, [x + (places[key][0] - x) * factor, y + (places[key][1] - y) * factor] as [number, number]])
    })
  )
}

describe('brainLayout', () => {
  const g = graph(40, sizes, 4, 12)
  const layout = brainLayout(g)

  it('makes a disc per topic as large as in the map, a lobe per group and per topic in none, and the cerebellum of the loose cards', () => {
    expect(layout.discs.size).toBe(41)
    for (const disc of layout.discs.values()) expect(disc.r).toBe(topicRadius(disc.nodes.length))
    expect(layout.lobes).toHaveLength(10)
    expect(layout.lobes.every((lobe) => lobe.topics.length === 4)).toBe(true)
    expect(layout.discs.get(LOOSE)!.nodes).toHaveLength(12)
    expect(layout.groups.size).toBe(10)
    check(layout)
  })

  it('divides the whole cerebrum among the lobes, and each lobe among its topics', () => {
    const box = { left: Math.min(...layout.parts.cerebrum.map((p) => p.x)), right: Math.max(...layout.parts.cerebrum.map((p) => p.x)), top: Math.min(...layout.parts.cerebrum.map((p) => p.y)), bottom: Math.max(...layout.parts.cerebrum.map((p) => p.y)) }
    let inCerebrum = 0
    for (let i = 0; i < 40; i++) {
      for (let j = 0; j < 40; j++) {
        const [x, y] = [box.left + ((i + 0.5) / 40) * (box.right - box.left), box.top + ((j + 0.5) / 40) * (box.bottom - box.top)]
        if (!contains(layout.parts.cerebrum, x, y)) continue
        inCerebrum++
        const lobes = layout.lobes.filter((lobe) => inside(lobe.cell, x, y))
        expect(lobes.length).toBeGreaterThanOrEqual(1)
        expect(lobes.length).toBeLessThanOrEqual(2)
        expect(lobes[0].topics.filter((key) => inside(layout.cells.get(key)!, x, y)).length).toBeGreaterThanOrEqual(1)
      }
    }
    expect(inCerebrum).toBeGreaterThan(600)
    for (const lobe of layout.lobes) {
      expect(lobe.topics.reduce((sum, key) => sum + polygonArea(layout.cells.get(key)!), 0)).toBeCloseTo(polygonArea(lobe.cell), 3)
    }
  })

  it('is the same for the same graph, whatever the order of its cards and links', () => {
    const shuffled = { ...g, nodes: [...g.nodes].reverse(), edges: [...g.edges].reverse(), topics: [...g.topics].reverse() }
    expect(brainPositions(brainLayout(shuffled))).toEqual(brainPositions(layout))
  })

  it('keeps the topics where they lay last time, in a brain as large', () => {
    const large = graph(1200, sizes, 5, 400, 3)
    for (const [shown, before] of [[g, layout], [large, brainLayout(large)]] as const) {
      const again = brainLayout(shown, brainPositions(before))
      expect(again.scale).toBe(before.scale)
      expect(brainPositions(again)).toEqual(brainPositions(before))
    }
  })

  it('lays out anew, about where they were, lobes remembered with less room than they keep now, and does not grow for them', () => {
    const again = brainLayout(g, spreadBy(layout, 0.5))
    check(again)
    expect(again.scale).toBeLessThanOrEqual(layout.scale)
    const moved = again.lobes.map((lobe, i) => Math.hypot(lobe.x / again.scale - layout.lobes[i].x / layout.scale, lobe.y / again.scale - layout.lobes[i].y / layout.scale))
    // in outline units: the brain is about 100 wide
    expect(moved.sort((a, b) => a - b)[Math.floor(moved.length / 2)]).toBeLessThan(6)
  })

  it('lays out anew lobes whose topics were remembered far apart, as when they were in other lobes before', () => {
    const again = brainLayout(g, spreadBy(layout, 4))
    check(again)
    expect(again.scale).toBeLessThan(1.3 * layout.scale)
  })

  it('finds a new topic and a new group a place among the remembered ones, which stay about where they were', () => {
    const before = brainPositions(layout)
    const grown = graph(44, sizes, 4, 12)
    const again = brainLayout(grown, before)
    check(again)
    expect(again.discs.size).toBe(45)
    const now = brainPositions(again)
    const moved = Object.keys(before).map((key) => Math.hypot(now[key][0] - before[key][0], now[key][1] - before[key][1]))
    // in outline units: the brain is about 100 wide
    expect(moved.sort((a, b) => a - b)[Math.floor(moved.length / 2)]).toBeLessThan(6)
  })

  it('gives another arrangement for another variant, the same each time', () => {
    const one = brainPositions(brainLayout(g, {}, 1))
    expect(one).not.toEqual(brainPositions(layout))
    expect(brainPositions(brainLayout(g, {}, 1))).toEqual(one)
    check(brainLayout(g, {}, 1))
  })

  it('remembers places in the outline\'s units, without the loose cards', () => {
    const places = brainPositions(layout)
    expect(Object.keys(places)).toHaveLength(40)
    for (const [x, y] of Object.values(places)) {
      expect(x).toBeGreaterThan(0)
      expect(x).toBeLessThan(100)
      expect(y).toBeGreaterThan(0)
      expect(y).toBeLessThan(88)
    }
  })

  it('lays out a single topic, topics in no group, only loose cards, and nothing', () => {
    const single = brainLayout(graph(1, () => 5))
    check(single)
    expect(single.lobes).toHaveLength(1)
    expect(single.parts.cerebrum.every((p) => inside(single.lobes[0].cell, p.x, p.y))).toBe(true)

    const ungrouped = brainLayout(graph(9, sizes))
    check(ungrouped)
    expect(ungrouped.lobes).toHaveLength(9)
    expect(ungrouped.groups.size).toBe(0)

    const onlyLoose = brainLayout(graph(0, sizes, 0, 300))
    check(onlyLoose)
    expect(onlyLoose.lobes).toHaveLength(0)
    expect(onlyLoose.discs.size).toBe(1)

    const nothing = brainLayout({ nodes: [], edges: [], topics: [], groups: [] })
    expect(nothing.discs.size).toBe(0)
    expect(nothing.parts.cerebrum.length).toBeGreaterThan(8)
  })

  it('holds one very large topic among small ones, and many loose cards beside few topics', () => {
    check(brainLayout(graph(12, (t) => (t === 0 ? 400 : 4), 3)))
    const mostlyLoose = brainLayout(graph(3, () => 4, 0, 2000))
    check(mostlyLoose)
    // the cerebellum grows only so far: the brain grows with it
    const width = (polygon: { x: number }[]): number => Math.max(...polygon.map((p) => p.x)) - Math.min(...polygon.map((p) => p.x))
    expect(width(mostlyLoose.parts.cerebellum)).toBeLessThan(width(mostlyLoose.parts.cerebrum))
  })

  it('lays out a thousand topics', () => {
    const large = brainLayout(graph(1200, sizes, 5, 400, 3))
    expect(large.discs.size).toBe(1201)
    check(large, 3)
  })
})

describe('moving by hand', () => {
  it('moves a lobe with its topics, keeps it in the cerebrum, and lets the others make room', () => {
    const layout = brainLayout(graph(40, sizes, 4, 12))
    const [lobe, other] = [layout.lobes[0], layout.lobes[5]]
    const before = lobe.topics.map((key) => ({ x: layout.discs.get(key)!.x - lobe.x, y: layout.discs.get(key)!.y - lobe.y }))
    // onto another lobe (as far as it stays inside the brain there)
    moveLobe(layout, 0, { x: other.x, y: other.y })
    expect(Math.hypot(lobe.x - other.x, lobe.y - other.y)).toBeLessThan(lobe.r)
    lobe.topics.forEach((key, i) => {
      expect(layout.discs.get(key)!.x - lobe.x).toBeCloseTo(before[i].x)
      expect(layout.discs.get(key)!.y - lobe.y).toBeCloseTo(before[i].y)
    })
    const put = { x: lobe.x, y: lobe.y }
    settleLobe(layout, 0)
    expect(lobe.x).toBeCloseTo(put.x)
    expect(lobe.y).toBeCloseTo(put.y)
    expect(Math.hypot(lobe.x - other.x, lobe.y - other.y)).toBeGreaterThan(lobe.r + other.r - 1.5)
    check(layout, 2)

    moveLobe(layout, 0, { x: -5000, y: -5000 })
    settleLobe(layout, 0)
    check(layout, 2)
  })

  it('moves a topic within its lobe, and lets the lobe\'s other topics make room', () => {
    const layout = brainLayout(graph(40, sizes, 4, 12))
    const lobe = layout.lobes[2]
    const [key, onto] = [lobe.topics[0], lobe.topics[1]]
    const places = new Map([...layout.discs.values()].map((d) => [d.key, { x: d.x, y: d.y }]))
    moveTopic(layout, key, layout.discs.get(onto)!)
    settleTopic(layout, key)
    check(layout, 2)
    for (const disc of layout.discs.values()) {
      if (!lobe.topics.includes(disc.key)) expect(disc).toMatchObject(places.get(disc.key)!)
    }
    moveTopic(layout, key, { x: lobe.x + 10_000, y: lobe.y })
    settleTopic(layout, key)
    const disc = layout.discs.get(key)!
    expect(Math.hypot(disc.x - lobe.x, disc.y - lobe.y) + disc.r).toBeLessThanOrEqual(lobe.r)
    check(layout, 2)
  })

  it('remembers the places it was moved to', () => {
    const g = graph(40, sizes, 4, 12)
    const layout = brainLayout(g)
    moveLobe(layout, 0, { x: layout.lobes[7].x, y: layout.lobes[7].y })
    settleLobe(layout, 0)
    const moved = brainPositions(layout)
    const again = brainPositions(brainLayout(g, moved))
    // in outline units: the brain is about 100 wide
    for (const key of Object.keys(moved)) expect(Math.hypot(again[key][0] - moved[key][0], again[key][1] - moved[key][1]), `topic ${key}`).toBeLessThan(4)
  })
})
