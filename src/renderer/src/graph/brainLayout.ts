import { forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY, type SimulationLinkDatum, type SimulationNodeDatum } from 'd3-force'
import type { CardGraph, GraphPositions } from '../../../shared/api'
import type { Point } from '../edgeBundles'
import { finish, LOOSE, mix, prepare, replaced, sunflower, topicRadius, type Disc, type GraphLayout } from '../graphLayout'
import { BACK_UNDERSIDE, boxOf, brainField, brainPolygon, CEREBELLUM_ANCHOR, contains, polygonArea, type BrainPart } from './brainOutline'
import { powerCell } from './powerCells'

// Laid out in two levels so that a lobe is always one piece: each lobe's topics among themselves, then the lobes in the
// cerebrum. In steps, so that the window stays responsive.

/** Room between linked lobes and around the cerebellum's cards, in world units. */
const GAP = 6
/** The room a topic keeps to its neighbours and its lobe's border, growing with it: a large topic stands as far apart as it looks. */
const ROOM = { share: 0.6, least: 2.5 }
const clearance = (r: number): number => ROOM.share * r + ROOM.least
/** A topic with the room it keeps. */
const reach = (r: number): number => r + clearance(r)
/** The share of the cerebrum the lobes' circles take: the rest is room to arrange them. */
const FILL = 0.68
/** Rounds of moving each lobe toward the middle of its share: otherwise they huddle in the cerebrum's middle, leaving long wedges at the edge. */
const SPREAD_ROUNDS = 4
/** In outline units. */
const SAMPLE_STEP = 1.6
/** The cerebellum's scale relative to the cerebrum's, at least and at most. */
const CEREBELLUM = { least: 0.7, most: 1.3 }
/** When the lobes do not fit, the brain grows by this, at most this many times. */
const GROW = 1.08
const TRIES = 6
/** How much closer than their room the force layout may leave two topics, as a share. */
const SLACK = 0.05
/** A remembered brain grows back at most this much. */
const REGROW = 1.3
/** A remembered lobe whose topics lie this many times farther apart than it needs is laid out anew. */
const SCATTERED = 2

const LOBE_TICKS = 60
const TICKS = 120
const SETTLE_TICKS = 60
/** When a lobe is put down by hand: the others take longer to make room than to settle. */
const ROOM_TICKS = 120

type Member = SimulationNodeDatum & { key: number; r: number; x: number; y: number }
type Unit = SimulationNodeDatum & {
  id: number
  group: number | null
  /** relative to the unit's middle */
  members: Member[]
  r: number
  x: number
  y: number
  /** where it lay last time, in outline units */
  home: Point | null
}
type UnitLink = SimulationLinkDatum<Unit> & { source: Unit; target: Unit; count: number }

/** A group of topics, or a topic in no group. */
export interface Lobe {
  group: number | null
  topics: number[]
  x: number
  y: number
  r: number
  /** convex; it may reach beyond the outline, which cuts it off when drawn */
  cell: Point[]
}

export interface BrainLayout extends GraphLayout {
  /** world units per outline unit */
  scale: number
  /** in world units */
  parts: Record<BrainPart, Point[]>
  lobes: Lobe[]
  /** each topic's lobe, as an index into `lobes` */
  lobeOf: Map<number, number>
  cells: Map<number, Point[]>
}

let sampled: Point[] | null = null
/** In outline units. */
function samples(): Point[] {
  if (!sampled) {
    const outline = brainPolygon('cerebrum')
    const box = boxOf(outline)
    sampled = []
    for (let y = box.top + SAMPLE_STEP / 2; y < box.bottom; y += SAMPLE_STEP) {
      for (let x = box.left + SAMPLE_STEP / 2; x < box.right; x += SAMPLE_STEP) if (contains(outline, x, y)) sampled.push({ x, y })
    }
  }
  return sampled
}

