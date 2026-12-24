import type { CardGraph, CardGraphResult, GraphPositions } from '../../../shared/api'
import type { Point } from '../edgeBundles'
import { LOOSE, type Box, type GraphLayout } from '../graphLayout'
import { plural } from '../util'

// The contract between the stage (stage.ts: canvas, camera, pointer) and a view, which lays the graph out and gives a scene.

/** `x`, `y`: where the world's origin lies from the view's middle, in CSS pixels; `k`: pixels per world unit. */
export interface Camera {
  x: number
  y: number
  k: number
}

export interface Size {
  width: number
  height: number
}

type NodeHit = { kind: 'card'; id: number } | { kind: 'note'; path: string }
export type Hit = NodeHit | { kind: 'topic'; key: number } | { kind: 'group'; id: number }

/** A circle of the world to glide to, so that it fills most of the view, at most at zoom `most`. */
export interface Target {
  x: number
  y: number
  r: number
  most: number
}

export interface Theme {
  text: string
  /** behind the names: the page's background */
  halo: string
  font: string
  /** A custom property of the page's style (e.g. `--brain-tissue`), empty when it is not set. */
  value(name: string): string
}

/** A canvas of `size` (CSS pixels) around the view, already cleared. */
export interface DrawContext {
  ctx: CanvasRenderingContext2D
  size: Size
  camera: Camera
  /** what of the world the canvas shows, to skip the rest */
  seen: Box
  /** the view's shorter side, in pixels */
  viewSize: number
  /** device pixels per CSS pixel: the canvas' transform when the scene starts */
  ratio: number
  theme: Theme
  focus: number | null
}

/** A canvas over the scene, of the view's size, in CSS pixels. */
export interface OverlayContext {
  ctx: CanvasRenderingContext2D
  size: Size
  camera: Camera
  theme: Theme
  focus: number | null
  hover: Hit | null
  /** in milliseconds */
  now: number
  /** How many impulses may travel at once; 0 when nothing is to move by itself. */
  impulses: number
  /** Tells that a box of the view was drawn in: only those are cleared before the next drawing. */
  dirty: (left: number, top: number, right: number, bottom: number) => void
}

export interface Grab {
  /** Moves it so that the point it was picked up at lies at this point of the world. */
  move: (to: Point) => void
  /** Puts it down: what it overlaps now makes room. */
  drop: () => void
}

export type SceneEvent = { type: 'click'; hit: Hit; now: number } | { type: 'focus'; topic: number | null; now: number }

export interface Scene {
  /** in world units: what fitting the view shows */
  readonly bounds: Box
  draw(d: DrawContext): void
  /** Draws what moves and what the pointer is over; returns whether something moves, and is then called some 30 times a second. */
  overlay?(o: OverlayContext): boolean
  on?(event: SceneEvent): void
  grab?(hit: Hit, at: Point): Grab | null
  /** `viewSize`: the view's shorter side, in pixels. */
  hit(world: Point, camera: Camera, viewSize: number): Hit | null
  describe(hit: Hit): string
  /** Where clicking it glides to; null for what is opened instead (a card). */
  target(hit: Hit): Target | null
  /** A CSS color, for the list of topics beside the graph; null: the cards in no topic. */
  topicColor(topic: number | null): string
}

/** By card id: 0 to 1, null for a card not studied yet (main/strength.ts). */
export type Strengths = ReadonlyMap<number, number | null>

/** When each card answered in the last few days was last answered, in milliseconds since 1970, by card id. */
export type Recent = ReadonlyMap<number, number>

/** The deck a graph shows, and its decks' colors (deckLook.ts). */
export interface DeckLook {
  /** null: all decks */
  shown: number | null
  /** A deck's hue, in degrees. */
  hue(deck: number): number
  /** The deck right under the shown one (a top-level deck for all decks) that a deck lies in; the shown deck itself for it. */
  under(deck: number): number
}

export interface SceneOptions {
  /** Whether links between two topics are drawn together as strands: the user's choice, read at each draw. */
  bundled: () => boolean
  /** null while they are not to be shown; read at each draw. */
  strengths: () => Strengths | null
  recent?: () => Recent | null
  look?: DeckLook
}

export interface GraphView<L = unknown> {
  /** Letters only: it names the user's choice of view and this view's remembered places. */
  id: string
  label: string
  /** Whether the user's choice to bundle links applies to it. */
  bundling: boolean
  /** Whether it moves by itself, which the user can turn off. */
  motion: boolean
  /** Whether it shows how well the cards are remembered, which the user can turn off. */
  strengths: boolean
  /** Starts from where its topics lay last time; yields now and then, so the window stays responsive. */
  layout(graph: CardGraph, remembered: GraphPositions, variant: number): Generator<void, L>
  positions(layout: L): GraphPositions
  scene(layout: L, graph: CardGraphResult, options: SceneOptions): Scene
}

export const nodeKey = (hit: NodeHit): string => hit.kind === 'card' ? `card:${hit.id}` : `note:${hit.path}`

export function graphCounts(total: number, notes: number): string {
  const cards = total - notes
  return `${cards} ${cards === 1 ? 'card' : 'cards'} · ${notes} ${notes === 1 ? 'note' : 'notes'}`
}

export function sceneNodes(graph: CardGraph, layout: GraphLayout) {
  const nodes = new Map(graph.nodes.map((n) => [n.key, n]))
  const topicsById = new Map(graph.topics.map((t) => [t.id, t]))
  const groupsById = new Map(graph.groups.map((g) => [g.id, g]))
  const byTopic = new Map([...layout.discs].map(([key, disc]) => {
    const cards: string[] = []
    const notes: string[] = []
    for (const id of disc.nodes) {
      if (nodes.get(id)!.kind === 'card') cards.push(id)
      else notes.push(id)
    }
    return [key, { cards, notes }]
  }))
  const looseNotes = byTopic.get(LOOSE)?.notes.length
  const topicName = (key: number): string => key === LOOSE ? (looseNotes ? 'no similar cards or notes' : 'no similar cards') : (topicsById.get(key)?.words.slice(0, 2).join(' · ') ?? '')
  function counts(keys: number[]): string {
    let cards = 0
    let notes = 0
    for (const key of keys) {
      cards += byTopic.get(key)?.cards.length ?? 0
      notes += byTopic.get(key)?.notes.length ?? 0
    }
    return notes ? graphCounts(cards + notes, notes) : plural(cards, 'card')
  }
  function describe(under: Hit): string {
    if (under.kind === 'card' || under.kind === 'note') {
      const node = nodes.get(nodeKey(under))
      return node?.kind === 'note' ? node.name : node?.label || 'Card'
    }
    if (under.kind === 'group') {
      const group = groupsById.get(under.id)
      const topics = layout.groups.get(under.id)?.topics ?? []
      return `${group?.words.join(', ') ?? ''} · ${plural(topics.length, 'topic')} · ${counts(topics)}`
    }
    const words = under.key === LOOSE ? (looseNotes ? 'No similar cards or notes' : 'Cards like no other card') : (topicsById.get(under.key)?.words.join(', ') ?? '')
    return `${words} · ${counts([under.key])}`
  }
  function nodeHit(key: string): Hit {
    const node = nodes.get(key)!
    return node.kind === 'card' ? { kind: 'card', id: node.id } : { kind: 'note', path: node.path }
  }
  return { nodes, byTopic, groupsById, topicName, describe, nodeHit }
}
