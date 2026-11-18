import { forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY, type SimulationLinkDatum, type SimulationNodeDatum } from 'd3-force'
import type { CardGraph, CardGraphEdge, GraphPositions } from '../../shared/api'
import { centres, type Point } from './edgeBundles'

// The card graph's layout in levels, like a map: topics are discs, laid out once, with one strand per two linked
// topics; a disc opens into its cards as it grows on screen, and only then are its cards laid out (inside the disc,
// so the discs never move). Positions are in world units; the canvas scales them by its zoom. The layout starts from
// where the discs lay the last time (the app remembers it, main/graphMemory.ts), so the map stays familiar: only new
// topics find a place, and overlaps are pushed apart.

/** How much the layout moves the new discs when it starts from remembered places (1: from scratch). */
const SETTLE = 0.3

/** The disc of the cards that are like no other (they have no topic): shown together, apart from the topics. */
export const LOOSE = -1
export const topicKey = (topic: number | null): number => topic ?? LOOSE

/** A card's radius, in world units. */
export const CARD_RADIUS = 3
/** A disc's area grows with its cards: its radius with their square root. */
export const topicRadius = (cards: number): number => 6 + 5.5 * Math.sqrt(cards)

/** A disc starts to open into its cards at this radius on screen, in pixels, and is open at the second. */
const OPEN_FROM = 26
const OPEN_AT = 40
/** ... and only once its cards are this big on screen (radius in pixels), so that big topics do not open into specks. */
const CARD_FROM = 1.5
const CARD_AT = 2.5

const clamp01 = (x: number): number => Math.min(1, Math.max(0, x))

/** How far a disc of this radius is open at zoom `k`: 0 a disc, 1 its cards, between the two fading. */
export const openness = (radius: number, k: number): number =>
  Math.min(clamp01((radius * k - OPEN_FROM) / (OPEN_AT - OPEN_FROM)), clamp01((CARD_RADIUS * k - CARD_FROM) / (CARD_AT - CARD_FROM)))

export interface Disc {
  key: number
  x: number
  y: number
  r: number
  /** its cards' ids, in id order */
  cards: number[]
  /** its group of topics (edgeBundles.ts), null when it has no links to other topics */
  group: number | null
}

export interface Box {
  left: number
  top: number
  right: number
  bottom: number
}

/** The links between two topics (a < b): drawn as one strand while both are discs. */
export interface Pair {
  a: number
  b: number
  edges: CardGraphEdge[]
  /** where the strand and the links can be drawn, to skip them when out of view */
  box: Box
}

export interface GraphLayout {
  discs: Map<number, Disc>
  /** the links within each topic */
  inner: Map<number, CardGraphEdge[]>
  pairs: Pair[]
  /** the middles of the groups of topics, for bundling */
  groupMiddles: Map<number, Point>
  /** the groups of topics as areas, the level above the discs */
  groups: Map<number, Area>
  /** the links between two groups, summed: one strand while both are closed */
  groupPairs: GroupPair[]
  /** each card's topic key */
  keyOf: Map<number, number>
}

/** A group of topics: a circle around its discs (to tell how big it is on screen), and the discs themselves. */
export interface Area {
  id: number
  x: number
  y: number
  r: number
  topics: number[]
}

export interface GroupPair {
  a: number
  b: number
  links: number
}

/**
 * A group opens into its topics once its radius on screen is a share of the view (its shorter side), and is open at
 * a larger share: a share, not pixels, so that it is the same in a large window. The share grows with the graph: a
 * deck of a few dozen topics shows them at once (its groups open at 5–10 %), a graph of hundreds stays linked group
 * to group for long while zooming in (18–30 %); in between, by the logarithm of the number of topics.
 */
const GROUP_OPEN = {
  small: { topics: 30, from: 0.05, at: 0.1 },
  large: { topics: 300, from: 0.18, at: 0.3 }
}

/**
 * How far a group of this radius is open at zoom `k` in a view this big (its shorter side, pixels), in a graph of
 * this many topics: 0 one area with its name, 1 its topics.
 */
export function groupOpenness(radius: number, k: number, view: number, topics: number): number {
  const { small, large } = GROUP_OPEN
  const t = clamp01(Math.log(Math.max(1, topics) / small.topics) / Math.log(large.topics / small.topics))
  const from = small.from + (large.from - small.from) * t
  const at = small.at + (large.at - small.at) * t
  return clamp01((radius * k - from * view) / ((at - from) * view))
}