/** Shifts a unit's topics to the middle of their box and fits its radius; the caller adds the returned shift to the unit's place. */
function enclose(unit: Unit): Point {
  const left = Math.min(...unit.members.map((m) => m.x - m.r))
  const right = Math.max(...unit.members.map((m) => m.x + m.r))
  const top = Math.min(...unit.members.map((m) => m.y - m.r))
  const bottom = Math.max(...unit.members.map((m) => m.y + m.r))
  const shift = { x: (left + right) / 2, y: (top + bottom) / 2 }
  for (const m of unit.members) {
    m.x -= shift.x
    m.y -= shift.y
  }
  unit.r = Math.max(...unit.members.map((m) => Math.hypot(m.x, m.y) + reach(m.r)))
  return shift
}

export function brainLayout(graph: CardGraph, remembered: GraphPositions = {}, variant = 0): BrainLayout {
  const steps = brainSteps(graph, remembered, variant)
  for (;;) {
    const step = steps.next()
    if (step.done) return step.value
  }
}

/** `remembered` comes from `brainPositions`; `variant` gives another arrangement, the same each time (Rearrange). */
export function* brainSteps(graph: CardGraph, remembered: GraphPositions = {}, variant = 0): Generator<void, BrainLayout> {
  const prepared = prepare(graph)
  const units: Unit[] = []
  const unitOf = new Map<number, Unit>()
  const byGroup = new Map<number, Unit>()
  for (const node of prepared.nodes) {
    let unit = node.group === null ? undefined : byGroup.get(node.group)
    if (!unit) {
      unit = { id: units.length, group: node.group, members: [], r: 0, x: 0, y: 0, home: null }
      units.push(unit)
      if (node.group !== null) byGroup.set(node.group, unit)
    }
    unit.members.push({ key: node.key, r: node.r, x: 0, y: 0 })
    unitOf.set(node.key, unit)
  }
  const memberOf = new Map(units.flatMap((u) => u.members.map((m) => [m.key, m] as const)))
  const within = new Map<Unit, { source: Member; target: Member; count: number }[]>()
  const between = new Map<string, UnitLink>()
  const outward = new Map<Unit, { member: Member; other: number; count: number }[]>()
  const push = <K, V>(map: Map<K, V[]>, key: K, value: V): void => {
    const list = map.get(key)
    if (list) list.push(value)
    else map.set(key, [value])
  }
  for (const pair of prepared.pairs) {
    const [a, b] = [unitOf.get(pair.a)!, unitOf.get(pair.b)!]
    const count = pair.edges.length
    if (a === b) {
      push(within, a, { source: memberOf.get(pair.a)!, target: memberOf.get(pair.b)!, count })
      continue
    }
    const link = between.get(`${a.id}:${b.id}`) ?? { source: a, target: b, count: 0 }
    link.count += count
    between.set(`${a.id}:${b.id}`, link)
    push(outward, a, { member: memberOf.get(pair.a)!, other: pair.b, count })
    push(outward, b, { member: memberOf.get(pair.b)!, other: pair.a, count })
  }
  const unitLinks = [...between.values()]
  const degree = new Map<Unit, number>()
  for (const link of unitLinks) for (const end of [link.source, link.target]) degree.set(end, (degree.get(end) ?? 0) + 1)

  for (const unit of units) {
    if (unit.members.length > 1) {
      const spacing = 1.5 * (unit.members.reduce((sum, m) => sum + reach(m.r), 0) / unit.members.length)
      sunflower(unit.members, { x: 0, y: 0 }, spacing)
      const simulation = forceSimulation(unit.members)
        .stop()
        .alphaDecay(1 - 0.001 ** (1 / LOBE_TICKS))
        .force(
          'link',
          forceLink<Member, { source: Member; target: Member; count: number }>(within.get(unit) ?? [])
            .distance((l) => reach(l.source.r) + reach(l.target.r))
            .strength((l) => 0.3 * Math.min(1, l.count / 3))
        )
        .force('collide', forceCollide<Member>((m) => reach(m.r)).iterations(2))
        .force('x', forceX<Member>(0).strength(0.1))
        .force('y', forceY<Member>(0).strength(0.1))
      for (let i = 0; i < LOBE_TICKS; i++) simulation.tick()
      yield
    }
    enclose(unit)
  }

  const field = brainField('cerebrum')
  const outline = brainPolygon('cerebrum')
  let scale = Math.max(
    0.2,
    Math.sqrt(units.reduce((sum, u) => sum + Math.PI * u.r ** 2, 0) / (FILL * polygonArea(outline))),
    Math.max(0, ...units.map((u) => u.r)) / (0.92 * field.pole.r)
  )
  const loose = prepared.members.get(LOOSE)
  const looseRadius = loose ? topicRadius(loose.length) : 0
  const cerebellumField = brainField('cerebellum')
  const cerebellumNeeds = loose ? (looseRadius + GAP) / cerebellumField.pole.r : 0
  scale = Math.max(scale, cerebellumNeeds / CEREBELLUM.most)

  // a remembered lobe: where its topics lay from their middle, in outline units. Topics scattered far wider than the
  // lobe needs (they were in other lobes before) are laid out anew, about where they were.
  const kept = new Map<Unit, { middle: Point; at: Map<Member, Point> }>()
  for (const unit of units) {
    const known = unit.members.filter((m) => remembered[m.key])
    if (!known.length) continue
    const middle = {
      x: known.reduce((sum, m) => sum + remembered[m.key][0], 0) / known.length,
      y: known.reduce((sum, m) => sum + remembered[m.key][1], 0) / known.length
    }
    const at = new Map(known.map((m) => [m, { x: remembered[m.key][0] - middle.x, y: remembered[m.key][1] - middle.y }]))
    const spread = Math.max(...[...at.values()].map((p) => Math.hypot(p.x, p.y)))
    kept.set(unit, { middle, at: spread * scale > SCATTERED * unit.r ? new Map<Member, Point>() : at })
  }
  const laidOut = new Map(units.flatMap((u) => u.members.map((m) => [m, { x: m.x, y: m.y }] as const)))
  const putBack = (): void => {
    for (const [unit, { middle, at }] of kept) {
      for (const m of unit.members) {
        const place = at.get(m)
        m.x = place ? place.x * scale : laidOut.get(m)!.x
        m.y = place ? place.y * scale : laidOut.get(m)!.y
      }
      const shift = enclose(unit)
      unit.home = { x: middle.x + shift.x / scale, y: middle.y + shift.y / scale }
    }
  }
  // with half the room as slack: a lobe laid out here always keeps that much
  const crowded = (unit: Unit): boolean =>
    unit.members.some((m, i) =>
      unit.members.slice(i + 1).some((n) => Math.hypot(m.x - n.x, m.y - n.y) < m.r + n.r + (clearance(m.r) + clearance(n.r)) / 2)
    )
  const whole = (unit: Unit): boolean => kept.get(unit)?.at.size === unit.members.length
  const homesFit = (): boolean =>
    units.every((a, i) => {
      if (!a.home) return true
      if (field.at(a.home.x, a.home.y) * scale < a.r - 1) return false
      return units.slice(i + 1).every((b) => !b.home || Math.hypot(a.home!.x - b.home.x, a.home!.y - b.home.y) * scale >= a.r + b.r - 1)
    })
  // a lobe's closest topics keep just their room: the scale it was laid out at
  const laidOutAt = (at: Map<Member, Point>): number => {
    const places = [...at]
    let most = 0
    places.forEach(([m, p], i) => {
      for (const [n, q] of places.slice(i + 1)) most = Math.max(most, (reach(m.r) + reach(n.r)) / Math.max(1e-6, Math.hypot(p.x - q.x, p.y - q.y)))
    })
    return most
  }
  const settling = kept.size > 0
  if (settling) {
    // a brain that had to grow last time grows as much again before the lobes are put back: smaller, their topics would
    // be squeezed together. How much, its lobes' topics tell (with none, how the lobes lay among each other). Had it to
    // grow more than REGROW, it was laid out with less room than now: its lobes are laid out anew instead.
    const least = scale
    // the middle one: a lobe whose topics were moved by hand, or grew, may be tighter than the rest
    const lobeScales = [...kept.values()].filter(({ at }) => at.size > 1).map(({ at }) => laidOutAt(at)).sort((a, b) => a - b)
    const wanted = lobeScales.length ? (1 - SLACK) * lobeScales[(lobeScales.length - 1) >> 1] : null
    const grownBack = (): boolean => (wanted === null ? homesFit() : scale >= wanted)
    for (;;) {
      putBack()
      if (grownBack()) break
      if (scale * GROW > least * REGROW) {
        scale = least
        putBack()
        break
      }
      scale *= GROW
    }
    for (const unit of kept.keys()) {
      // a lobe as it was is kept exactly, or it would drift a little each time
      if (unit.members.length < 2 || (whole(unit) && !crowded(unit))) continue
      const places = new Map(unit.members.map((m) => [m.key, { x: m.x, y: m.y }]))
      const simulation = forceSimulation(unit.members)
        .stop()
        .alpha(0.3)
        .force('collide', forceCollide<Member>((m) => reach(m.r)).iterations(2))
        .force('x', forceX<Member>((m) => places.get(m.key)!.x).strength(0.3))
        .force('y', forceY<Member>((m) => places.get(m.key)!.y).strength(0.3))
      for (let i = 0; i < 40; i++) simulation.tick()
      const shift = enclose(unit)
      unit.home!.x += shift.x / scale
      unit.home!.y += shift.y / scale
      yield
    }
  }

  const mean = units.reduce((sum, u) => sum + u.r, 0) / Math.max(1, units.length)
  const order = (u: Unit): number => (variant ? mix(u.id + Math.imul(variant, 0x9e3779b1)) : -u.r)
  // without a variant, the largest in the middle, where there is most room
  sunflower(
    [...units].sort((a, b) => order(a) - order(b) || a.id - b.id),
    { x: field.pole.x * scale, y: field.pole.y * scale },
    (0.9 * field.pole.r * scale) / Math.sqrt(units.length + 1)
  )
  if (settling) {
    for (const unit of units) {
      if (unit.home) {
        unit.x = unit.fx = unit.home.x * scale
        unit.y = unit.fy = unit.home.y * scale
        continue
      }
      const near = unitLinks.flatMap((l) => (l.source === unit ? [l.target] : l.target === unit ? [l.source] : [])).filter((u) => u.home)
      if (!near.length) continue
      unit.x = (near.reduce((sum, u) => sum + u.home!.x, 0) / near.length) * scale + unit.r
      unit.y = (near.reduce((sum, u) => sum + u.home!.y, 0) / near.length) * scale
    }
  }
  const contain = (strength: number) => (): void => {
    for (const unit of units) {
      if (unit.fx != null) continue
      const [x, y] = [unit.x / scale, unit.y / scale]
      const over = unit.r - field.at(x, y) * scale
      if (over <= 0) continue
      const inward = field.gradient(x, y)
      unit.vx! += inward.x * over * strength
      unit.vy! += inward.y * over * strength
    }
  }
  const back = { x: BACK_UNDERSIDE.x, y: BACK_UNDERSIDE.y }
  const simulation = forceSimulation(units)
    .stop()
    .alpha(settling ? 0.3 : 1)
    .alphaDecay(1 - 0.001 ** (1 / TICKS))
    .force(
      'link',
      forceLink<Unit, UnitLink>(unitLinks)
        .distance((l) => l.source.r + l.target.r + GAP)
        .strength((l) => Math.min(1, l.count / 4) / Math.min(degree.get(l.source)!, degree.get(l.target)!))
    )
    .force('charge', forceManyBody<Unit>().strength((u) => -3 * u.r).theta(1.2).distanceMax(10 * mean + 100))
    .force('collide', forceCollide<Unit>((u) => u.r + 1).iterations(2))
    .force('contain', contain(0.6))
    .force('back', (alpha: number) => {
      for (const unit of units) {
        if (degree.has(unit) || unit.fx != null) continue
        unit.vx! += (back.x * scale - unit.x) * 0.05 * alpha
        unit.vy! += (back.y * scale - unit.y) * 0.05 * alpha
      }
    })
  for (let i = 0; i < TICKS && simulation.alpha() >= simulation.alphaMin(); i++) {
    simulation.tick()
    yield
  }
  for (const unit of units) unit.fx = unit.fy = null

  // a new lobe is turned toward the lobes it links to and re-enclosed before the lobes are kept apart, so that the lobes
  // end as they are found again from their topics' remembered places
  for (const unit of units) {
    if (unit.members.length < 2 || unit.home) continue
    let [sin, cos] = [0, 0]
    for (const { member, other, count } of outward.get(unit) ?? []) {
      const to = unitOf.get(other)!
      const reach = Math.hypot(member.x, member.y)
      if (reach < 1e-6 || Math.hypot(to.x - unit.x, to.y - unit.y) < 1e-6) continue
      const turn = Math.atan2(to.y - unit.y, to.x - unit.x) - Math.atan2(member.y, member.x)
      sin += count * reach * Math.sin(turn)
      cos += count * reach * Math.cos(turn)
    }
    if (!sin && !cos) continue
    const [s, c] = [Math.sin(Math.atan2(sin, cos)), Math.cos(Math.atan2(sin, cos))]
    for (const m of unit.members) [m.x, m.y] = [m.x * c - m.y * s, m.x * s + m.y * c]
    const shift = enclose(unit)
    unit.x += shift.x
    unit.y += shift.y
  }

  const settleFor = (ticks: number): void => {
    const places = new Map(units.map((u) => [u, { x: u.x, y: u.y }]))
    const settle = forceSimulation(units)
      .stop()
      .alpha(0.5)
      .alphaDecay(0)
      .force('collide', forceCollide<Unit>((u) => u.r + 0.5).iterations(3))
      .force('contain', contain(1))
      .force('x', forceX<Unit>((u) => places.get(u)!.x).strength(0.02))
      .force('y', forceY<Unit>((u) => places.get(u)!.y).strength(0.02))
    for (let i = 0; i < ticks; i++) settle.tick()
  }
  if (!settling && units.length > 1) {
    for (let round = 0; round < SPREAD_ROUNDS; round++) {
      const sums = units.map(() => ({ x: 0, y: 0, n: 0 }))
      for (const sample of samples()) {
        const [x, y] = [sample.x * scale, sample.y * scale]
        let [nearest, least] = [0, Infinity]
        for (let i = 0; i < units.length; i++) {
          const power = (x - units[i].x) ** 2 + (y - units[i].y) ** 2 - units[i].r ** 2
          if (power < least) [nearest, least] = [i, power]
        }
        sums[nearest].x += x
        sums[nearest].y += y
        sums[nearest].n++
      }
      units.forEach((unit, i) => {
        if (!sums[i].n) return
        unit.x += 0.7 * (sums[i].x / sums[i].n - unit.x)
        unit.y += 0.7 * (sums[i].y / sums[i].n - unit.y)
      })
      settleFor(15)
      yield
    }
  }

  const fits = (): boolean => {
    for (let i = 0; i < units.length; i++) {
      const a = units[i]
      if (field.at(a.x / scale, a.y / scale) * scale < a.r - 1) return false
      for (let j = i + 1; j < units.length; j++) {
        if (Math.hypot(a.x - units[j].x, a.y - units[j].y) < a.r + units[j].r - 1) return false
      }
    }
    return true
  }
  for (let attempt = 0; ; attempt++) {
    for (let i = 0; i < SETTLE_TICKS; i += 10) {
      settleFor(10)
      yield
    }
    if (attempt >= TRIES || fits()) break
    scale *= GROW
    for (const unit of units) {
      unit.x *= GROW
      unit.y *= GROW
    }
  }

  const discs = new Map<number, Disc>()
  for (const unit of units) {
    for (const m of unit.members) {
      discs.set(m.key, { key: m.key, x: unit.x + m.x, y: unit.y + m.y, r: m.r, cards: prepared.members.get(m.key)!, group: unit.group })
    }
  }
  const cerebellumScale = Math.min(CEREBELLUM.most * scale, Math.max(CEREBELLUM.least * scale, cerebellumNeeds))
  const inCerebellum = (p: Point): Point => ({
    x: CEREBELLUM_ANCHOR.x * scale + (p.x - CEREBELLUM_ANCHOR.x) * cerebellumScale,
    y: CEREBELLUM_ANCHOR.y * scale + (p.y - CEREBELLUM_ANCHOR.y) * cerebellumScale
  })
  const parts: Record<BrainPart, Point[]> = {
    // scaled with the cerebellum, so that the two stay together however large it is
    stem: brainPolygon('stem').map(inCerebellum),
    cerebellum: brainPolygon('cerebellum').map(inCerebellum),
    cerebrum: outline.map((p) => ({ x: p.x * scale, y: p.y * scale }))
  }
  if (loose) discs.set(LOOSE, { key: LOOSE, ...inCerebellum(cerebellumField.pole), r: looseRadius, cards: loose, group: null })

  const lobes: Lobe[] = units.map((unit) => ({ group: unit.group, topics: unit.members.map((m) => m.key), x: unit.x, y: unit.y, r: unit.r, cell: [] }))
  const lobeOf = new Map(lobes.flatMap((lobe, i) => lobe.topics.map((key) => [key, i] as const)))
  const layout: BrainLayout = { ...finish(prepared, discs), scale, parts, lobes, lobeOf, cells: new Map() }
  for (let from = 0; from < lobes.length; from += 32) {
    divide(layout, (i) => i >= from && i < from + 32)
    yield
  }
  return layout
}

