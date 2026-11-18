import { describe, expect, it } from 'vitest'
import { leiden, modularity } from '../leiden'

type Edge = [number, number, number]

/** `count` cliques of `size` nodes, each linked to the next by one weak link (a ring). */
function ringOfCliques(count: number, size: number): Edge[] {
  const edges: Edge[] = []
  for (let c = 0; c < count; c++) {
    for (let i = 0; i < size; i++) for (let j = i + 1; j < size; j++) edges.push([c * size + i, c * size + j, 1])
    edges.push([c * size, ((c + 1) % count) * size + 1, 0.2])
  }
  return edges
}

/** A random graph that is the same each time: `groups` dense groups with some links between them. */
function randomGraph(n: number, groups: number, seed = 1): Edge[] {
  let s = seed
  const random = (): number => (s = (s * 16807) % 2147483647) / 2147483647
  const edges: Edge[] = []
  for (let a = 0; a < n; a++) {
    for (let b = a + 1; b < n; b++) {
      const same = a % groups === b % groups
      if (random() < (same ? 0.3 : 0.02)) edges.push([a, b, 0.2 + random()])
    }
  }
  return edges
}

/** Whether every community's nodes are connected among themselves. */
function connected(n: number, edges: Edge[], community: Int32Array): boolean {
  const links: number[][] = Array.from({ length: n }, () => [])
  for (const [a, b] of edges) {
    if (community[a] !== community[b]) continue
    links[a].push(b)
    links[b].push(a)
  }
  const seen = new Set<number>()
  const reached = new Set<number>()
  for (let v = 0; v < n; v++) {
    if (seen.has(community[v])) {
      if (!reached.has(v)) return false
      continue
    }
    seen.add(community[v])
    const stack = [v]
    reached.add(v)
    while (stack.length) {
      for (const u of links[stack.pop()!]) {
        if (reached.has(u)) continue
        stack.push(u)
        reached.add(u)
      }
    }
  }
  return true
}

describe('leiden', () => {
  it('finds the cliques of a ring of cliques', () => {
    const community = leiden(30, ringOfCliques(6, 5))
    for (let c = 0; c < 6; c++) expect(new Set(community.slice(c * 5, c * 5 + 5)).size).toBe(1)
    expect(new Set(community).size).toBe(6)
  })

  it('numbers the communities in node order, and leaves nodes without links alone', () => {
    const community = leiden(5, [
      [3, 4, 1],
      [0, 1, 1]
    ])
    expect([...community]).toEqual([0, 0, 1, 2, 2])
  })

  it('gives the same communities for the links in any order', () => {
    const edges = randomGraph(120, 5)
    expect(leiden(120, [...edges].reverse())).toEqual(leiden(120, edges))
  })

  it('finds the planted groups of a random graph, each connected, with high modularity', () => {
    const edges = randomGraph(150, 5)
    const community = leiden(150, edges)
    expect(new Set(community).size).toBe(5)
    for (let v = 0; v < 150; v++) expect(community[v]).toBe(community[v % 5])
    expect(connected(150, edges, community)).toBe(true)
    const planted = Int32Array.from({ length: 150 }, (_, v) => v % 5)
    expect(modularity(150, edges, community)).toBeGreaterThanOrEqual(modularity(150, edges, planted) - 1e-9)
  })

  it('makes more, smaller communities at a higher resolution', () => {
    const edges = randomGraph(150, 5)
    const coarse = new Set(leiden(150, edges, { kind: 'modularity', resolution: 0.3 })).size
    const fine = new Set(leiden(150, edges, { kind: 'modularity', resolution: 4 })).size
    expect(coarse).toBeLessThan(5)
    expect(fine).toBeGreaterThan(5)
  })

  it('keeps every community connected also when it splits them finely', () => {
    const edges = randomGraph(200, 4, 9)
    expect(connected(200, edges, leiden(200, edges, { kind: 'modularity', resolution: 3 }))).toBe(true)
    expect(connected(200, edges, leiden(200, edges, { kind: 'cpm', resolution: 0.3 }))).toBe(true)
  })
})
