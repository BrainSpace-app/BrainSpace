import type { CardGraph, CardGraphEdge } from '../../../shared/api'
import { BUNDLE_STRENGTH, bundledPath, linkMiddles, strandWidth, type Point } from '../edgeBundles'
import {
  CARD_RADIUS,
  discPositions,
  groupOpenness,
  layoutCards,
  layoutSteps,
  LOOSE,
  makeRoom,
  openness,
  replaced,
  type Area,
  type Box,
  type Disc,
  type GraphLayout,
  type Pair
} from '../graphLayout'
import type { Camera, DrawContext, Grab, GraphView, Hit, Scene, SceneOptions, Target } from './scene'

// The map: similar cards close together and linked, colored by topic, in levels. Zoomed out, each topic is a disc and
// the links between two topics one strand; a disc opens into its cards as it grows on screen (graphLayout.ts).

/** Topics with fewer cards get no name in the graph (they are still in the list). */
const MIN_NAMED_TOPIC = 3

/** How many strands between topics are drawn at most: the ones in view with the most links. */
const STRANDS = 200

/** How many single links are drawn at most, between cards of open topics and within them: the strongest pairs first. */
const LINKS = 4000

/**
 * Links are drawn in this many strengths, each as one path: a path per link, each with its own color, made a
 * thousand calls a frame, which WebKit passes to another process one by one.
 */
const STRENGTHS = 4

/** The links by strength: weakest first. */
function byStrength(edges: readonly CardGraphEdge[]): CardGraphEdge[][] {
  const parts: CardGraphEdge[][] = Array.from({ length: STRENGTHS }, () => [])
  for (const e of edges) parts[Math.min(STRENGTHS - 1, Math.max(0, Math.floor(e.similarity * STRENGTHS)))].push(e)
  return parts
}
/** The similarity a part of `byStrength` stands for: its middle. */
const strengthOf = (part: number): number => (part + 0.5) / STRENGTHS

/** A topic's color: hues spread by the golden angle, so neighbouring topic ids differ clearly. */
export const topicColor = (topic: number | null, alpha = 1): string =>
  topic === null || topic === LOOSE ? `hsla(0, 0%, 55%, ${alpha})` : `hsla(${(topic * 137.508) % 360}, 65%, 52%, ${alpha})`

/** A group of topics' color: a soft hue of its own, for the area under its topics. */
const groupColor = (group: number, alpha: number): string => `hsla(${(group * 137.508 + 200) % 360}, 35%, 55%, ${alpha})`

/** Room around a group's discs in its area, in world units. */
const AREA_PAD = 14

const lerp = (a: Point, b: Point, t: number): Point => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })
export const meets = (a: Box, b: Box): boolean => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top