/** A box around the cerebrum, as `powerCell` needs a convex polygon to cut the lobes' cells from. */
function wholeOf(layout: BrainLayout): Point[] {
  const box = boxOf(layout.parts.cerebrum)
  const room = 0.1 * Math.max(box.right - box.left, box.bottom - box.top) + 1
  return [
    { x: box.left - room, y: box.top - room },
    { x: box.right + room, y: box.top - room },
    { x: box.right + room, y: box.bottom + room },
    { x: box.left - room, y: box.bottom + room }
  ]
}

function fold(layout: BrainLayout, index: number): void {
  const lobe = layout.lobes[index]
  const sites = lobe.topics.map((key) => layout.discs.get(key)!)
  lobe.topics.forEach((key, j) => layout.cells.set(key, sites.length === 1 ? lobe.cell : powerCell(j, sites, lobe.cell)))
}

function divide(layout: BrainLayout, which: (lobe: number) => boolean = () => true): void {
  const whole = wholeOf(layout)
  layout.lobes.forEach((lobe, i) => {
    if (!which(i)) return
    lobe.cell = powerCell(i, layout.lobes, whole)
    fold(layout, i)
  })
}

/** While a lobe is moved, only lobes within this many of its radii (plus the mean's) get new cells; `settleLobe` redoes all. */
const NEAR = 5

