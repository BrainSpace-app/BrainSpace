import { describe, expect, it } from 'vitest'
import type { CardGraph } from '../../../shared/api'
import { LOOSE } from '../graphLayout'
import { brainLayout } from './brainLayout'
import { brainScene, brainTopicColor, lobeColors } from './brainScene'
import type { DeckLook } from './scene'

/**
 * `groups` groups of three linked topics of five linked cards each, plus `single` topics in no group and two loose cards;
 * a topic's cards are in deck `deckOf(topic)`.
 */
function graph(groups: number, single = 1, deckOf: (topic: number) => number = () => 1): CardGraph {
  const nodes: CardGraph['nodes'] = []
  const edges: CardGraph['edges'] = []
  const topics: CardGraph['topics'] = []
  const count = groups * 3 + single
  for (let topic = 0; topic < count; topic++) {
    for (let i = 0; i < 5; i++) {
      nodes.push({ kind: 'card', key: `card:${topic * 100 + i + 1}`, id: topic * 100 + i + 1, deckId: deckOf(topic), label: `card ${topic}/${i}`, topic })
      if (i > 0) edges.push({ source: `card:${topic * 100 + i}`, target: `card:${topic * 100 + i + 1}`, similarity: 0.6 })
    }
    const group = topic < groups * 3 ? Math.floor(topic / 3) : null
    topics.push({ id: topic, words: [`word${topic}`, 'more'], size: 5, group })
    if (group !== null && topic % 3 > 0) edges.push({ source: `card:${(topic - 1) * 100 + 1}`, target: `card:${topic * 100 + 1}`, similarity: 0.3 })
  }
  nodes.push({ kind: 'card', key: 'card:90001', id: 90_001, deckId: 1, label: 'alone', topic: null }, { kind: 'card', key: 'card:90002', id: 90_002, deckId: 1, label: '', topic: null })
  return {
    nodes,
    edges,
    topics,
    groups: Array.from({ length: groups }, (_, id) => ({ id, words: [`group${id}`], size: 15, topics: 3 }))
  }
}

describe('brainScene', () => {
  const g = graph(3)
  const layout = brainLayout(g)
  const scene = brainScene(layout, g)
  const disc = layout.discs.get(0)!
  const far = { x: 0, y: 0, k: 0.02 }
  const close = { x: 0, y: 0, k: 8 }

  it('spans the whole brain', () => {
    for (const part of Object.values(layout.parts)) {
      for (const p of part) {
        expect(p.x).toBeGreaterThanOrEqual(scene.bounds.left)
        expect(p.x).toBeLessThanOrEqual(scene.bounds.right)
        expect(p.y).toBeGreaterThanOrEqual(scene.bounds.top)
        expect(p.y).toBeLessThanOrEqual(scene.bounds.bottom)
      }
    }
  })

  it('finds a lobe far out, its topic nearer, and a card once the topic is open', () => {
    expect(scene.hit(disc, far, 600)).toEqual({ kind: 'group', id: 0 })
    // the group open, the topic not yet
    expect(scene.hit(disc, { x: 0, y: 0, k: 1 }, 200)).toEqual({ kind: 'topic', key: 0 })
    const found = Array.from({ length: 400 }, (_, i) => i).flatMap((i) => {
      const at = { x: disc.x - disc.r + (2 * disc.r * (i % 20)) / 19, y: disc.y - disc.r + (2 * disc.r * Math.floor(i / 20)) / 19 }
      if (Math.hypot(at.x - disc.x, at.y - disc.y) > disc.r - 1) return []
      const under = scene.hit(at, close, 600)
      return under ? [under] : []
    })
    const cards = new Set(disc.nodes)
    expect(found.some((under) => under.kind === 'card')).toBe(true)
    // between its cards it is still the topic, never another one
    for (const under of found) expect(under.kind === 'card' ? cards.has(`card:${under.id}`) : under.kind === 'topic' && under.key === 0).toBe(true)
  })

  it('finds every point of the cerebrum in a lobe, the loose cards in the cerebellum, and nothing outside the brain', () => {
    const single = layout.discs.get(9)!
    expect(scene.hit(single, far, 600)).toEqual({ kind: 'topic', key: 9 })
    const loose = layout.discs.get(LOOSE)!
    expect(scene.hit({ x: loose.x, y: loose.y + loose.r + 1 }, far, 600)).toEqual({ kind: 'topic', key: LOOSE })
    expect(scene.hit({ x: scene.bounds.left - 5, y: scene.bounds.top - 5 }, far, 600)).toBeNull()
    expect(scene.hit({ x: scene.bounds.right + 5, y: disc.y }, close, 600)).toBeNull()
  })

  it('opens a note by path and shows its name when hovered', () => {
    const note = { kind: 'note', path: 'Bio/Cells.md', name: 'Cells', key: 'note:Bio/Cells.md', label: '', hash: 'abc', topic: null } as const
    const mixed = { ...g, nodes: [...g.nodes.filter((n) => n.topic !== null), note] }
    const places = brainLayout(mixed)
    const view = brainScene(places, mixed, { bundled: () => true, strengths: () => null })
    const hit = view.hit(places.discs.get(LOOSE)!, { ...close, k: 20 }, 600)
    expect(hit).toEqual({ kind: 'note', path: note.path })
    expect(view.describe(hit!)).toBe('Cells')
    expect(view.describe({ kind: 'topic', key: LOOSE })).toContain('0 cards · 1 note')
    expect(view.target(hit!)).toBeNull()
  })

  it('describes what is under the pointer', () => {
    expect(scene.describe({ kind: 'card', id: 1 })).toBe('card 0/0')
    expect(scene.describe({ kind: 'card', id: 90_002 })).toBe('Card')
    expect(scene.describe({ kind: 'topic', key: 0 })).toBe('word0, more · 5 cards')
    expect(scene.describe({ kind: 'topic', key: LOOSE })).toBe('Cards like no other card · 2 cards')
    expect(scene.describe({ kind: 'group', id: 1 })).toBe('group1 · 3 topics · 15 cards')
  })

  it('glides to a topic or a lobe, and opens a card instead', () => {
    expect(scene.target({ kind: 'card', id: 1 })).toBeNull()
    expect(scene.target({ kind: 'topic', key: 0 })).toMatchObject({ x: disc.x, y: disc.y, r: disc.r })
    const area = layout.groups.get(0)!
    expect(scene.target({ kind: 'group', id: 0 })).toEqual({ x: area.x, y: area.y, r: area.r, most: 4 })
  })
})

