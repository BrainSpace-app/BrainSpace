import { brainView } from './brainScene'
import { mapView } from './mapScene'
import type { GraphView } from './scene'

// The views of the card graph the user can switch between, the first one by default. A new view (say, the topics on
// a circle with their links across it) is a file with a `GraphView`, and an entry here.

export const GRAPH_VIEWS: readonly GraphView[] = [brainView, mapView]

/** The user's stored choice of view as a view's id: the first view for none, or for one that no longer exists. */
export const readView = (stored: unknown): string => (GRAPH_VIEWS.some((v) => v.id === stored) ? (stored as string) : GRAPH_VIEWS[0].id)

export const viewOf = (id: string): GraphView => GRAPH_VIEWS.find((v) => v.id === id) ?? GRAPH_VIEWS[0]
