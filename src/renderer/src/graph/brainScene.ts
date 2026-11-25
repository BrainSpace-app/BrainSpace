import type { CardGraph, CardGraphEdge } from '../../../shared/api'
import { BUNDLE_STRENGTH, bundledPath, linkMiddles, strandWidth, type Point } from '../edgeBundles'
import { CARD_RADIUS, groupOpenness, layoutCards, LOOSE, mix, openness, type Box, type Disc, type Pair } from '../graphLayout'
import { brainPositions, brainSteps, moveLobe, moveTopic, settleLobe, settleTopic, type BrainLayout, type Lobe } from './brainLayout'
import { BRAIN_PARTS, boxOf, contains } from './brainOutline'
import { meets } from './mapScene'
import { inside, powerCell } from './powerCells'
import { impulsesAt } from './pulses'
import { foliaField, relief, waveField, WINDING_REACH, windingBorders, windingCell, type Wave } from './sulci'
import type { Camera, DeckLook, DrawContext, Grab, GraphView, Hit, OverlayContext, Recent, Scene, SceneEvent, SceneOptions, Strengths, Target, Theme } from './scene'

// The card graph as one brain: each group of topics is a lobe, opening into its topics (folds) and those into their cards (neurons).
// Laid out by brainLayout.ts; the colors are the --brain-* variables in styles.css, for light and dark.

const MIN_NAMED_TOPIC = 3
// at most this many fibres between topics are drawn: the ones in view with the most links
const STRANDS = 30
// a lobe or a topic is named once its radius on screen is this many pixels, so that the name fits in it
const NAMED_LOBE = 26
const NAMED_FOLD = 15
const LINKS = 4000
// links are drawn in this many strengths, each as one path
const STRENGTHS = 4
// half a groove's width: `most` in world units, and for a small brain (shown larger) at most `share` of the outline's unit
const LOBE_GROOVE = { most: 1.3, share: 0.4 }
const FOLD_GROOVE = { most: 0.55, share: 0.18 }
// the grooves are at least this wide on screen, in pixels
const LOBE_LINE = 1.6
const FOLD_LINE = 1.1
// a groove's soft shoulder: this much wider than the groove, and this strong
const SHOULDER = { width: 2.6, alpha: 0.2 }
// how far apart the furrows are, in outline units (the brain is about 100 wide), however many topics it has
const GYRUS = 5.5
// how far aside a border winds, as a share of GYRUS
const WINDING = 0.3
// a picture made once, `columns` pixels across; shown fully while a gyrus is up to `shown` pixels on screen, and gone at `gone`
const FURROWS = { columns: 1100, period: 2.2, width: 0.18, shadow: 0.5, light: 0.45, shown: 40, gone: 95 }
// the cerebellum's fine folds, with `period` as a share of a gyrus
const FOLIA = { columns: 420, period: 0.65 }
// how dark a groove's middle is
const DEEP = 0.22
// in screen pixels
const FIBRE_WIDTH = 5
// lobes are few and large: fewer, thinner fibres between them, so that they do not cover the brain
const LOBE_STRANDS = 16
const LOBE_FIBRE_WIDTH = 3
// how far a fibre bows aside, as a share of its length
const BOW = 0.14
// the largest lobes are named however small they are on screen: something to find one's way by
const ALWAYS_NAMED = 8

// links that impulses may travel along: of an open topic, and of all open topics in view together
const SYNAPSES = 12
const SYNAPSES_IN_VIEW = 60
// the glow in screen pixels across; TAIL: how far behind it its two followers come, as a share of the way
const GLOW = 16
const TAIL = 0.035
const BURSTS = 14
const BURST_MS = 750
const BURST_GAP_MS = 35
const RIPPLE_MS = 520
// how far a click's ripple spreads, in screen pixels
const RIPPLE = 30

// A card is drawn in a step by its strength, the last with a halo, and as a ring if not studied. A fold or a lobe is FAINTEST
// until studied, keeps up to STUDIED by how many were even if forgotten, and is fully colored as its cards are remembered on
// average from MASTERY.from to MASTERY.to: what is known stands out, and what was learned once still shows.
const STRENGTH_STEPS = [0.6, 0.8, 0.9]
const STEP_ALPHA = [0.34, 0.56, 0.8, 1]
const FAINTEST = 0.14
const STUDIED = 0.55
const MASTERY = { from: 0.5, to: 0.9 }
const HALO = 1.9
// the most recent SPARKLES cards answered sparkle: `size` in pixels, times in ms; fully bright for `fresh`, then half as bright every `half`
const SPARKLES = 60
const SPARKLE = { size: 22, period: 1700, fresh: 3_600_000, half: 86_400_000, faintest: 0.15 }
// folds with cards answered recently light up so that they show from afar, as on a scan of a brain at work; `period` in ms
const BREATH = { most: 24, period: 2800, strength: 0.42 }
const stepOf = (strength: number): number => STRENGTH_STEPS.filter((from) => strength >= from).length

/** A bowed line from `a` past `c` to `b`, in world units. */
interface Route {
  a: Point
  c: Point
  b: Point
}
const along = ({ a, c, b }: Route, t: number): Point => ({
  x: (1 - t) * (1 - t) * a.x + 2 * (1 - t) * t * c.x + t * t * b.x,
  y: (1 - t) * (1 - t) * a.y + 2 * (1 - t) * t * c.y + t * t * b.y
})
// the same bow as the fibres are drawn with
const bowed = (a: Point, b: Point, turn: boolean): Route => {
  const aside = turn ? BOW : -BOW
  return { a, c: { x: (a.x + b.x) / 2 - (b.y - a.y) * aside, y: (a.y + b.y) / 2 + (b.x - a.x) * aside }, b }
}
// in screen pixels
const OUTLINE = 1.5

// the regions that color the lobes, by their middles in outline units: frontal, top, parietal, occipital, temporal
const REGIONS: readonly Point[] = [
  { x: 19, y: 32 },
  { x: 43, y: 17 },
  { x: 69, y: 21 },
  { x: 87, y: 39 },
  { x: 47, y: 53 }
]

interface Palette {
  tissue: string
  groove: string
  outline: string
  /** as "r g b", to draw with any alpha */
  fibre: string
  loose: string
  looseNeuron: string
  impulse: string
  /** both as "r g b" */
  sulcus: string
  ridge: string
  hues: number[]
  lobe: { s: number; l: number }
  neuron: { s: number; l: number }
}