/**
 * Puts the nodes where they were remembered, and pins them there (only the others move); whether any was. `relax`
 * then lets them go.
 */
function recall(nodes: TopicNode[], remembered: GraphPositions): boolean {
  let any = false
  for (const n of nodes) {
    const place = remembered[n.key]
    if (!place) continue
    ;[n.x, n.y] = place
    ;[n.fx, n.fy] = place
    any = true
  }
  return any
}

/**
 * Unpins the nodes and pushes apart the discs that overlap now (a topic that grew, a new one squeezed in), each held
 * near where it is: everything else stays put.
 */
function* relax(nodes: TopicNode[]): Generator<void> {
  const home = new Map(nodes.map((n) => [n.key, [n.x!, n.y!] as const]))
  for (const n of nodes) n.fx = n.fy = null
  const simulation = forceSimulation(nodes)
    .stop()
    .alpha(0.3)
    .force('collide', forceCollide<TopicNode>((n) => n.r + 4).iterations(2))
    .force('x', forceX<TopicNode>((n) => home.get(n.key)![0]).strength(0.3))
    .force('y', forceY<TopicNode>((n) => home.get(n.key)![1]).strength(0.3))
  for (let i = 0; i < 40; i++) {
    simulation.tick()
    yield
  }
}

/** Where the discs lie now, to remember for the next time (rounded: a tenth of a unit is plenty). */
export function discPositions(layout: GraphLayout): GraphPositions {
  const round = (v: number): number => Math.round(v * 10) / 10
  return Object.fromEntries([...layout.discs.values()].map((d) => [d.key, [round(d.x), round(d.y)]]))
}