export function moveLobe(layout: BrainLayout, index: number, to: Point): void {
  const lobe = layout.lobes[index]
  const field = brainField('cerebrum')
  const from = { x: lobe.x, y: lobe.y }
  let { x, y } = to
  for (let i = 0; i < 12; i++) {
    const over = lobe.r - field.at(x / layout.scale, y / layout.scale) * layout.scale
    if (over <= 0.25) break
    const inward = field.gradient(x / layout.scale, y / layout.scale)
    x += inward.x * over
    y += inward.y * over
  }
  for (const key of lobe.topics) {
    const disc = layout.discs.get(key)!
    disc.x += x - lobe.x
    disc.y += y - lobe.y
  }
  lobe.x = x
  lobe.y = y
  const mean = layout.lobes.reduce((sum, l) => sum + l.r, 0) / layout.lobes.length
  const reach = NEAR * (lobe.r + mean)
  divide(layout, (i) => {
    const other = layout.lobes[i]
    return i === index || Math.hypot(other.x - x, other.y - y) < reach + other.r || Math.hypot(other.x - from.x, other.y - from.y) < reach + other.r
  })
  replaced(layout)
}

export function settleLobe(layout: BrainLayout, index: number): void {
  const field = brainField('cerebrum')
  const { scale, lobes } = layout
  type Node = SimulationNodeDatum & { i: number; r: number; x: number; y: number }
  const nodes: Node[] = lobes.map((lobe, i) => ({ i, r: lobe.r, x: lobe.x, y: lobe.y, ...(i === index ? { fx: lobe.x, fy: lobe.y } : {}) }))
  const simulation = forceSimulation(nodes)
    .stop()
    .alpha(0.5)
    .alphaDecay(0)
    .force('collide', forceCollide<Node>((n) => n.r + 0.5).iterations(3))
    .force('contain', () => {
      for (const node of nodes) {
        if (node.fx != null) continue
        const over = node.r - field.at(node.x / scale, node.y / scale) * scale
        if (over <= 0) continue
        const inward = field.gradient(node.x / scale, node.y / scale)
        node.vx! += inward.x * over
        node.vy! += inward.y * over
      }
    })
  // in rounds, each held near where it is, so that a push passes on through a crowd
  const settle = (): void => {
    for (let round = 0; round < ROOM_TICKS; round += 10) {
      const places = nodes.map((n) => ({ x: n.x, y: n.y }))
      simulation.force('x', forceX<Node>((n) => places[n.i].x).strength(0.02)).force('y', forceY<Node>((n) => places[n.i].y).strength(0.02))
      for (let i = 0; i < 10; i++) simulation.tick()
    }
  }
  settle()
  // where the others cannot make room it moves itself, or the next layout would move it away from where it was remembered
  const put = nodes[index]
  if (nodes.some((n) => n !== put && Math.hypot(n.x - put.x, n.y - put.y) < n.r + put.r - 1)) {
    put.fx = put.fy = null
    settle()
  }
  nodes.forEach((node, i) => {
    const lobe = lobes[i]
    for (const key of lobe.topics) {
      const disc = layout.discs.get(key)!
      disc.x += node.x - lobe.x
      disc.y += node.y - lobe.y
    }
    lobe.x = node.x
    lobe.y = node.y
  })
  divide(layout)
  replaced(layout)
}

