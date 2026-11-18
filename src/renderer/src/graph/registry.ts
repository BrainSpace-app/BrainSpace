import { brainView } from './brainScene'
import { mapView } from './mapScene'
import type { GraphView } from './scene'

// The first view is the default. A new view is a file with a `GraphView`, and an entry here.
export const GRAPH_VIEWS: readonly GraphView[] = [brainView, mapView]

export const readView = (stored: unknown): string => (GRAPH_VIEWS.some((v) => v.id === stored) ? (stored as string) : GRAPH_VIEWS[0].id)

export const viewOf = (id: string): GraphView => GRAPH_VIEWS.find((v) => v.id === id) ?? GRAPH_VIEWS[0]