/** A number that looks random but is the same for the same input (murmur3's finalizer). */
export function mix(x: number): number {
  let h = Math.imul(x ^ (x >>> 16), 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
  return (h ^ (h >>> 16)) >>> 0
}

/** Places nodes on a sunflower spiral around `middle`, `spacing` apart. */
export function sunflower(nodes: SimulationNodeDatum[], middle: Point, spacing: number): void {
  nodes.forEach((n, i) => {
    const radius = spacing * Math.sqrt(i + 0.5)
    const angle = i * Math.PI * (3 - Math.sqrt(5))
    n.x = middle.x + radius * Math.cos(angle)
    n.y = middle.y + radius * Math.sin(angle)
  })
}

/** The steps of the topics' force layout. */
const TICKS = 120

export type TopicNode = SimulationNodeDatum & { key: number; r: number; group: number | null }
type TopicLink = SimulationLinkDatum<TopicNode> & { count: number }

/** The links between two topics (a < b). */
export interface TopicPair {
  a: number
  b: number
  edges: CardGraphEdge[]
}

/** A graph as the layouts need it: by topic. */
export interface Prepared {
  /** each card's topic key */
  keyOf: Map<number, number>
  /** each topic's cards, in id order (also the cards without a topic, under `LOOSE`) */
  members: Map<number, number[]>
  /** the links within each topic */
  inner: Map<number, CardGraphEdge[]>
  /** the links between two topics, in the order of their keys */
  pairs: TopicPair[]
  /** the topics as nodes to lay out, in the order of their keys, each as large as its disc */
  nodes: TopicNode[]
  /** how many other topics each topic has links to (none: not in here) */
  degree: Map<number, number>
}

/** Sorts a graph's cards and links by topic: the first step of every layout. */
export function prepare(graph: CardGraph): Prepared {
  const keyOf = new Map(graph.nodes.map((n) => [n.id, topicKey(n.topic)]))
  const members = new Map<number, number[]>()
  for (const n of [...graph.nodes].sort((a, b) => a.id - b.id)) {
    const key = keyOf.get(n.id)!
    const list = members.get(key) ?? []
    list.push(n.id)
    members.set(key, list)
  }
  const inner = new Map<number, CardGraphEdge[]>()
  const pairEdges = new Map<string, TopicPair>()
  for (const e of graph.edges) {
    const [x, y] = [keyOf.get(e.source)!, keyOf.get(e.target)!]
    if (x === y) {
      const list = inner.get(x) ?? []
      list.push(e)
      inner.set(x, list)
      continue
    }
    const [a, b] = x < y ? [x, y] : [y, x]
    const pair = pairEdges.get(`${a}:${b}`) ?? { a, b, edges: [] }
    pair.edges.push(e)
    pairEdges.set(`${a}:${b}`, pair)
  }
  // the groups of topics, from the graph (main/cardGraph.ts)
  const groupOf = new Map(graph.topics.map((t) => [t.id, t.group]))
  const nodes: TopicNode[] = [...members.keys()]
    .filter((key) => key !== LOOSE)
    .sort((a, b) => a - b)
    .map((key) => ({ key, r: topicRadius(members.get(key)!.length), group: groupOf.get(key) ?? null }))
  const pairs = [...pairEdges.values()].filter((p) => p.a !== LOOSE).sort((p, q) => p.a - q.a || p.b - q.b)
  const degree = new Map<number, number>()
  for (const p of pairs) for (const k of [p.a, p.b]) degree.set(k, (degree.get(k) ?? 0) + 1)
  return { keyOf, members, inner, pairs, nodes, degree }
}

/** Where the strand between two discs and their single links can be drawn: around both, and their groups' middles. */
function pairBox(da: Disc, db: Disc, groupMiddles: ReadonlyMap<number, Point>): Box {
  const points = [da, db, ...[da.group, db.group].flatMap((g) => (g === null ? [] : [groupMiddles.get(g)!]))]
  const pad = Math.max(da.r, db.r)
  return {
    left: Math.min(...points.map((p) => p.x)) - pad,
    top: Math.min(...points.map((p) => p.y)) - pad,
    right: Math.max(...points.map((p) => p.x)) + pad,
    bottom: Math.max(...points.map((p) => p.y)) + pad
  }
}

/**
 * Brings up to date what follows from the discs' places, after some were moved by hand: the groups' middles and
 * areas, and the strands' boxes. In place: what holds on to the layout's parts keeps them.
 */
export function replaced(layout: GraphLayout): void {
  const middles = centres([...layout.discs.values()], (d) => d.group)
  for (const [group, middle] of middles) layout.groupMiddles.set(group, middle)
  for (const area of layout.groups.values()) {
    const middle = middles.get(area.id)
    if (middle) Object.assign(area, middle)
    area.r = 0
  }
  for (const disc of layout.discs.values()) {
    const area = disc.group === null ? undefined : layout.groups.get(disc.group)
    if (area) area.r = Math.max(area.r, Math.hypot(disc.x - area.x, disc.y - area.y) + disc.r)
  }
  for (const pair of layout.pairs) pair.box = pairBox(layout.discs.get(pair.a)!, layout.discs.get(pair.b)!, layout.groupMiddles)
}

/**
 * After discs were put somewhere by hand: the discs they overlap now make room, each staying near where it was, while
 * the moved ones stay where they were put.
 */
export function makeRoom(layout: GraphLayout, moved: readonly number[]): void {
  const put = new Set(moved)
  const discs = [...layout.discs.values()]
  const nodes: TopicNode[] = discs.map((d) => ({ key: d.key, r: d.r, group: d.group, x: d.x, y: d.y, ...(put.has(d.key) ? { fx: d.x, fy: d.y } : {}) }))
  const home = new Map(nodes.map((n) => [n.key, [n.x!, n.y!] as const]))
  const simulation = forceSimulation(nodes)
    .stop()
    .alpha(0.3)
    .force('collide', forceCollide<TopicNode>((n) => n.r + 4).iterations(2))
    .force('x', forceX<TopicNode>((n) => home.get(n.key)![0]).strength(0.3))
    .force('y', forceY<TopicNode>((n) => home.get(n.key)![1]).strength(0.3))
  for (let i = 0; i < 40; i++) simulation.tick()
  nodes.forEach((n, i) => {
    discs[i].x = n.x!
    discs[i].y = n.y!
  })
  replaced(layout)
}

/** The layout of discs that have their places: the strands between them, and the groups of topics as areas. */
export function finish({ keyOf, inner, pairs: topicPairs }: Prepared, discs: Map<number, Disc>): GraphLayout {
  const groupMiddles = centres([...discs.values()], (d) => d.group)
  const pairs = topicPairs.map(({ a, b, edges }): Pair => ({ a, b, edges, box: pairBox(discs.get(a)!, discs.get(b)!, groupMiddles) }))
  const groups = new Map<number, Area>()
  for (const disc of discs.values()) {
    if (disc.group === null) continue
    const area = groups.get(disc.group) ?? { id: disc.group, ...groupMiddles.get(disc.group)!, r: 0, topics: [] }
    area.topics.push(disc.key)
    area.r = Math.max(area.r, Math.hypot(disc.x - area.x, disc.y - area.y) + disc.r)
    groups.set(disc.group, area)
  }
  const groupLinks = new Map<string, GroupPair>()
  for (const pair of pairs) {
    const [x, y] = [discs.get(pair.a)!.group, discs.get(pair.b)!.group]
    if (x === null || y === null || x === y) continue
    const [a, b] = x < y ? [x, y] : [y, x]
    const link = groupLinks.get(`${a}:${b}`) ?? { a, b, links: 0 }
    link.links += pair.edges.length
    groupLinks.set(`${a}:${b}`, link)
  }
  const groupPairs = [...groupLinks.values()].sort((p, q) => q.links - p.links || p.a - q.a || p.b - q.b)
  return { discs, inner, pairs, groupMiddles, groups, groupPairs, keyOf }
}

/** Lays out the topics as discs: linked topics near each other, a group's topics together, no two overlapping. */
export function layoutGraph(graph: CardGraph, remembered: GraphPositions = {}, variant = 0): GraphLayout {
  const steps = layoutSteps(graph, remembered, variant)
  for (;;) {
    const step = steps.next()
    if (step.done) return step.value
  }
}

/**
 * The same, in steps: it yields between the steps of the force layout (a thousand topics take about half a second),
 * so that the window can lay a large graph out a few milliseconds per frame.
 */
export function* layoutSteps(graph: CardGraph, remembered: GraphPositions = {}, variant = 0): Generator<void, GraphLayout> {
  const prepared = prepare(graph)
  const { members, nodes, degree, pairs: pairList } = prepared
  const links: TopicLink[] = pairList.map((p) => ({ source: p.a, target: p.b, count: p.edges.length }))
  const node = (end: TopicLink['source']): TopicNode => end as TopicNode

  // topics linked to others: the map itself
  const linked = nodes.filter((n) => degree.has(n.key))
  // start on a sunflower spiral roomy enough for the discs, a group's topics next to each other: d3's own start
  // packs them so tightly that keeping them apart costs seconds for a thousand topics. The groups' order on it is
  // shuffled by `variant`, so that laying the graph out again (Rearrange) gives another arrangement, the same each time
  const spacing = 1.8 * (linked.reduce((sum, n) => sum + n.r + 10, 0) / Math.max(1, linked.length))
  const order = (n: TopicNode): number => (variant ? mix((n.group ?? n.key) + Math.imul(variant, 0x9e3779b1)) : (n.group ?? n.key))
  sunflower(
    [...linked].sort((a, b) => order(a) - order(b) || a.key - b.key),
    { x: 0, y: 0 },
    spacing
  )
  // where they lay before; a new topic starts amid the remembered topics it is linked to
  const settling = recall(linked, remembered)
  if (settling) {
    const byKey = new Map(linked.map((n) => [n.key, n]))
    for (const n of linked) {
      if (remembered[n.key]) continue
      const near = pairList
        .flatMap((p) => (p.a === n.key ? [p.b] : p.b === n.key ? [p.a] : []))
        .flatMap((other) => (remembered[other] && byKey.has(other) ? [remembered[other]] : []))
      if (!near.length) continue
      n.x = near.reduce((sum, [x]) => sum + x, 0) / near.length + n.r
      n.y = near.reduce((sum, [, y]) => sum + y, 0) / near.length
    }
  }
  const simulation = forceSimulation(linked)
    .stop()
    .alpha(settling ? SETTLE : 1)
    // cools in TICKS steps instead of d3's 300: the layout runs at once, before the first frame
    .alphaDecay(1 - 0.001 ** (1 / TICKS))
    // topics with more links between them pull closer; d3's usual damping by the number of links each topic has
    .force(
      'link',
      forceLink<TopicNode, TopicLink>(links)
        .id((n) => n.key)
        .distance((l) => node(l.source).r + node(l.target).r + 40)
        .strength((l) => Math.min(1, l.count / 3) / Math.min(degree.get(node(l.source).key)!, degree.get(node(l.target).key)!))
    )
    .force('charge', forceManyBody<TopicNode>().strength((n) => -6 * n.r).theta(1.2).distanceMax(600))
    .force('collide', forceCollide<TopicNode>((n) => n.r + 10))
    .force('group', (alpha: number) => {
      const middles = centres(linked, (n) => n.group)
      for (const n of linked) {
        if (n.group === null) continue
        const m = middles.get(n.group)!
        n.vx! += (m.x - n.x!) * 0.05 * alpha
        n.vy! += (m.y - n.y!) * 0.05 * alpha
      }
    })
    .force('x', forceX<TopicNode>(0).strength(0.04))
    .force('y', forceY<TopicNode>(0).strength(0.04))
  for (let i = 0; i < TICKS && simulation.alpha() >= simulation.alphaMin(); i++) {
    simulation.tick()
    yield
  }
  if (settling) yield* relax(linked)
  const discs = new Map<number, Disc>()
  const add = (n: TopicNode): void => {
    discs.set(n.key, { key: n.key, x: n.x!, y: n.y!, r: n.r, cards: members.get(n.key)!, group: n.group })
  }
  linked.forEach(add)
  const rightOf = (): number => Math.max(0, ...[...discs.values()].map((d) => d.x + d.r))

  // topics without links to other topics: packed together as an island to the right of the map
  const islands = nodes.filter((n) => !degree.has(n.key))
  if (islands.length) {
    const reach = Math.sqrt(islands.reduce((sum, n) => sum + (n.r + 10) ** 2, 0))
    const middle = { x: rightOf() + 60 + reach, y: 0 }
    sunflower(islands, middle, reach / Math.sqrt(islands.length))
    const packed = recall(islands, remembered)
    const packing = forceSimulation(islands)
      .stop()
      .alpha(packed ? SETTLE : 1)
      .force('collide', forceCollide<TopicNode>((n) => n.r + 10).iterations(2))
      .force('x', forceX<TopicNode>(middle.x).strength(0.1))
      .force('y', forceY<TopicNode>(middle.y).strength(0.1))
    for (let i = 0; i < 150; i++) packing.tick()
    if (packed) yield* relax(islands)
    islands.forEach(add)
  }

  // the cards like no other: one disc to the right of everything
  const loose = members.get(LOOSE)
  if (loose) {
    const r = topicRadius(loose.length)
    // where it was, unless a disc is there now
    const [x, y] = remembered[LOOSE] ?? [Infinity, 0]
    const free = Number.isFinite(x) && [...discs.values()].every((d) => Math.hypot(d.x - x, d.y - y) >= d.r + r + 10)
    discs.set(LOOSE, { key: LOOSE, x: free ? x : rightOf() + 60 + r, y: free ? y : 0, r, cards: loose, group: null })
  }

  return finish(prepared, discs)
}

type CardNode = SimulationNodeDatum & { id: number }
type CardLink = SimulationLinkDatum<CardNode> & { similarity: number }

/**
 * Where a disc's cards lie in it, relative to its middle: linked cards near each other (a small force layout), or a
 * sunflower pattern for cards without links. Every card stays inside the disc.
 */
export function layoutCards(disc: Disc, edges: readonly CardGraphEdge[]): Map<number, Point> {
  const nodes: CardNode[] = disc.cards.map((id) => ({ id }))
  if (edges.length) {
    const simulation = forceSimulation(nodes)
      .stop()
      .force(
        'link',
        forceLink<CardNode, CardLink>(edges.map((e) => ({ source: e.source, target: e.target, similarity: e.similarity })))
          .id((n) => n.id)
          .distance((l) => 6 + 12 * (1 - l.similarity))
      )
      .force('charge', forceManyBody<CardNode>().strength(-8))
      .force('collide', forceCollide<CardNode>(CARD_RADIUS + 1.2))
      .force('x', forceX<CardNode>(0).strength(0.08))
      .force('y', forceY<CardNode>(0).strength(0.08))
    for (let i = 0; i < 150; i++) simulation.tick()
  } else {
    sunflower(nodes, { x: 0, y: 0 }, 4.2)
  }
  // centred in the disc, and shrunk when it would reach over the edge
  const mx = nodes.reduce((s, n) => s + n.x!, 0) / nodes.length
  const my = nodes.reduce((s, n) => s + n.y!, 0) / nodes.length
  const reach = Math.max(...nodes.map((n) => Math.hypot(n.x! - mx, n.y! - my)))
  const room = disc.r - CARD_RADIUS - 2
  const scale = reach > room ? room / reach : 1
  return new Map(nodes.map((n) => [n.id, { x: (n.x! - mx) * scale, y: (n.y! - my) * scale }]))
}