const palettes = new WeakMap<Theme, Palette>()
function paletteOf(theme: Theme): Palette {
  let palette = palettes.get(theme)
  if (!palette) {
    const value = (name: string): string => theme.value(name)
    const number = (name: string, fallback: number): number => {
      const read = parseFloat(value(name))
      return Number.isFinite(read) ? read : fallback
    }
    palette = {
      tissue: value('--brain-tissue'),
      groove: value('--brain-groove'),
      outline: value('--brain-outline'),
      fibre: value('--brain-fibre'),
      loose: value('--brain-loose'),
      looseNeuron: value('--brain-loose-neuron'),
      impulse: value('--brain-impulse'),
      sulcus: value('--brain-sulcus'),
      ridge: value('--brain-ridge'),
      hues: DEFAULT_HUES.map((hue, i) => number(`--brain-hue-${i + 1}`, hue)),
      lobe: { s: number('--brain-lobe-s', 58), l: number('--brain-lobe-l', 76) },
      neuron: { s: number('--brain-neuron-s', 62), l: number('--brain-neuron-l', 42) }
    }
    palettes.set(theme, palette)
  }
  return palette
}
const DEFAULT_HUES = [212, 172, 40, 345, 130]
// a deck's brain: its hue turned this far in each region, so that neighbouring regions differ
const REGION_TURNS = [-50, -12, 25, -30, 55]
// lobes of several subdecks: as far, so that each subdeck's lobes keep near its hue
const SUBDECK_TURNS = 0.35

export interface LobeColor {
  region: number
  /** its deck's hue turned for its region, in degrees; null: the region's own hue */
  hue: number | null
  /** a turn of the hue in degrees and a step of the lightness in percent, to set it off from its neighbours */
  turn: number
  step: number
}

/** Each lobe's deck: the one right under the shown deck that holds most of its cards. */
function lobeDecks(layout: BrainLayout, look: DeckLook, cards: CardGraph['nodes']): number[] {
  const deckOf = new Map(cards.map((card) => [card.id, look.under(card.deckId)]))
  return layout.lobes.map((lobe) => {
    const counts = new Map<number, number>()
    for (const key of lobe.topics) {
      for (const card of layout.discs.get(key)!.cards) {
        const deck = deckOf.get(card)
        if (deck !== undefined) counts.set(deck, (counts.get(deck) ?? 0) + 1)
      }
    }
    const [most] = [...counts].sort((a, b) => b[1] - a[1] || a[0] - b[0])
    return most?.[0] ?? look.shown ?? 0
  })
}

/**
 * A lobe takes the color of its nearest region; a brain of few lobes gives each a region of its own, so that they differ
 * clearly. With a look, the colors are its deck's hue turned for the region: one deck's brain in hues around its own,
 * or the lobes of several subdecks each near its subdeck's.
 */
export function lobeColors(layout: BrainLayout, look?: DeckLook, cards: CardGraph['nodes'] = []): LobeColor[] {
  const place = (lobe: Lobe): Point => ({ x: lobe.x / layout.scale, y: lobe.y / layout.scale })
  const region = new Array<number>(layout.lobes.length).fill(-1)
  if (layout.lobes.length <= REGIONS.length) {
    const pairs = layout.lobes
      .flatMap((lobe, i) => REGIONS.map((r, j) => ({ i, j, d: Math.hypot(place(lobe).x - r.x, place(lobe).y - r.y) })))
      .sort((a, b) => a.d - b.d || a.i - b.i || a.j - b.j)
    const taken = new Set<number>()
    for (const { i, j } of pairs) {
      if (region[i] >= 0 || taken.has(j)) continue
      region[i] = j
      taken.add(j)
    }
  } else {
    layout.lobes.forEach((lobe, i) => {
      const at = place(lobe)
      let best = 0
      REGIONS.forEach((r, j) => {
        if (Math.hypot(at.x - r.x, at.y - r.y) < Math.hypot(at.x - REGIONS[best].x, at.y - REGIONS[best].y)) best = j
      })
      region[i] = best
    })
  }
  const decks = look && lobeDecks(layout, look, cards)
  const turns = decks && new Set(decks).size > 1 ? SUBDECK_TURNS : 1
  return layout.lobes.map((lobe, i) => {
    // by its first topic, whose id stays the same between openings
    const h = mix(lobe.topics[0] + 17)
    const hue = look && decks ? look.hue(decks[i]) + turns * REGION_TURNS[region[i]] : null
    return { region: region[i], hue, turn: ((h % 5) - 2) * 4, step: (((h >>> 8) % 4) - 1.5) * 3.2 }
  })
}

const foldStep = (topic: number): number => ((mix(topic + 101) % 3) - 1) * 2.6

const hsl = (h: number, s: number, l: number): string => `hsl(${((h % 360) + 360) % 360} ${Math.min(100, Math.max(0, s))}% ${Math.min(100, Math.max(0, l))}%)`

function linePath(lines: readonly (readonly Point[])[], close: boolean): Path2D {
  const path = new Path2D()
  for (const line of lines) {
    line.forEach((p, i) => (i ? path.lineTo(p.x, p.y) : path.moveTo(p.x, p.y)))
    if (close) path.closePath()
  }
  return path
}

function polygonPath(polygon: readonly Point[]): Path2D {
  const path = new Path2D()
  polygon.forEach((p, i) => (i ? path.lineTo(p.x, p.y) : path.moveTo(p.x, p.y)))
  path.closePath()
  return path
}

function byStrength(edges: readonly CardGraphEdge[]): CardGraphEdge[][] {
  const parts: CardGraphEdge[][] = Array.from({ length: STRENGTHS }, () => [])
  for (const e of edges) parts[Math.min(STRENGTHS - 1, Math.max(0, Math.floor(e.similarity * STRENGTHS)))].push(e)
  return parts
}
const strengthOf = (part: number): number => (part + 0.5) / STRENGTHS

const lerp = (a: Point, b: Point, t: number): Point => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })

export function brainTopicColor(layout: BrainLayout, colors: readonly LobeColor[], topic: number | null): string {
  const lobe = topic === null ? undefined : layout.lobeOf.get(topic)
  if (lobe === undefined) return 'var(--brain-loose-neuron)'
  const { region, hue, turn } = colors[lobe]
  const turned = hue === null ? `calc(var(--brain-hue-${region + 1}, ${DEFAULT_HUES[region]}) + ${turn})` : `${Math.round((((hue + turn) % 360) + 360) % 360)}`
  return `hsl(${turned} var(--brain-neuron-s, 62%) var(--brain-neuron-l, 42%))`
}

