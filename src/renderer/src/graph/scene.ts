import type { CardGraph, CardGraphResult, GraphPositions } from '../../../shared/api'
import type { Point } from '../edgeBundles'
import type { Box } from '../graphLayout'

// What a view of the card graph is made of. The stage (stage.ts) owns the canvas, the camera and the pointer; a view
// only lays the graph out and gives a scene, which draws itself and says what lies under a point. A new view is one
// file with a `GraphView`, and one entry in registry.ts.

/**
 * Where the view looks: `x` and `y` are where the world's origin lies from the view's middle, in CSS pixels; `k` is
 * pixels per world unit.
 */
export interface Camera {
  x: number
  y: number
  k: number
}

export interface Size {
  width: number
  height: number
}

/** What lies under a point of the view: a card, a topic (by its disc's key), or a group of topics. */
export type Hit = { kind: 'card'; id: number } | { kind: 'topic'; key: number } | { kind: 'group'; id: number }

/** A circle of the world to glide to, so that it fills most of the view, at most at zoom `most`. */
export interface Target {
  x: number
  y: number
  r: number
  most: number
}

/** The colors and the font the scenes draw with, read from the page's style. */
export interface Theme {
  text: string
  /** behind the names: the page's background */
  halo: string
  font: string
  /** A custom property of the page's style (e.g. `--brain-tissue`), empty when it is not set. */
  value(name: string): string
}

/** What a scene draws into: a canvas of `size` (CSS pixels) around the view, already cleared. */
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
  /** the chosen topic, which the scene sets off from the others */
  focus: number | null
}

export interface Scene {
  /** all of it, in world units: what fitting the view shows */
  readonly bounds: Box
  draw(d: DrawContext): void
  /** What lies at a point of the world, for a view at this zoom whose shorter side is `viewSize` pixels. */
  hit(world: Point, camera: Camera, viewSize: number): Hit | null
  /** The tooltip for what lies under the pointer. */
  describe(hit: Hit): string
  /** Where clicking it glides to; null for what is opened instead (a card). */
  target(hit: Hit): Target | null
}

export interface SceneOptions {
  /** Whether links between two topics are drawn together as strands (the user's choice, read at each draw). */
  bundled: () => boolean
}

/** A way to show the card graph. */
export interface GraphView<L = unknown> {
  /** Letters only: it names the user's choice of view and this view's remembered places. */
  id: string
  label: string
  /** Whether the user's choice to bundle links applies to it. */
  bundling: boolean
  /** Lays the graph out, from where its topics lay last time; it yields now and then, so the window stays responsive. */
  layout(graph: CardGraph, remembered: GraphPositions, variant: number): Generator<void, L>
  /** Where the topics lie now, to remember for the next time. */
  positions(layout: L): GraphPositions
  scene(layout: L, graph: CardGraphResult, options: SceneOptions): Scene
  /** A topic's color in this view, as a CSS color, for the list of topics beside the graph (null: the cards in no topic). */
  topicColor(layout: L, topic: number | null): string
}
