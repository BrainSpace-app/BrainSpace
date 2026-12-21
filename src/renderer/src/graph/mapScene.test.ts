import { describe, expect, it } from 'vitest'
import type { CardGraph } from '../../../shared/api'
import { layoutGraph, LOOSE } from '../graphLayout'
import { mapScene } from './mapScene'

/** Two topics of five linked cards each, linked to each other and in one group, plus two cards like no other. */
function graph(): CardGraph {
  const nodes: CardGraph['nodes'] = []
  const edges: CardGraph['edges'] = []
  for (const topic of [0, 1]) {
    for (let i = 0; i < 5; i++) {
      nodes.push({ kind: 'card', key: `card:${topic * 100 + i + 1}`, id: topic * 100 + i + 1, deckId: 1, label: `card ${topic}/${i}`, topic })
      if (i > 0) edges.push({ source: `card:${topic * 100 + i}`, target: `card:${topic * 100 + i + 1}`, similarity: 0.6 })
    }
  }
  edges.push({ source: 'card:1', target: 'card:101', similarity: 0.3 })
  nodes.push({ kind: 'card', key: 'card:900', id: 900, deckId: 1, label: '', topic: null }, { kind: 'card', key: 'card:901', id: 901, deckId: 1, label: 'alone', topic: null })
  return {
    nodes,
    edges,
    topics: [
      { id: 0, words: ['alpha', 'beta', 'gamma'], size: 5, group: 7 },
      { id: 1, words: ['delta', 'epsilon'], size: 5, group: 7 }
    ],
    groups: [{ id: 7, words: ['greek', 'letters'], size: 10, topics: 2 }]
  }
}

describe('mapScene', () => {
  const g = graph()
  const layout = layoutGraph(g)
  const scene = mapScene(layout, g, { bundled: () => true, strengths: () => null })
  const disc = layout.discs.get(0)!
  const far = { x: 0, y: 0, k: 0.05 }
  const near = { x: 0, y: 0, k: 1 }
  const close = { x: 0, y: 0, k: 8 }

  it('spans all discs', () => {
    for (const d of layout.discs.values()) {
      expect(scene.bounds.left).toBeLessThanOrEqual(d.x - d.r)
      expect(scene.bounds.right).toBeGreaterThanOrEqual(d.x + d.r)
      expect(scene.bounds.top).toBeLessThanOrEqual(d.y - d.r)
      expect(scene.bounds.bottom).toBeGreaterThanOrEqual(d.y + d.r)
    }
  })

  it('finds the group far out, the topic nearer, and a card once the topic is open', () => {
    expect(scene.hit({ x: disc.x + disc.r + 5, y: disc.y }, far, 600)).toEqual({ kind: 'topic', key: 0 })
    expect(scene.hit(disc, near, 600)).toEqual({ kind: 'topic', key: 0 })
    // a large view keeps the group small in it, so the room beside the disc is the group's
    expect(scene.hit({ x: disc.x + disc.r + 5, y: disc.y }, near, 20_000)).toEqual({ kind: 'group', id: 7 })
    const cards = new Set(disc.nodes)
    const found = Array.from({ length: 400 }, (_, i) => i).flatMap((i) => {
      const under = scene.hit({ x: disc.x - disc.r + (2 * disc.r * (i % 20)) / 19, y: disc.y - disc.r + (2 * disc.r * Math.floor(i / 20)) / 19 }, close, 600)
      return under ? [under] : []
    })
    expect(found.length).toBeGreaterThan(0)
    for (const under of found) expect(under.kind === 'card' && cards.has(`card:${under.id}`)).toBe(true)
    expect(scene.hit({ x: disc.x + disc.r + 5, y: disc.y }, close, 600)).toBeNull()
  })

  it('finds nothing far from everything', () => {
    expect(scene.hit({ x: scene.bounds.right + 500, y: scene.bounds.bottom + 500 }, near, 600)).toBeNull()
  })

  it('opens a note by path and shows its name when hovered', () => {
    const note = { kind: 'note', path: 'Bio/Cells.md', name: 'Cells', key: 'note:Bio/Cells.md', label: '', hash: 'abc', topic: null } as const
    const mixed = { ...g, nodes: [...g.nodes.filter((n) => n.topic !== null), note] }
    const places = layoutGraph(mixed)
    const view = mapScene(places, mixed, { bundled: () => true, strengths: () => null })
    const hit = view.hit(places.discs.get(LOOSE)!, { ...close, k: 20 }, 600)
    expect(hit).toEqual({ kind: 'note', path: note.path })
    expect(view.describe(hit!)).toBe('Cells')
    expect(view.describe({ kind: 'topic', key: LOOSE })).toContain('0 cards · 1 note')
    expect(view.target(hit!)).toBeNull()
  })

  it('describes what is under the pointer', () => {
    expect(scene.describe({ kind: 'card', id: 1 })).toBe('card 0/0')
    expect(scene.describe({ kind: 'card', id: 900 })).toBe('Card')
    expect(scene.describe({ kind: 'topic', key: 0 })).toBe('alpha, beta, gamma · 5 cards')
    expect(scene.describe({ kind: 'topic', key: LOOSE })).toBe('Cards like no other card · 2 cards')
    expect(scene.describe({ kind: 'group', id: 7 })).toBe('greek, letters · 2 topics · 10 cards')
  })

  it('glides to a topic or a group, and opens a card instead', () => {
    expect(scene.target({ kind: 'card', id: 1 })).toBeNull()
    expect(scene.target({ kind: 'topic', key: 0 })).toEqual({ x: disc.x, y: disc.y, r: disc.r, most: Math.max(2, 45 / disc.r) })
    const area = layout.groups.get(7)!
    expect(scene.target({ kind: 'group', id: 7 })).toEqual({ x: area.x, y: area.y, r: area.r, most: 4 })
    expect(scene.target({ kind: 'topic', key: 12345 })).toBeNull()
  })
})
