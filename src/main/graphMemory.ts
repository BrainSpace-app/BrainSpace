import type { CardGraph, GraphPlaces } from '../shared/api'

export interface GraphMemory {
  /** Note paths survive edits. Text hashes survive moves and renames. */
  topics: Record<string, number>
  /** the id for the next new topic: ids are not used twice, so a new topic does not take a gone one's color */
  next: number
  /** view id → topic id → place */
  positions: GraphPlaces
}

/** Places stored before each view had its own are this view's. */
const FIRST_VIEW = 'map'

/** letters only: it is a key of what is stored */
export const isViewId = (view: unknown): view is string => typeof view === 'string' && /^[a-z][a-zA-Z]*$/.test(view)

/** An earlier version stored one view's places only (topic id → place). */
export function readMemory(stored: unknown): GraphMemory | null {
  if (typeof stored !== 'object' || stored === null) return null
  const { topics, next, positions } = stored as Partial<GraphMemory>
  if (typeof topics !== 'object' || topics === null || typeof next !== 'number') return null
  const places = typeof positions === 'object' && positions !== null ? positions : {}
  const flat = Object.values(places).some((value) => Array.isArray(value))
  const keyed = Object.fromEntries(Object.entries(topics).map(([key, topic]) => [/^\d+$/.test(key) ? `card:${key}` : key, topic]))
  return { topics: keyed, next, positions: flat ? { [FIRST_VIEW]: places as unknown as GraphPlaces[string] } : places }
}

/**
 * The graph with its topics renamed to the ids they had before: a new topic and an old one are the same when at least
 * half of either's nodes are in both, the largest overlaps first, each old topic to one new topic at most. The rest
 * get new ids. Returns the graph and what to remember of it now (the places of topics that are gone are dropped, in
 * every view).
 */
export function keepTopicIds<G extends CardGraph>(graph: G, memory: GraphMemory | null): { graph: G; memory: GraphMemory } {
  const before = memory?.topics ?? {}

  const oldSize = new Map<number, number>()
  const shared = new Map<number, Map<number, number>>()
  for (const node of graph.nodes) {
    const old = before[node.key] ?? (node.kind === 'note' ? before[`hash:${node.hash}`] : undefined)
    if (old === undefined) continue
    oldSize.set(old, (oldSize.get(old) ?? 0) + 1)
    if (node.topic === null) continue
    const overlaps = shared.get(node.topic) ?? new Map<number, number>()
    overlaps.set(old, (overlaps.get(old) ?? 0) + 1)
    shared.set(node.topic, overlaps)
  }
  const candidates: { topic: number; old: number; overlap: number }[] = []
  for (const topic of graph.topics) {
    for (const [old, overlap] of shared.get(topic.id) ?? []) {
      if (2 * overlap >= topic.size || 2 * overlap >= oldSize.get(old)!) candidates.push({ topic: topic.id, old, overlap })
    }
  }
  candidates.sort((a, b) => b.overlap - a.overlap || a.topic - b.topic || a.old - b.old)
  const id = new Map<number, number>()
  const taken = new Set<number>()
  for (const { topic, old } of candidates) {
    if (id.has(topic) || taken.has(old)) continue
    id.set(topic, old)
    taken.add(old)
  }
  let next = Math.max(memory?.next ?? 0, ...[...taken].map((old) => old + 1))
  for (const topic of graph.topics) if (!id.has(topic.id)) id.set(topic.id, next++)

  // a group is named by its lowest topic id: kept as far as its topics are
  const groupId = new Map<number, number>()
  for (const topic of graph.topics) {
    if (topic.group !== null) groupId.set(topic.group, Math.min(groupId.get(topic.group) ?? Infinity, id.get(topic.id)!))
  }
  const renamed: G = {
    ...graph,
    nodes: graph.nodes.map((node) => ({ ...node, topic: node.topic === null ? null : id.get(node.topic)! })),
    topics: graph.topics.map((topic) => ({ ...topic, id: id.get(topic.id)!, group: topic.group === null ? null : groupId.get(topic.group)! })),
    groups: graph.groups.map((group) => ({ ...group, id: groupId.get(group.id)! }))
  }
  const topics: Record<string, number> = {}
  for (const node of renamed.nodes) {
    if (node.topic === null) continue
    topics[node.key] = node.topic
    if (node.kind === 'note') topics[`hash:${node.hash}`] = node.topic
  }
  const ids = new Set(renamed.topics.map((t) => t.id))
  return {
    graph: renamed,
    memory: {
      topics,
      next,
      positions: Object.fromEntries(
        Object.entries(memory?.positions ?? {}).map(([view, places]) => [
          view,
          Object.fromEntries(Object.entries(places).filter(([topic]) => ids.has(Number(topic))))
        ])
      )
    }
  }
}

export function memoryKey(deckId: number | readonly number[] | null, method: string, noteScope?: string): string {
  const scope = deckId === null ? 'all' : typeof deckId === 'number' ? deckId : `decks ${[...deckId].sort((a, b) => a - b).join(',')}`
  const key = `${scope}:${method}`
  return noteScope === undefined ? key : `${key}:notes:${noteScope}`
}