/** The map of a laid-out graph. */
export function mapScene(layout: GraphLayout, graph: CardGraph, options: SceneOptions): Scene {
  const discs = [...layout.discs.values()]
  const cardsById = new Map(graph.nodes.map((n) => [n.id, n]))
  const topicsById = new Map(graph.topics.map((t) => [t.id, t]))
  // larger topics are named first
  const bySize = [...discs].sort((a, b) => b.cards.length - a.cards.length || a.key - b.key)
  // where each disc's cards lie in it: laid out the first time the disc opens
  const offsets = new Map<number, Map<number, Point>>()
  const cardOffsets = (disc: Disc): Map<number, Point> => {
    let m = offsets.get(disc.key)
    if (!m) {
      m = layoutCards(disc, layout.inner.get(disc.key) ?? [])
      offsets.set(disc.key, m)
    }
    return m
  }
  /** A card's place: in its disc's middle while the disc is closed, moving out to its own as the disc opens. */
  const cardPoint = (id: number, open: number): Point => {
    const disc = layout.discs.get(layout.keyOf.get(id)!)!
    if (open <= 0) return disc
    return lerp(disc, { x: disc.x + cardOffsets(disc).get(id)!.x, y: disc.y + cardOffsets(disc).get(id)!.y }, open)
  }
  const topicName = (key: number): string => (key === LOOSE ? 'no similar cards' : (topicsById.get(key)?.words.slice(0, 2).join(' · ') ?? ''))
  const groupsById = new Map(graph.groups.map((g) => [g.id, g]))
  const groupsBySize = [...layout.groups.values()].sort((a, b) => (groupsById.get(b.id)?.size ?? 0) - (groupsById.get(a.id)?.size ?? 0) || a.id - b.id)
  const groupName = (id: number): string => groupsById.get(id)?.words.slice(0, 2).join(' · ') ?? ''
  // the strands with the most links first: only the strongest in view are drawn
  const strongest = [...layout.pairs].sort((p, q) => q.edges.length - p.edges.length || p.a - q.a || p.b - q.b)
  // each pair's and each topic's links by strength, sorted when first drawn
  const pairLinks = new Map<Pair, CardGraphEdge[][]>()
  const innerLinks = new Map<number, CardGraphEdge[][]>()
  const linksOf = <K>(kept: Map<K, CardGraphEdge[][]>, key: K, edges: readonly CardGraphEdge[]): CardGraphEdge[][] => {
    let parts = kept.get(key)
    if (!parts) {
      parts = byStrength(edges)
      kept.set(key, parts)
    }
    return parts
  }
  // the names' widths, by font and text: measuring is slow
  const widths = new Map<string, number>()

  const boundsNow = (): Box =>
    discs.length
      ? {
          left: Math.min(...discs.map((d) => d.x - d.r)),
          right: Math.max(...discs.map((d) => d.x + d.r)),
          top: Math.min(...discs.map((d) => d.y - d.r)),
          bottom: Math.max(...discs.map((d) => d.y + d.r))
        }
      : { left: -1, right: 1, top: -1, bottom: 1 }
  // anew after discs were moved by hand
  let bounds = boundsNow()

  const middlesOf = (a: Disc, b: Disc): Point[] =>
    linkMiddles(
      [
        { topic: a.key, group: a.group },
        { topic: b.key, group: b.group }
      ],
      (key) => layout.discs.get(key),
      (group) => layout.groupMiddles.get(group)
    )

  function draw({ ctx: context, size, camera, seen, viewSize, ratio, theme, focus }: DrawContext): void {
    const { width, height } = size
    const k = camera.k
    const bundled = options.bundled()
    /** The links' paths: through their topics' and groups' middles when bundled, else straight. */
    const path = (from: Point, to: Point, middles: Point[], strength: number): void => {
      context.moveTo(from.x, from.y)
      if (!bundled || !middles.length) context.lineTo(to.x, to.y)
      else for (const { control, to: end } of bundledPath(from, to, middles, strength)) context.quadraticCurveTo(control.x, control.y, end.x, end.y)
    }
    context.translate(width / 2 + camera.x, height / 2 + camera.y)
    context.scale(k, k)
    const inView = (d: Disc): boolean => meets(seen, { left: d.x - d.r, right: d.x + d.r, top: d.y - d.r, bottom: d.y + d.r })
    const open = new Map(discs.map((d) => [d.key, openness(d.r, k)]))
    // the groups of topics: far out an area with a name each, opening into their topics as they grow on screen
    const groupOpen = new Map([...layout.groups.values()].map((g) => [g.id, groupOpenness(g.r, k, viewSize, graph.topics.length)]))
    /** How far a disc's group is open: 1 for a topic in no group. */
    const level = (d: Disc): number => (d.group === null ? 1 : groupOpen.get(d.group)!)
    const focusGroup = focus === null ? null : (layout.discs.get(focus)?.group ?? null)
    const shown = (key: number): number => (focus === null || key === focus ? 1 : 0.15)
    // like the roads of a map: the strongest strands in view, as many at any zoom
    let strands = 0
    let links = 0

    // the groups' areas: each its discs and some room around them, filled as one shape
    for (const area of layout.groups.values()) {
      if (!meets(seen, { left: area.x - area.r, right: area.x + area.r, top: area.y - area.r, bottom: area.y + area.r })) continue
      const dim = focusGroup !== null && area.id !== focusGroup
      context.fillStyle = groupColor(area.id, (dim ? 0.04 : 0.12) * (1 - 0.5 * groupOpen.get(area.id)!))
      context.beginPath()
      for (const key of area.topics) {
        const d = layout.discs.get(key)!
        context.moveTo(d.x + d.r + AREA_PAD, d.y)
        context.arc(d.x, d.y, d.r + AREA_PAD, 0, 2 * Math.PI)
      }
      context.fill()
    }

    // between groups, while they are closed: one strand each, the strongest in view
    let groupStrands = 0
    for (const pair of layout.groupPairs) {
      const [a, b] = [layout.groups.get(pair.a)!, layout.groups.get(pair.b)!]
      const closed = 1 - Math.min(groupOpen.get(a.id)!, groupOpen.get(b.id)!)
      if (closed <= 0) continue
      const box = { left: Math.min(a.x, b.x), right: Math.max(a.x, b.x), top: Math.min(a.y, b.y), bottom: Math.max(a.y, b.y) }
      if (!meets(seen, box)) continue
      const chosen = focusGroup !== null && (a.id === focusGroup || b.id === focusGroup)
      const fade = chosen ? 1 : Math.min(1, Math.max(0, (STRANDS - groupStrands) / (0.3 * STRANDS)))
      if (!chosen) groupStrands++
      if (fade <= 0) continue
      const dim = focusGroup !== null && !chosen
      context.strokeStyle = `rgba(110, 110, 110, ${(closed * fade * (dim ? 0.05 : 0.15 + 0.25 * Math.min(1, pair.links / 10))).toFixed(3)})`
      context.lineWidth = strandWidth(pair.links) / k
      context.beginPath()
      context.moveTo(a.x, a.y)
      context.lineTo(b.x, b.y)
      context.stroke()
    }

    // the discs: solid while closed, a faint ground under the cards once open
    for (const disc of discs) {
      if (!inView(disc)) continue
      const o = open.get(disc.key)!
      context.fillStyle = topicColor(disc.key, shown(disc.key) * (0.8 * (1 - o) + 0.08 * o))
      context.beginPath()
      context.arc(disc.x, disc.y, Math.max(disc.r, 2 / k), 0, 2 * Math.PI)
      context.fill()
    }

    // between topics, over the discs: one strand while both are discs, the single links once one of them opens
    context.lineCap = 'round'
    for (const pair of strongest) {
      if (!meets(seen, pair.box)) continue
      const [a, b] = [layout.discs.get(pair.a)!, layout.discs.get(pair.b)!]
      // within a closed group, or between groups while they are closed, the links stay in the groups' strands
      const shownHere = a.group !== null && a.group === b.group ? level(a) : Math.min(level(a), level(b))
      if (shownHere <= 0) continue
      // single links only between two open topics both in view: a link to a topic out of view stays in its strand
      const opened = inView(a) && inView(b) ? Math.min(open.get(a.key)!, open.get(b.key)!) : 0
      const dim = focus !== null && a.key !== focus && b.key !== focus
      const middles = middlesOf(a, b)
      const chosen = focus !== null && (a.key === focus || b.key === focus)
      // fading out toward the last strands drawn
      const fade = chosen ? 1 : Math.min(1, Math.max(0, (STRANDS - strands) / (0.3 * STRANDS)))
      if (opened < 1 && !chosen) strands++
      if (opened < 1 && fade > 0) {
        // a strand of one link is faint, one of many clear
        const strength = shownHere * fade * (dim ? 0.05 : 0.15 + 0.25 * Math.min(1, pair.edges.length / 5))
        context.strokeStyle = `rgba(110, 110, 110, ${(strength * (1 - opened)).toFixed(3)})`
        context.lineWidth = strandWidth(pair.edges.length) / k
        context.beginPath()
        // through the groups' middles only: the strand starts and ends in the discs' middles
        path(a, b, middles.slice(1, -1), BUNDLE_STRENGTH.between)
        context.stroke()
      }
      if (opened > 0 && fade > 0 && links < LINKS) {
        context.lineWidth = 1 / k
        links += pair.edges.length
        linksOf(pairLinks, pair, pair.edges).forEach((part, strength) => {
          if (!part.length) return
          context.strokeStyle = `rgba(128, 128, 128, ${((dim ? 0.04 : 0.08 + 0.3 * strengthOf(strength)) * opened * fade).toFixed(3)})`
          context.beginPath()
          for (const e of part) {
            const [ds, dt] = layout.keyOf.get(e.source) === a.key ? [a, b] : [b, a]
            path(cardPoint(e.source, open.get(ds.key)!), cardPoint(e.target, open.get(dt.key)!), middlesOf(ds, dt), BUNDLE_STRENGTH.between)
          }
          context.stroke()
        })
      }
    }

    for (const disc of discs) {
      if (!inView(disc)) continue
      const o = open.get(disc.key)!
      if (o <= 0) continue
      // within the topic: its links and its cards
      const inner = layout.inner.get(disc.key) ?? []
      if (inner.length && links < LINKS) {
        context.lineWidth = 1 / k
        links += inner.length
        const dim = focus !== null && disc.key !== focus
        linksOf(innerLinks, disc.key, inner).forEach((part, strength) => {
          if (!part.length) return
          context.strokeStyle = `rgba(128, 128, 128, ${((dim ? 0.04 : 0.12 + 0.4 * strengthOf(strength)) * o).toFixed(3)})`
          context.beginPath()
          for (const e of part) path(cardPoint(e.source, o), cardPoint(e.target, o), [disc], BUNDLE_STRENGTH.within)
          context.stroke()
        })
      }
      context.fillStyle = topicColor(disc.key, shown(disc.key) * o)
      context.beginPath()
      for (const id of disc.cards) {
        const p = cardPoint(id, o)
        context.moveTo(p.x + CARD_RADIUS, p.y)
        context.arc(p.x, p.y, CARD_RADIUS, 0, 2 * Math.PI)
      }
      context.fill()
    }
    context.setTransform(ratio, 0, 0, ratio, 0, 0)

    // The names, in screen pixels: of closed groups over their middles, then of topics, over a closed disc, above an
    // open one. Larger ones come first, and a name that would overlap one already drawn is left out, so more names
    // appear as you zoom in. A chosen topic always shows.
    context.textAlign = 'center'
    context.textBaseline = 'middle'
    context.lineJoin = 'round'
    context.lineWidth = 3
    const placed: Box[] = []
    /** Draws a name at (x, y) unless it would overlap one already drawn or lie out of view. */
    const name = (text: string, x: number, y: number, alpha: number): void => {
      if (alpha <= 0.05) return
      const key = `${context.font}\n${text}`
      let wide = widths.get(key)
      if (wide === undefined) {
        wide = context.measureText(text).width
        widths.set(key, wide)
      }
      const half = wide / 2 + 4
      const box = { left: x - half, top: y - 10, right: x + half, bottom: y + 10 }
      if (alpha <= 0.05 || box.right < 0 || box.left > width || box.bottom < 0 || box.top > height) return
      if (placed.some((p) => meets(box, p))) return
      placed.push(box)
      context.globalAlpha = alpha
      context.strokeStyle = theme.halo
      context.strokeText(text, x, y)
      context.fillStyle = theme.text
      context.fillText(text, x, y)
    }
    const screen = (p: Point): Point => ({ x: p.x * k + width / 2 + camera.x, y: p.y * k + height / 2 + camera.y })

    context.font = `700 14px ${theme.font}`
    for (const area of groupsBySize) {
      const at = screen(area)
      name(groupName(area.id), at.x, at.y, 1 - groupOpen.get(area.id)!)
    }
    context.font = `600 12px ${theme.font}`
    const order = focus === null ? bySize : [...bySize.filter((d) => d.key === focus), ...bySize.filter((d) => d.key !== focus)]
    for (const disc of order) {
      if (disc.cards.length < MIN_NAMED_TOPIC && disc.key !== focus) continue
      const o = open.get(disc.key)!
      const at = screen({ x: disc.x, y: disc.y - disc.r * o })
      // inside a closed group only the group is named
      const inGroup = disc.group === null || disc.key === focus ? 1 : groupOpen.get(disc.group)!
      name(topicName(disc.key), at.x, at.y - 10 * o, inGroup * (focus === null || disc.key === focus ? 1 : 0.35))
    }
    context.globalAlpha = 1
  }

  /** What is at a point of the world: a card of an open disc, a closed disc, or a closed group. */
  function hit({ x, y }: Point, camera: Camera, viewSize: number): Hit | null {
    const disc = discs.find((d) => Math.hypot(d.x - x, d.y - y) <= Math.max(d.r, 4 / camera.k))
    if (!disc) {
      // the room around a closed group's discs
      const area = [...layout.groups.values()].find(
        (g) =>
          groupOpenness(g.r, camera.k, viewSize, graph.topics.length) < 0.5 &&
          g.topics.some((key) => {
            const d = layout.discs.get(key)!
            return Math.hypot(d.x - x, d.y - y) <= d.r + AREA_PAD
          })
      )
      return area ? { kind: 'group', id: area.id } : null
    }
    const o = openness(disc.r, camera.k)
    if (o < 0.5) return { kind: 'topic', key: disc.key }
    let best: { card: number; distance: number } | null = null
    for (const id of disc.cards) {
      const p = cardPoint(id, o)
      const distance = Math.hypot(p.x - x, p.y - y)
      if (distance <= CARD_RADIUS + 3 / camera.k && (!best || distance < best.distance)) best = { card: id, distance }
    }
    return best && { kind: 'card', id: best.card }
  }

  function describe(under: Hit): string {
    if (under.kind === 'card') return cardsById.get(under.id)?.label || 'Card'
    if (under.kind === 'group') {
      const group = groupsById.get(under.id)
      return `${group?.words.join(', ') ?? ''} · ${layout.groups.get(under.id)?.topics.length ?? 0} topics · ${group?.size ?? 0} cards`
    }
    const words = under.key === LOOSE ? 'Cards like no other card' : (topicsById.get(under.key)?.words.join(', ') ?? '')
    return `${words} · ${layout.discs.get(under.key)?.cards.length ?? 0} cards`
  }

  function target(under: Hit): Target | null {
    if (under.kind === 'card') return null
    if (under.kind === 'group') {
      const area: Area | undefined = layout.groups.get(under.id)
      // so that its topics show
      return area ? { x: area.x, y: area.y, r: area.r, most: 4 } : null
    }
    const disc = layout.discs.get(under.key)
    // not so close that the cards grow large (unless that is what it takes to open the disc)
    return disc ? { x: disc.x, y: disc.y, r: disc.r, most: Math.max(2, 45 / disc.r) } : null
  }

  /** Picks up a topic's disc (also by one of its cards), or all discs of a closed group, to move them. */
  function grab(under: Hit, at: Point): Grab | null {
    const keys = under.kind === 'group' ? (layout.groups.get(under.id)?.topics ?? []) : [under.kind === 'card' ? layout.keyOf.get(under.id)! : under.key]
    const held = keys.flatMap((key) => {
      const disc = layout.discs.get(key)
      return disc ? [{ disc, x: disc.x - at.x, y: disc.y - at.y }] : []
    })
    if (!held.length) return null
    return {
      move(to) {
        for (const { disc, x, y } of held) {
          disc.x = to.x + x
          disc.y = to.y + y
        }
        replaced(layout)
        bounds = boundsNow()
      },
      drop() {
        makeRoom(layout, keys)
        bounds = boundsNow()
      }
    }
  }

  return {
    get bounds() {
      return bounds
    },
    draw,
    hit,
    describe,
    target,
    grab
  }
}

/** The map as a view of the card graph. */
export const mapView: GraphView<GraphLayout> = {
  id: 'map',
  label: 'Map',
  bundling: true,
  motion: false,
  strengths: false,
  layout: layoutSteps,
  positions: discPositions,
  scene: mapScene,
  topicColor: (_layout, topic) => topicColor(topic)
}