describe('lobeColors', () => {
  it('gives each of a few lobes a region of its own', () => {
    const layout = brainLayout(graph(3))
    const regions = lobeColors(layout).map((c) => c.region)
    expect(regions).toHaveLength(4)
    expect(new Set(regions).size).toBe(4)
  })

  it('colors many lobes by the region they lie in: neighbours alike, the front unlike the back', () => {
    const layout = brainLayout(graph(14, 6))
    const colors = lobeColors(layout)
    expect(new Set(colors.map((c) => c.region)).size).toBeGreaterThanOrEqual(4)
    const byX = layout.lobes.map((lobe, i) => ({ x: lobe.x, region: colors[i].region })).sort((a, b) => a.x - b.x)
    expect(byX[0].region).not.toBe(byX[byX.length - 1].region)
    expect(lobeColors(layout)).toEqual(colors)
  })

  it('gives a topic the color of its lobe, and the loose cards their own', () => {
    const g3 = graph(3)
    const layout = brainLayout(g3)
    const colors = lobeColors(layout)
    expect(brainTopicColor(layout, colors, 0)).toBe(brainTopicColor(layout, colors, 1))
    expect(brainTopicColor(layout, colors, 0)).not.toBe(brainTopicColor(layout, colors, 3))
    expect(brainTopicColor(layout, colors, 0)).toMatch(/^hsl\(calc\(var\(--brain-hue-\d, \d+\) \+ -?\d+\) /)
    expect(brainTopicColor(layout, colors, null)).toContain('--brain-loose-neuron')
    expect(brainScene(layout, g3).topicColor(0)).toBe(brainTopicColor(layout, colors, 0))
  })

  // decks 1 and 2 under deck 10, with hues 100 and 200
  const look = (shown: number | null): DeckLook => ({ shown, hue: (deck) => (deck === 2 ? 200 : 100), under: (deck) => (shown === null ? 10 : deck) })
  const turn = (a: number, b: number): number => Math.abs(((a - b + 540) % 360) - 180)

  it('colors one deck\'s brain in hues around its own, a region apart from the next', () => {
    const layout = brainLayout(graph(3))
    const colors = lobeColors(layout, look(1), graph(3).nodes)
    for (const color of colors) expect(turn(color.hue!, 100)).toBeLessThanOrEqual(55)
    expect(new Set(colors.map((c) => Math.round(c.hue!))).size).toBe(4)
    expect(brainTopicColor(layout, colors, 0)).toMatch(/^hsl\(\d+ var\(--brain-neuron-s/)
  })

  it('colors the lobes of several subdecks each near the hue of the subdeck holding most of its cards', () => {
    const twoDecks = graph(4, 0, (topic) => (topic < 6 ? 1 : 2))
    const layout = brainLayout(twoDecks)
    const colors = lobeColors(layout, look(10), twoDecks.nodes)
    layout.lobes.forEach((lobe, i) => expect(turn(colors[i].hue!, lobe.topics[0] < 6 ? 100 : 200)).toBeLessThanOrEqual(20))
    // all decks: both under deck 10, one deck again
    expect(lobeColors(layout, look(null), twoDecks.nodes).every((c) => turn(c.hue!, 100) <= 55)).toBe(true)
  })
})
