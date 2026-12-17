import { describe, expect, it } from 'vitest'
import type { CardGraph } from '../../shared/api'
import { keepTopicIds, memoryKey, readMemory } from '../graphMemory'

/** A graph whose topics hold these cards (topic ids 0, 1, … in this order), plus loose cards; `groups`: each topic's. */
function graph(topics: number[][], loose: number[] = [], groups: (number | null)[] = []): CardGraph {
  return {
    nodes: [
      ...topics.flatMap((cards, topic) => cards.map((id) => ({ kind: 'card' as const, key: `card:${id}`, id, deckId: 1, label: `card ${id}`, topic }))),
      ...loose.map((id) => ({ kind: 'card' as const, key: `card:${id}`, id, deckId: 1, label: `card ${id}`, topic: null }))
    ],
    edges: [],
    topics: topics.map((cards, id) => ({ id, words: [`t${id}`], size: cards.length, group: groups[id] ?? null })),
    groups: [...new Set(groups.filter((g) => g !== null))].map((id) => ({ id, words: [`g${id}`], size: 0, topics: 0 }))
  }
}

/** Each card's topic in the renamed graph. */
const topicsOf = (g: CardGraph): Record<number, number | null> => Object.fromEntries(g.nodes.filter((n) => n.kind === 'card').map((n) => [n.id, n.topic]))

describe('keepTopicIds', () => {
  it('keeps the ids the first time, and remembers each card\'s topic', () => {
    const first = keepTopicIds(graph([[1, 2, 3], [4, 5]], [6]), null)
    expect(first.graph.topics.map((t) => t.id)).toEqual([0, 1])
    expect(first.memory).toEqual({ topics: { 'card:1': 0, 'card:2': 0, 'card:3': 0, 'card:4': 1, 'card:5': 1 }, next: 2, positions: {} })
  })

  it('matches edited notes by path and moved notes by text', () => {
    const notes = (path: string, hash: string): CardGraph => ({
      ...graph([[1]]),
      nodes: [{ kind: 'note', key: `note:${path}`, path, name: path, label: path, hash, topic: 0 }]
    })
    const first = keepTopicIds(notes('a.md', 'original'), { topics: {}, next: 7, positions: {} })
    const edited = keepTopicIds(notes('a.md', 'edited'), readMemory(first.memory))
    expect(edited.memory.topics['note:a.md']).toBe(7)
    const moved = keepTopicIds(notes('Bio/b.md', 'edited'), readMemory(edited.memory))
    expect(moved.graph.nodes[0].topic).toBe(7)
  })

  it('gives a topic of mostly the same cards its old id, though it is now numbered otherwise', () => {
    const before = keepTopicIds(graph([[1, 2, 3], [4, 5]]), null).memory
    // the second topic grew and is now the largest, so it comes first
    const now = keepTopicIds(graph([[4, 5, 7, 8], [1, 2, 3]]), before)
    expect(topicsOf(now.graph)).toEqual({ 4: 1, 5: 1, 7: 1, 8: 1, 1: 0, 2: 0, 3: 0 })
    expect(now.graph.topics.map((t) => [t.id, t.size])).toEqual([
      [1, 4],
      [0, 3]
    ])
  })

  it('gives a new topic a new id, never one a gone topic had', () => {
    const before = keepTopicIds(graph([[1, 2], [3, 4], [5, 6]]), null).memory
    // topic 1 (cards 3, 4) is gone; cards 7 and 8 form a new one
    const now = keepTopicIds(graph([[1, 2], [5, 6], [7, 8]]), before)
    expect(topicsOf(now.graph)).toEqual({ 1: 0, 2: 0, 5: 2, 6: 2, 7: 3, 8: 3 })
    expect(now.memory.next).toBe(4)
  })

  it('keeps the id for the larger part when a topic splits', () => {
    const before = keepTopicIds(graph([[1, 2, 3, 4, 5, 6]]), null).memory
    const now = keepTopicIds(graph([[1, 2, 3, 4], [5, 6]]), before)
    expect(topicsOf(now.graph)).toEqual({ 1: 0, 2: 0, 3: 0, 4: 0, 5: 1, 6: 1 })
  })

  it('does not keep an id for a topic that has only a few of the old one\'s cards', () => {
    const before = keepTopicIds(graph([[1, 2, 3, 4, 5, 6]]), null).memory
    // card 1 joined cards that were in no topic before; the old topic's other cards are in none now
    const now = keepTopicIds(graph([[1, 7, 8, 9]], [2, 3, 4, 5, 6]), before)
    expect(now.graph.topics[0].id).toBe(1)
  })

  it('names each group by the lowest id of its topics', () => {
    const before = keepTopicIds(graph([[1, 2], [3, 4], [5, 6]]), null).memory
    // the same topics in another order, topics 1 and 2 (cards 3–6) now in group 0
    const now = keepTopicIds(graph([[5, 6], [3, 4], [1, 2]], [], [0, 0, null]), before)
    expect(now.graph.topics.map((t) => [t.id, t.group])).toEqual([
      [2, 1],
      [1, 1],
      [0, null]
    ])
    expect(now.graph.groups.map((g) => g.id)).toEqual([1])
  })

  it('drops the remembered places of topics that are gone, in every view', () => {
    const places = { 0: [5, 5], 1: [9, 9] } as Record<string, [number, number]>
    const before = { ...keepTopicIds(graph([[1, 2], [3, 4]]), null).memory, positions: { map: places, brain: { 1: [0.2, 0.4] as [number, number] } } }
    const now = keepTopicIds(graph([[1, 2]], [3, 4]), before)
    expect(now.memory.positions).toEqual({ map: { 0: [5, 5] }, brain: {} })
  })
})

describe('readMemory', () => {
  it('reads what is stored now as it is', () => {
    const memory = { topics: { 'card:1': 0 }, next: 1, positions: { map: { 0: [5, 5] }, brain: {} } }
    expect(readMemory(memory)).toEqual(memory)
    expect(readMemory({ topics: {}, next: 0, positions: {} })).toEqual({ topics: {}, next: 0, positions: {} })
  })

  it('reads the places an earlier version stored as the map\'s', () => {
    expect(readMemory({ topics: { 1: 0 }, next: 1, positions: { 0: [5, 5], 3: [1, 2] } })).toEqual({
      topics: { 'card:1': 0 },
      next: 1,
      positions: { map: { 0: [5, 5], 3: [1, 2] } }
    })
  })

  it('is null for what is no memory', () => {
    expect(readMemory(null)).toBeNull()
    expect(readMemory('x')).toBeNull()
    expect(readMemory({ positions: {} })).toBeNull()
  })
})

describe('where a graph is remembered', () => {
  it('keeps a space apart from its decks and from all decks, whatever order its decks come in', () => {
    expect(memoryKey(3, 'words')).toBe('3:words')
    expect(memoryKey(null, 'words')).toBe('all:words')
    expect(memoryKey([5, 2], 'words')).toBe(memoryKey([2, 5], 'words'))
    expect(memoryKey([2, 5], 'words')).not.toBe(memoryKey(2, 'words'))
  })
})