export function moveTopic(layout: BrainLayout, key: number, to: Point): void {
  const index = layout.lobeOf.get(key)
  const disc = layout.discs.get(key)
  if (index === undefined || !disc) return
  const lobe = layout.lobes[index]
  let [x, y] = [to.x - lobe.x, to.y - lobe.y]
  const most = Math.max(0, lobe.r - reach(disc.r))
  const far = Math.hypot(x, y)
  if (far > most) [x, y] = [(x * most) / far, (y * most) / far]
  disc.x = lobe.x + x
  disc.y = lobe.y + y
  fold(layout, index)
  replaced(layout)
}

export function settleTopic(layout: BrainLayout, key: number): void {
  const index = layout.lobeOf.get(key)
  if (index === undefined) return
  const lobe = layout.lobes[index]
  const discs = lobe.topics.map((topic) => layout.discs.get(topic)!)
  type Node = SimulationNodeDatum & { i: number; r: number; x: number; y: number }
  const nodes: Node[] = discs.map((disc, i) => ({ i, r: disc.r, x: disc.x, y: disc.y, ...(disc.key === key ? { fx: disc.x, fy: disc.y } : {}) }))
  const simulation = forceSimulation(nodes)
    .stop()
    .alpha(0.5)
    .alphaDecay(0)
    .force('collide', forceCollide<Node>((n) => reach(n.r)).iterations(3))
    .force('within', () => {
      for (const node of nodes) {
        const far = Math.hypot(node.x - lobe.x, node.y - lobe.y)
        const over = far + reach(node.r) - lobe.r
        if (over <= 0 || far < 1e-6 || discs[node.i].key === key) continue
        node.vx! -= ((node.x - lobe.x) / far) * over
        node.vy! -= ((node.y - lobe.y) / far) * over
      }
    })
    .force('x', forceX<Node>((n) => discs[n.i].x).strength(0.05))
    .force('y', forceY<Node>((n) => discs[n.i].y).strength(0.05))
  for (let i = 0; i < 50; i++) simulation.tick()
  nodes.forEach((node, i) => {
    discs[i].x = node.x
    discs[i].y = node.y
  })
  fold(layout, index)
  replaced(layout)
}

/** In outline units, so that a brain that grew keeps its arrangement. */
export function brainPositions(layout: BrainLayout): GraphPositions {
  const round = (v: number): number => Math.round((v / layout.scale) * 100) / 100
  return Object.fromEntries([...layout.discs.values()].filter((d) => d.key !== LOOSE).map((d) => [d.key, [round(d.x), round(d.y)]]))
}