export function brainScene(layout: BrainLayout, graph: CardGraph, options: SceneOptions = { bundled: () => true, strengths: () => null }): Scene {
  const discs = [...layout.discs.values()]
  const looseDisc = layout.discs.get(LOOSE) ?? null
  const cardsById = new Map(graph.nodes.map((n) => [n.id, n]))
  const topicsById = new Map(graph.topics.map((t) => [t.id, t]))
  const groupsById = new Map(graph.groups.map((g) => [g.id, g]))
  // anew after a lobe was moved by hand: it takes the color of where it lies
  const colorsNow = (): LobeColor[] => lobeColors(layout, options.look, graph.nodes)
  let colors = colorsNow()
  const bySize = [...discs].sort((a, b) => b.cards.length - a.cards.length || a.key - b.key)
  const groupsBySize = [...layout.groups.values()].sort((a, b) => (groupsById.get(b.id)?.size ?? 0) - (groupsById.get(a.id)?.size ?? 0) || a.id - b.id)
  const strongest = [...layout.pairs].sort((p, q) => q.edges.length - p.edges.length || p.a - q.a || p.b - q.b)
  const topicName = (key: number): string => (key === LOOSE ? 'no similar cards' : (topicsById.get(key)?.words.slice(0, 2).join(' · ') ?? ''))
  const groupName = (id: number): string => groupsById.get(id)?.words.slice(0, 2).join(' · ') ?? ''

  const offsets = new Map<number, Map<number, Point>>()
  const cardOffsets = (disc: Disc): Map<number, Point> => {
    let m = offsets.get(disc.key)
    if (!m) {
      m = layoutCards(disc, layout.inner.get(disc.key) ?? [])
      offsets.set(disc.key, m)
    }
    return m
  }
  const cardPoint = (id: number, open: number): Point => {
    const disc = layout.discs.get(layout.keyOf.get(id)!)!
    if (open <= 0) return disc
    const offset = cardOffsets(disc).get(id)!
    return lerp(disc, { x: disc.x + offset.x, y: disc.y + offset.y }, open)
  }

  const boxesNow = (): Box[] => layout.lobes.map((lobe) => (lobe.cell.length ? boxOf(lobe.cell) : { left: 0, right: 0, top: 0, bottom: 0 }))
  // anew after lobes or topics were moved by hand, like the paths below
  let lobeBoxes = boxesNow()
  const partBoxes = Object.fromEntries(BRAIN_PARTS.map((part) => [part, boxOf(layout.parts[part])])) as Record<(typeof BRAIN_PARTS)[number], Box>
  const bounds: Box = {
    left: Math.min(...BRAIN_PARTS.map((p) => partBoxes[p].left)),
    right: Math.max(...BRAIN_PARTS.map((p) => partBoxes[p].right)),
    top: Math.min(...BRAIN_PARTS.map((p) => partBoxes[p].top)),
    bottom: Math.max(...BRAIN_PARTS.map((p) => partBoxes[p].bottom))
  }

  // the paths, made when first drawn (and not at all in the tests, where there is no canvas)
  const groove = (width: { most: number; share: number }): number => Math.min(width.most, width.share * layout.scale)
  let partPaths: Record<string, Path2D> | null = null
  // in world units
  const gyrus = GYRUS * layout.scale
  // each deck's brain is furrowed in its own pattern
  const seed = (options.look?.shown ?? 0) + 1
  const wave: Wave = { length: 2 * gyrus, amplitude: WINDING * gyrus }
  const windingReach = WINDING_REACH * wave.amplitude
  const cached = <K>(kept: Map<K, Path2D>, key: K, make: () => Path2D): Path2D => {
    let path = kept.get(key)
    if (!path) {
      path = make()
      kept.set(key, path)
    }
    return path
  }
  const lobePaths = new Map<number, Path2D>()
  const foldPaths = new Map<number, Path2D>()
  const groovePaths = new Map<string, Path2D>()
  const lobePath = (i: number): Path2D => cached(lobePaths, i, () => linePath([windingCell(layout.lobes[i].cell, wave)], true))
  // cut from the lobe's cell grown past its winding border, so that the folds, drawn within it, fill it to that border
  const foldCellsMade = new Map<number, Map<number, Point[]>>()
  const foldCells = (i: number): Map<number, Point[]> => {
    let cells = foldCellsMade.get(i)
    if (!cells) {
      const lobe = layout.lobes[i]
      const sites = lobe.topics.map((key) => layout.discs.get(key)!)
      // each side moves out at least this far, as each lies at least the lobe's radius from its middle
      const grow = 1 + (2 * wave.amplitude + 2 * groove(LOBE_GROOVE)) / Math.max(lobe.r, 1e-6)
      const grown = lobe.cell.map((p) => ({ x: lobe.x + (p.x - lobe.x) * grow, y: lobe.y + (p.y - lobe.y) * grow }))
      cells = new Map(lobe.topics.map((key, j) => [key, sites.length === 1 ? lobe.cell : powerCell(j, sites, grown)]))
      foldCellsMade.set(i, cells)
    }
    return cells
  }
  const foldPath = (key: number): Path2D =>
    cached(foldPaths, key, () => linePath([windingCell(foldCells(layout.lobeOf.get(key)!).get(key) ?? [], wave)], true))
  const lobeGrooves = (): Path2D =>
    cached(groovePaths, 'lobes', () => linePath(windingBorders(layout.lobes.map((l) => l.cell).filter((c) => c.length), wave), false))
  const foldGrooves = (i: number): Path2D => cached(groovePaths, `folds ${i}`, () => linePath(windingBorders([...foldCells(i).values()], wave), false))
  const furrowImages = new Map<'cerebrum' | 'cerebellum', { palette: Palette; canvas: HTMLCanvasElement }>()
  const furrowPicture = (palette: Palette, part: 'cerebrum' | 'cerebellum'): HTMLCanvasElement => {
    const made = furrowImages.get(part)
    if (made?.palette === palette) return made.canvas
    const box = partBoxes[part]
    const columns = part === 'cerebrum' ? FURROWS.columns : FOLIA.columns
    const rows = Math.max(1, Math.round((columns * (box.bottom - box.top)) / (box.right - box.left)))
    // a wave's zero lines lie about half a wave apart: a wave is about two gyri long, in the picture's pixels
    const period = ((part === 'cerebrum' ? FURROWS.period : FOLIA.period) * gyrus * columns) / (box.right - box.left)
    // the cerebellum's in bows around where it meets the stem: its upper front
    const field = part === 'cerebrum' ? waveField(columns, rows, period, 24, seed) : foliaField(columns, rows, period, { x: 0.1 * columns, y: 0 }, seed + 1)
    const lit = relief(field, columns, rows, period, FURROWS.width)
    const canvas = document.createElement('canvas')
    canvas.width = columns
    canvas.height = rows
    const picture = canvas.getContext('2d')!
    const image = picture.createImageData(columns, rows)
    const [dark, light] = [palette.sulcus, palette.ridge].map((rgb) => rgb.split(' ').map(Number))
    const data = image.data
    for (let i = 0; i < lit.length; i++) {
      const v = lit[i]
      const color = v < 0 ? dark : light
      data[4 * i] = color[0]
      data[4 * i + 1] = color[1]
      data[4 * i + 2] = color[2]
      data[4 * i + 3] = 255 * (v < 0 ? -v * FURROWS.shadow : v * FURROWS.light)
    }
    picture.putImageData(image, 0, 0)
    furrowImages.set(part, { palette, canvas })
    return canvas
  }
  const furrowedAt = (k: number): number => Math.min(1, Math.max(0, (FURROWS.gone - gyrus * k) / (FURROWS.gone - FURROWS.shown)))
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
  const widths = new Map<string, number>()

  type Known = { remembered: number; studied: number }
  let remembered: { of: Strengths; topic: Map<number, Known>; lobe: Known[] } | null = null
  const rememberedBy = (strengths: Strengths): NonNullable<typeof remembered> => {
    if (remembered?.of !== strengths) {
      const sums = layout.lobes.map(() => ({ sum: 0, studied: 0, cards: 0 }))
      const topic = new Map<number, Known>()
      const share = (part: number, cards: number): number => (cards ? part / cards : 0)
      for (const disc of discs) {
        let [sum, studied] = [0, 0]
        for (const id of disc.cards) {
          const strength = strengths.get(id)
          if (strength == null) continue
          sum += strength
          studied++
        }
        topic.set(disc.key, { remembered: share(sum, disc.cards.length), studied: share(studied, disc.cards.length) })
        const lobe = layout.lobeOf.get(disc.key)
        if (lobe === undefined) continue
        sums[lobe].sum += sum
        sums[lobe].studied += studied
        sums[lobe].cards += disc.cards.length
      }
      remembered = { of: strengths, topic, lobe: sums.map((s) => ({ remembered: share(s.sum, s.cards), studied: share(s.studied, s.cards) })) }
    }
    return remembered
  }

  // the fibres in view that impulses travel along, strongest first, as last drawn
  let routes: Route[] = []
  let bursts: { route: Route; start: number }[] = []
  let ripples: { hit: Hit; start: number }[] = []
  const neighbours = new Map<number, { other: number; count: number }[]>()
  for (const pair of layout.pairs) {
    for (const [from, to] of [[pair.a, pair.b], [pair.b, pair.a]]) {
      const list = neighbours.get(from) ?? []
      list.push({ other: to, count: pair.edges.length })
      neighbours.set(from, list)
    }
  }
  const lobeOfGroup = new Map(layout.lobes.flatMap((lobe, i) => (lobe.group === null ? [] : [[lobe.group, i] as const])))
  let glow: { palette: Palette; image: HTMLCanvasElement } | null = null
  let sparkle: { palette: Palette; image: HTMLCanvasElement } | null = null
  const sparkleOf = (palette: Palette): HTMLCanvasElement => {
    if (sparkle?.palette !== palette) {
      const half = SPARKLE.size
      const image = document.createElement('canvas')
      image.width = image.height = 2 * half
      const context = image.getContext('2d')!
      const gradient = context.createRadialGradient(half, half, 0, half, half, half)
      gradient.addColorStop(0, palette.impulse)
      gradient.addColorStop(1, `rgb(${palette.ridge} / 0)`)
      context.globalAlpha = 0.55
      context.fillStyle = gradient
      context.fillRect(0, 0, 2 * half, 2 * half)
      context.globalAlpha = 1
      context.fillStyle = `rgb(${palette.ridge})`
      context.beginPath()
      for (let i = 0; i < 8; i++) {
        const [angle, reach] = [(i * Math.PI) / 4 - Math.PI / 2, i % 2 ? 0.14 * half : 0.95 * half]
        context.lineTo(half + reach * Math.cos(angle), half + reach * Math.sin(angle))
      }
      context.fill()
      sparkle = { palette, image }
    }
    return sparkle.image
  }
  let latest: { of: Recent; cards: { id: number; at: number }[] } | null = null
  const latestOf = (recent: Recent): { id: number; at: number }[] => {
    if (latest?.of !== recent) {
      const cards = [...recent].filter(([id]) => layout.keyOf.has(id)).map(([id, at]) => ({ id, at }))
      latest = { of: recent, cards: cards.sort((a, b) => b.at - a.at || a.id - b.id).slice(0, SPARKLES) }
    }
    return latest.cards
  }
  const glowOf = (palette: Palette): HTMLCanvasElement => {
    if (glow?.palette !== palette) {
      const image = document.createElement('canvas')
      image.width = image.height = 2 * GLOW
      const context = image.getContext('2d')!
      const gradient = context.createRadialGradient(GLOW, GLOW, 0, GLOW, GLOW, GLOW)
      gradient.addColorStop(0, `rgb(${palette.ridge})`)
      gradient.addColorStop(0.22, palette.impulse)
      gradient.addColorStop(1, `rgb(${palette.ridge} / 0)`)
      context.fillStyle = gradient
      context.globalAlpha = 0.95
      context.fillRect(0, 0, 2 * GLOW, 2 * GLOW)
      glow = { palette, image }
    }
    return glow.image
  }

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
    const palette = paletteOf(theme)
    const strengths = options.strengths()
    const known = strengths && rememberedBy(strengths)
    const lit = (of: Known | undefined): number => {
      if (!known) return 1
      const t = Math.min(1, Math.max(0, ((of?.remembered ?? 0) - MASTERY.from) / (MASTERY.to - MASTERY.from)))
      return Math.min(1, FAINTEST + (STUDIED - FAINTEST) * Math.sqrt(of?.studied ?? 0) + (1 - STUDIED) * t * t * (3 - 2 * t))
    }
    partPaths ??= Object.fromEntries(BRAIN_PARTS.map((part) => [part, polygonPath(layout.parts[part])]))
    context.translate(width / 2 + camera.x, height / 2 + camera.y)
    context.scale(k, k)
    const inView = (d: Disc): boolean => meets(seen, { left: d.x - d.r, right: d.x + d.r, top: d.y - d.r, bottom: d.y + d.r })
    const open = new Map(discs.map((d) => [d.key, openness(d.r, k)]))
    const groupOpen = new Map([...layout.groups.values()].map((g) => [g.id, groupOpenness(g.r, k, viewSize, graph.topics.length)]))
    const level = (d: Disc): number => (d.group === null ? 1 : groupOpen.get(d.group)!)
    const focusLobe = focus === null ? undefined : layout.lobeOf.get(focus)
    const focusGroup = focus === null ? null : (layout.discs.get(focus)?.group ?? null)
    const hueOf = ({ region, hue, turn }: LobeColor): number => (hue ?? palette.hues[region]) + turn
    const lobeColor = (i: number): string => hsl(hueOf(colors[i]), palette.lobe.s, palette.lobe.l + colors[i].step)
    const foldColor = (key: number): string => {
      const color = colors[layout.lobeOf.get(key)!]
      return hsl(hueOf(color), palette.lobe.s + 4, palette.lobe.l + color.step + foldStep(key))
    }
    const neuronColor = (key: number): string => (key === LOOSE ? palette.looseNeuron : hsl(hueOf(colors[layout.lobeOf.get(key)!]), palette.neuron.s, palette.neuron.l))
    context.lineJoin = 'round'
    context.lineCap = 'round'
    const fibres: { route: Route; strength: number }[] = []
    const synapses: Route[] = []

    // the stem and the cerebellum lie behind the cerebrum
    for (const part of ['stem', 'cerebellum'] as const) {
      if (!meets(seen, partBoxes[part])) continue
      context.globalAlpha = focus === null || (part === 'cerebellum' && focus === LOOSE) ? 1 : 0.5
      context.fillStyle = part === 'cerebellum' && looseDisc ? palette.loose : palette.tissue
      context.fill(partPaths[part])
      context.globalAlpha = 1
      if (part === 'cerebellum') {
        const box = partBoxes.cerebellum
        context.save()
        context.clip(partPaths.cerebellum)
        context.globalAlpha = 0.25 + 0.75 * furrowedAt(k)
        context.drawImage(furrowPicture(palette, 'cerebellum'), box.left, box.top, box.right - box.left, box.bottom - box.top)
        context.globalAlpha = 1
        context.restore()
      }
      context.strokeStyle = palette.outline
      context.lineWidth = OUTLINE / k
      context.stroke(partPaths[part])
    }

    // the grooves' color under everything, the lobes over it
    if (meets(seen, partBoxes.cerebrum)) {
      context.save()
      context.clip(partPaths.cerebrum)
      context.fillStyle = layout.lobes.length ? palette.groove : palette.tissue
      context.fill(partPaths.cerebrum)
      const lobeLine = Math.max(2 * groove(LOBE_GROOVE), LOBE_LINE / k)
      const foldLine = Math.max(2 * groove(FOLD_GROOVE), FOLD_LINE / k)
      const furrows = (path: Path2D, width: number, alpha: number): void => {
        if (alpha <= 0.01) return
        context.strokeStyle = palette.groove
        context.globalAlpha = SHOULDER.alpha * alpha
        context.lineWidth = SHOULDER.width * width
        context.stroke(path)
        context.globalAlpha = alpha
        context.lineWidth = width
        context.stroke(path)
        context.strokeStyle = `rgb(${palette.sulcus} / ${(DEEP * alpha).toFixed(3)})`
        context.globalAlpha = 1
        context.lineWidth = 0.45 * width
        context.stroke(path)
      }
      layout.lobes.forEach((lobe, i) => {
        if (!lobe.cell.length || !meets(seen, lobeBoxes[i])) return
        const dim = focusLobe !== undefined && focusLobe !== i
        const o = lobe.group === null ? 0 : groupOpen.get(lobe.group)!
        const shown = dim ? 0.35 : 1
        // a topic that is its own lobe is drawn as the lobe
        const own = lobe.topics.length === 1 ? open.get(lobe.topics[0])! : 0
        context.globalAlpha = 1
        context.fillStyle = palette.tissue
        context.fill(lobePath(i))
        context.globalAlpha = shown * (1 - 0.5 * own) * lit(known?.lobe[i])
        context.fillStyle = lobe.topics.length === 1 ? foldColor(lobe.topics[0]) : lobeColor(i)
        context.fill(lobePath(i))
        if (o <= 0 || lobe.topics.length === 1) return
        context.save()
        context.clip(lobePath(i))
        for (const key of lobe.topics) {
          const fold = foldPath(key)
          const chosen = focus === null || key === focus
          context.globalAlpha = o
          context.fillStyle = palette.tissue
          context.fill(fold)
          context.globalAlpha = o * (chosen ? 1 : 0.35) * (1 - 0.5 * open.get(key)!) * lit(known?.topic.get(key))
          context.fillStyle = foldColor(key)
          context.fill(fold)
        }
        furrows(foldGrooves(i), foldLine, o)
        context.restore()
      })
      const furrowed = furrowedAt(k)
      if (furrowed > 0) {
        const box = partBoxes.cerebrum
        context.globalAlpha = furrowed
        context.drawImage(furrowPicture(palette, 'cerebrum'), box.left, box.top, box.right - box.left, box.bottom - box.top)
      }
      context.globalAlpha = 1
      // the lobes' borders come forward as the furrows go
      furrows(lobeGrooves(), lobeLine, 1 - 0.75 * furrowed)
      context.restore()
      context.globalAlpha = 1
      context.strokeStyle = palette.outline
      context.lineWidth = OUTLINE / k
      context.stroke(partPaths.cerebrum)
    }

    const path = (from: Point, to: Point, middles: Point[], strength: number): void => {
      context.moveTo(from.x, from.y)
      if (!middles.length) context.lineTo(to.x, to.y)
      else for (const { control, to: end } of bundledPath(from, to, middles, strength)) context.quadraticCurveTo(control.x, control.y, end.x, end.y)
    }
    const fibre = (alpha: number): string => `rgb(${palette.fibre} / ${Math.min(1, Math.max(0, alpha)).toFixed(3)})`
    const bow = (a: Point, b: Point, turn: boolean): void => {
      const aside = turn ? BOW : -BOW
      context.moveTo(a.x, a.y)
      context.quadraticCurveTo((a.x + b.x) / 2 - (b.y - a.y) * aside, (a.y + b.y) / 2 + (b.x - a.x) * aside, b.x, b.y)
    }
    const fibreWidth = (count: number): number => Math.min(FIBRE_WIDTH, strandWidth(count)) / k

    let strands = 0
    // the pairs come strongest first
    const mostLinks = Math.max(1, layout.groupPairs[0]?.links ?? 1)
    for (const pair of layout.groupPairs) {
      const [a, b] = [layout.groups.get(pair.a)!, layout.groups.get(pair.b)!]
      const closed = 1 - Math.min(groupOpen.get(a.id)!, groupOpen.get(b.id)!)
      if (closed <= 0) continue
      if (!meets(seen, { left: Math.min(a.x, b.x), right: Math.max(a.x, b.x), top: Math.min(a.y, b.y), bottom: Math.max(a.y, b.y) })) continue
      const chosen = focusGroup !== null && (a.id === focusGroup || b.id === focusGroup)
      const fade = chosen ? 1 : Math.min(1, Math.max(0, (LOBE_STRANDS - strands) / (0.3 * LOBE_STRANDS)))
      if (!chosen) strands++
      if (fade <= 0) continue
      const dim = focusGroup !== null && !chosen
      context.strokeStyle = fibre(closed * fade * (dim ? 0.04 : 0.08 + 0.16 * (pair.links / mostLinks)))
      context.lineWidth = Math.min(LOBE_FIBRE_WIDTH, strandWidth(pair.links)) / k
      context.beginPath()
      bow(a, b, (a.id + b.id) % 2 === 0)
      context.stroke()
      if (!dim) fibres.push({ route: bowed(a, b, (a.id + b.id) % 2 === 0), strength: pair.links * closed })
    }

    let links = 0
    strands = 0
    for (const pair of strongest) {
      if (!meets(seen, pair.box)) continue
      const [a, b] = [layout.discs.get(pair.a)!, layout.discs.get(pair.b)!]
      const shownHere = a.group !== null && a.group === b.group ? level(a) : Math.min(level(a), level(b))
      if (shownHere <= 0) continue
      const opened = inView(a) && inView(b) ? Math.min(open.get(a.key)!, open.get(b.key)!) : 0
      const dim = focus !== null && a.key !== focus && b.key !== focus
      const chosen = focus !== null && (a.key === focus || b.key === focus)
      const fade = chosen ? 1 : Math.min(1, Math.max(0, (STRANDS - strands) / (0.3 * STRANDS)))
      if (opened < 1 && !chosen) strands++
      if (opened < 1 && fade > 0) {
        context.strokeStyle = fibre(shownHere * fade * (dim ? 0.04 : 0.1 + 0.22 * Math.min(1, pair.edges.length / 5)) * (1 - opened))
        context.lineWidth = fibreWidth(pair.edges.length)
        context.beginPath()
        bow(a, b, (a.key + b.key) % 2 === 0)
        context.stroke()
        if (!dim) fibres.push({ route: bowed(a, b, (a.key + b.key) % 2 === 0), strength: pair.edges.length * shownHere * (1 - opened) })
      }
      if (opened > 0 && fade > 0 && links < LINKS) {
        context.lineWidth = 1 / k
        links += pair.edges.length
        linksOf(pairLinks, pair, pair.edges).forEach((part, strength) => {
          if (!part.length) return
          context.strokeStyle = fibre((dim ? 0.05 : 0.12 + 0.35 * strengthOf(strength)) * opened * fade)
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
      const dim = focus !== null && disc.key !== focus
      const inner = layout.inner.get(disc.key) ?? []
      if (inner.length && links < LINKS) {
        context.lineWidth = 1 / k
        links += inner.length
        linksOf(innerLinks, disc.key, inner).forEach((part, strength) => {
          if (!part.length) return
          context.strokeStyle = fibre((dim ? 0.05 : 0.16 + 0.42 * strengthOf(strength)) * o)
          context.beginPath()
          for (const e of part) path(cardPoint(e.source, o), cardPoint(e.target, o), [disc], BUNDLE_STRENGTH.within)
          context.stroke()
        })
        // for impulses from card to card: bent toward the topic's middle, as the links are drawn
        if (o >= 1 && !dim && synapses.length < SYNAPSES_IN_VIEW) {
          for (const e of [...inner].sort((p, q) => q.similarity - p.similarity || p.source - q.source || p.target - q.target).slice(0, SYNAPSES)) {
            const [from, to] = [cardPoint(e.source, o), cardPoint(e.target, o)]
            synapses.push({ a: from, c: lerp(lerp(from, to, 0.5), disc, BUNDLE_STRENGTH.within), b: to })
          }
        }
      }
      const shown = (dim ? 0.25 : 1) * o
      context.fillStyle = context.strokeStyle = neuronColor(disc.key)
      const dots = (cards: readonly number[], radius: number, alpha: number, ring = false): void => {
        if (!cards.length) return
        context.globalAlpha = alpha
        context.beginPath()
        for (const id of cards) {
          const p = cardPoint(id, o)
          context.moveTo(p.x + radius, p.y)
          context.arc(p.x, p.y, radius, 0, 2 * Math.PI)
        }
        if (ring) context.stroke()
        else context.fill()
      }
      if (!strengths) dots(disc.cards, CARD_RADIUS, shown)
      else {
        const steps: number[][] = STEP_ALPHA.map(() => [])
        const fresh: number[] = []
        for (const id of disc.cards) {
          const strength = strengths.get(id)
          if (strength == null) fresh.push(id)
          else steps[stepOf(strength)].push(id)
        }
        context.lineWidth = 0.9
        dots(fresh, CARD_RADIUS - 0.45, shown * 0.75, true)
        dots(steps[steps.length - 1], CARD_RADIUS * HALO, shown * 0.2)
        steps.forEach((cards, step) => dots(cards, CARD_RADIUS, shown * STEP_ALPHA[step]))
      }
      context.globalAlpha = 1
    }
    context.setTransform(ratio, 0, 0, ratio, 0, 0)
    routes = [...fibres.sort((p, q) => q.strength - p.strength).map((f) => f.route), ...synapses]

    // the names, in screen pixels: larger ones first, and a name that would overlap one already drawn is left out
    context.textAlign = 'center'
    context.textBaseline = 'middle'
    context.lineWidth = 3
    const placed: Box[] = []
    const name = (text: string, x: number, y: number, alpha: number): void => {
      if (alpha <= 0.05 || !text) return
      const key = `${context.font}\n${text}`
      let wide = widths.get(key)
      if (wide === undefined) {
        wide = context.measureText(text).width
        widths.set(key, wide)
      }
      const half = wide / 2 + 4
      const box = { left: x - half, top: y - 10, right: x + half, bottom: y + 10 }
      if (box.right < 0 || box.left > width || box.bottom < 0 || box.top > height) return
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
    groupsBySize.forEach((area, rank) => {
      if (rank >= ALWAYS_NAMED && area.r * k < NAMED_LOBE && area.id !== focusGroup) return
      const at = screen(area)
      name(groupName(area.id), at.x, at.y, (1 - groupOpen.get(area.id)!) * (focusGroup === null || focusGroup === area.id ? 1 : 0.4))
    })
    context.font = `600 12px ${theme.font}`
    const order = focus === null ? bySize : [...bySize.filter((d) => d.key === focus), ...bySize.filter((d) => d.key !== focus)]
    for (const disc of order) {
      if ((disc.cards.length < MIN_NAMED_TOPIC || disc.r * k < NAMED_FOLD) && disc.key !== focus) continue
      const o = open.get(disc.key)!
      const at = screen({ x: disc.x, y: disc.y - disc.r * o })
      const inGroup = disc.group === null || disc.key === focus ? 1 : groupOpen.get(disc.group)!
      name(topicName(disc.key), at.x, at.y - 10 * o, inGroup * (focus === null || disc.key === focus ? 1 : 0.35))
    }
    context.globalAlpha = 1
  }

  function cardAt(disc: Disc, x: number, y: number, camera: Camera): Hit | null {
    const o = openness(disc.r, camera.k)
    if (o < 0.5) return null
    let best: { card: number; distance: number } | null = null
    for (const id of disc.cards) {
      const p = cardPoint(id, o)
      const distance = Math.hypot(p.x - x, p.y - y)
      if (distance <= CARD_RADIUS + 3 / camera.k && (!best || distance < best.distance)) best = { card: id, distance }
    }
    return best && { kind: 'card', id: best.card }
  }

  function hit({ x, y }: Point, camera: Camera, viewSize: number): Hit | null {
    if (contains(layout.parts.cerebrum, x, y)) {
      const i = layout.lobes.findIndex((lobe, index) => {
        const box = lobeBoxes[index]
        return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom && inside(lobe.cell, x, y)
      })
      if (i < 0) return null
      const lobe = layout.lobes[i]
      if (lobe.group !== null && groupOpenness(layout.groups.get(lobe.group)?.r ?? 0, camera.k, viewSize, graph.topics.length) < 0.5) {
        return { kind: 'group', id: lobe.group }
      }
      const key = lobe.topics.find((topic) => inside(layout.cells.get(topic) ?? [], x, y))
      if (key === undefined) return null
      return cardAt(layout.discs.get(key)!, x, y, camera) ?? { kind: 'topic', key }
    }
    if (looseDisc && contains(layout.parts.cerebellum, x, y)) return cardAt(looseDisc, x, y, camera) ?? { kind: 'topic', key: LOOSE }
    return null
  }

  function overlay({ ctx: context, size, camera, theme, hover, now, impulses, dirty }: OverlayContext): boolean {
    const k = camera.k
    const palette = paletteOf(theme)
    const screen = (p: Point): Point => ({ x: p.x * k + size.width / 2 + camera.x, y: p.y * k + size.height / 2 + camera.y })
    const mark = (box: Box, room: number): void => {
      const [from, to] = [screen({ x: box.left, y: box.top }), screen({ x: box.right, y: box.bottom })]
      dirty(Math.max(0, from.x - room), Math.max(0, from.y - room), Math.min(size.width, to.x + room), Math.min(size.height, to.y + room))
    }

    if (hover) {
      const lobe = hover.kind === 'group' ? lobeOfGroup.get(hover.id) : hover.kind === 'topic' && hover.key !== LOOSE ? layout.lobeOf.get(hover.key) : undefined
      context.save()
      context.translate(size.width / 2 + camera.x, size.height / 2 + camera.y)
      context.scale(k, k)
      context.lineJoin = 'round'
      if (hover.kind === 'card') {
        const disc = layout.discs.get(layout.keyOf.get(hover.id)!)!
        const at = cardPoint(hover.id, openness(disc.r, k))
        context.strokeStyle = palette.impulse
        context.lineWidth = 2 / k
        context.beginPath()
        context.arc(at.x, at.y, CARD_RADIUS + 2.5 / k, 0, 2 * Math.PI)
        context.stroke()
        mark({ left: at.x - CARD_RADIUS, right: at.x + CARD_RADIUS, top: at.y - CARD_RADIUS, bottom: at.y + CARD_RADIUS }, 8)
      } else if (hover.kind === 'topic' && hover.key === LOOSE) {
        partPaths ??= Object.fromEntries(BRAIN_PARTS.map((part) => [part, polygonPath(layout.parts[part])]))
        context.fillStyle = `rgb(${palette.ridge} / 0.22)`
        context.fill(partPaths.cerebellum)
        mark(partBoxes.cerebellum, 4)
      } else if (lobe !== undefined) {
        partPaths ??= Object.fromEntries(BRAIN_PARTS.map((part) => [part, polygonPath(layout.parts[part])]))
        const fold = hover.kind === 'topic' && layout.lobes[lobe].topics.length > 1
        const path = fold ? foldPath(hover.key) : lobePath(lobe)
        context.clip(partPaths.cerebrum)
        // a fold's shape reaches past its lobe's border
        if (fold) context.clip(lobePath(lobe))
        context.fillStyle = `rgb(${palette.ridge} / 0.24)`
        context.fill(path)
        context.strokeStyle = palette.impulse
        context.lineWidth = 2 / k
        context.stroke(path)
        const cell = fold ? layout.cells.get(hover.key) : layout.lobes[lobe].cell
        if (cell?.length) {
          const [box, brain] = [boxOf(cell), partBoxes.cerebrum]
          // its winding border reaches a little past the cell
          mark({ left: Math.max(box.left, brain.left), right: Math.min(box.right, brain.right), top: Math.max(box.top, brain.top), bottom: Math.min(box.bottom, brain.bottom) }, 4 + windingReach * k)
        }
      }
      context.restore()
    }
    // the folds of cards answered recently breathe and the cards sparkle; steady while nothing is to move
    const recent = options.recent?.() ?? null
    let sparkling = false
    if (recent?.size) {
      const clock = Date.now()
      const brightness = (at: number): number => {
        const age = Math.max(0, clock - at)
        return Math.max(SPARKLE.faintest, age < SPARKLE.fresh ? 1 : 0.5 ** ((age - SPARKLE.fresh) / SPARKLE.half))
      }
      const parts = new Map<number, { path: Path2D; within: Path2D; box: Box; bright: number }>()
      for (const { id, at } of latestOf(recent)) {
        const key = layout.keyOf.get(id)!
        const lobe = layout.lobeOf.get(key)
        if (lobe === undefined || parts.has(key) || parts.size >= BREATH.most) continue
        const cell = layout.cells.get(key)
        if (!cell?.length) continue
        parts.set(key, { path: foldPath(key), within: lobePath(lobe), box: boxOf(cell), bright: brightness(at) })
      }
      partPaths ??= Object.fromEntries(BRAIN_PARTS.map((part) => [part, polygonPath(layout.parts[part])]))
      const breath = impulses > 0 ? 0.5 - 0.5 * Math.cos((2 * Math.PI * now) / BREATH.period) : 0.5
      for (const part of parts.values()) {
        const [from, to] = [screen({ x: part.box.left - windingReach, y: part.box.top - windingReach }), screen({ x: part.box.right + windingReach, y: part.box.bottom + windingReach })]
        if (to.x < 0 || to.y < 0 || from.x > size.width || from.y > size.height) continue
        context.save()
        context.translate(size.width / 2 + camera.x, size.height / 2 + camera.y)
        context.scale(k, k)
        context.clip(partPaths.cerebrum)
        context.clip(part.within)
        context.globalAlpha = BREATH.strength * part.bright * (0.25 + 0.75 * breath)
        context.fillStyle = palette.impulse
        context.fill(part.path)
        context.restore()
        const room = 4
        dirty(Math.max(0, from.x - room), Math.max(0, from.y - room), Math.min(size.width, to.x + room), Math.min(size.height, to.y + room))
        sparkling = true
      }
      const sprite = sparkleOf(palette)
      for (const { id, at } of latestOf(recent)) {
        const place = screen(cardPoint(id, 1))
        const bright = brightness(at)
        const seed = mix(id) / 0x1_0000_0000
        const twinkle = impulses > 0 ? Math.max(0, Math.sin(2 * Math.PI * (now / (SPARKLE.period * (0.75 + 0.5 * seed)) + seed))) ** 3 : 0.55
        const wide = SPARKLE.size * (0.55 + 0.45 * twinkle) * (0.7 + 0.3 * bright)
        if (place.x < -wide || place.y < -wide || place.x > size.width + wide || place.y > size.height + wide) continue
        context.globalAlpha = bright * (0.2 + 0.8 * twinkle)
        context.drawImage(sprite, place.x - wide / 2, place.y - wide / 2, wide, wide)
        dirty(place.x - wide / 2, place.y - wide / 2, place.x + wide / 2, place.y + wide / 2)
        sparkling = true
      }
      context.globalAlpha = 1
    }
    if (impulses <= 0) {
      bursts = []
      ripples = []
      return false
    }

    const image = glowOf(palette)
    const spot = (route: Route, t: number, strength: number): void => {
      for (let follower = 0; follower < 3; follower++) {
        const s = t - follower * TAIL
        if (s < 0) break
        const at = screen(along(route, s))
        if (at.x < -GLOW || at.y < -GLOW || at.x > size.width + GLOW || at.y > size.height + GLOW) continue
        const wide = GLOW * (1 - 0.25 * follower)
        context.globalAlpha = strength * Math.sin(Math.PI * Math.min(1, Math.max(0, s))) ** 0.6 * (1 - 0.35 * follower)
        context.drawImage(image, at.x - wide / 2, at.y - wide / 2, wide, wide)
        dirty(at.x - wide / 2, at.y - wide / 2, at.x + wide / 2, at.y + wide / 2)
      }
    }
    let moving = false
    if (routes.length) {
      for (const impulse of impulsesAt(now, impulses, routes.length)) spot(routes[impulse.route], impulse.slot % 2 ? impulse.t : 1 - impulse.t, 0.9)
      moving = true
    }
    bursts = bursts.filter((burst) => now < burst.start + BURST_MS)
    for (const burst of bursts) if (now >= burst.start) spot(burst.route, (now - burst.start) / BURST_MS, 1)
    ripples = ripples.filter((ripple) => now < ripple.start + RIPPLE_MS)
    for (const ripple of ripples) {
      const place = ripple.hit.kind === 'card' ? cardPoint(ripple.hit.id, openness(layout.discs.get(layout.keyOf.get(ripple.hit.id)!)!.r, k)) : target(ripple.hit)
      if (!place) continue
      const at = screen(place)
      const t = (now - ripple.start) / RIPPLE_MS
      const reach = 5 + RIPPLE * (1 - (1 - t) ** 2)
      context.globalAlpha = 1 - t
      context.strokeStyle = palette.impulse
      context.lineWidth = 2
      context.beginPath()
      context.arc(at.x, at.y, reach, 0, 2 * Math.PI)
      context.stroke()
      dirty(at.x - reach - 2, at.y - reach - 2, at.x + reach + 2, at.y + reach + 2)
    }
    context.globalAlpha = 1
    return moving || sparkling || bursts.length > 0 || ripples.length > 0
  }

  const reshaped = (): void => {
    lobeBoxes = boxesNow()
    lobePaths.clear()
    foldPaths.clear()
    groovePaths.clear()
    foldCellsMade.clear()
  }

  function grab(under: Hit, at: Point): Grab | null {
    const key = under.kind === 'card' ? layout.keyOf.get(under.id) : under.kind === 'topic' ? under.key : undefined
    const index = under.kind === 'group' ? lobeOfGroup.get(under.id) : key === undefined ? undefined : layout.lobeOf.get(key)
    if (index === undefined) return null
    const lobe = layout.lobes[index]
    const disc = key === undefined ? undefined : layout.discs.get(key)
    let whole = !disc || lobe.topics.length === 1
    const held = whole ? lobe : disc!
    let [x, y] = [held.x - at.x, held.y - at.y]
    return {
      move(to) {
        if (!whole && Math.hypot(to.x + x - lobe.x, to.y + y - lobe.y) > lobe.r) {
          // out of its lobe: from here on the lobe follows
          whole = true
          ;[x, y] = [lobe.x - to.x, lobe.y - to.y]
        }
        if (whole) moveLobe(layout, index, { x: to.x + x, y: to.y + y })
        else moveTopic(layout, key!, { x: to.x + x, y: to.y + y })
        reshaped()
      },
      drop() {
        if (disc && lobe.topics.length > 1) settleTopic(layout, key!)
        if (whole) settleLobe(layout, index)
        colors = colorsNow()
        reshaped()
      }
    }
  }

  function on(event: SceneEvent): void {
    if (event.type === 'click') {
      ripples.push({ hit: event.hit, start: event.now })
      return
    }
    const from = event.topic === null ? undefined : layout.discs.get(event.topic)
    if (!from) return
    bursts = [...(neighbours.get(from.key) ?? [])]
      .sort((p, q) => q.count - p.count || p.other - q.other)
      .slice(0, BURSTS)
      .map(({ other }, i) => ({ route: bowed(from, layout.discs.get(other)!, (from.key + other) % 2 === 0), start: event.now + i * BURST_GAP_MS }))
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
      const area = layout.groups.get(under.id)
      return area ? { x: area.x, y: area.y, r: area.r, most: 4 } : null
    }
    const disc = layout.discs.get(under.key)
    return disc ? { x: disc.x, y: disc.y, r: disc.r, most: Math.max(2, 45 / disc.r) } : null
  }

  return { bounds, draw, hit, describe, target, overlay, on, grab, topicColor: (topic) => brainTopicColor(layout, colors, topic) }
}

export const brainView: GraphView<BrainLayout> = {
  id: 'brain',
  label: 'Brain',
  bundling: false,
  motion: true,
  strengths: true,
  layout: brainSteps,
  positions: brainPositions,
  scene: brainScene
}
