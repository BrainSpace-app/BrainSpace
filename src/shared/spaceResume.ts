import type { DeckInfo } from './api'
import type { ContentNode } from './folders'
import { isWithin, movedPath, parentPath } from './notes'

export const SPACE_RESUME_SETTING = 'spaceResume'

export type SpacePlace = { kind: 'deck'; id: number } | { kind: 'note' | 'pdf'; path: string }

export type SpaceResume = Record<string, SpacePlace>

export type PlaceNode = Extract<ContentNode, { kind: 'deck' | 'note' | 'pdf' }>

function readPlace(stored: unknown): SpacePlace | null {
  if (!stored || typeof stored !== 'object') return null
  const { kind, id, path } = stored as Record<string, unknown>
  if (kind === 'deck') return typeof id === 'number' && Number.isInteger(id) ? { kind, id } : null
  if (kind === 'note' || kind === 'pdf') return typeof path === 'string' && path ? { kind, path } : null
  return null
}

export function readSpaceResume(stored: unknown): SpaceResume {
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return {}
  return Object.fromEntries(
    Object.entries(stored).flatMap(([space, value]) => {
      const place = readPlace(value)
      return place ? [[space, place]] : []
    })
  )
}

export const samePlace = (a: SpacePlace | undefined, b: SpacePlace): boolean =>
  a !== undefined && a.kind === b.kind && (a.kind === 'deck' ? a.id === (b as typeof a).id : a.path === (b as typeof a).path)

export function spacesAround(folder: string, spaces: ReadonlySet<string>): string[] {
  const parts = folder.split('/')
  return parts.map((_, i) => parts.slice(0, i + 1).join('/')).filter((path) => spaces.has(path))
}

export function folderOfPlace(place: SpacePlace, decks: readonly DeckInfo[]): string {
  if (place.kind !== 'deck') return parentPath(place.path)
  const byId = new Map(decks.map((deck) => [deck.id, deck]))
  let deck = byId.get(place.id)
  while (deck && deck.parentId !== null) {
    byId.delete(deck.id)
    deck = byId.get(deck.parentId)
  }
  return deck?.folderPath ?? ''
}

export function rememberPlace(resume: SpaceResume, spaces: readonly string[], place: SpacePlace): SpaceResume {
  const changed = spaces.filter((space) => !samePlace(resume[space], place))
  return changed.length ? { ...resume, ...Object.fromEntries(changed.map((space) => [space, place])) } : resume
}

export function relocateSpaceResume(resume: SpaceResume, from: string, to: string | null): SpaceResume {
  const affected = Object.entries(resume).some(([space, place]) => isWithin(space, from) || (place.kind !== 'deck' && isWithin(place.path, from)))
  if (!affected) return resume
  return Object.fromEntries(
    Object.entries(resume).flatMap(([space, place]) => {
      if (to === null && (isWithin(space, from) || (place.kind !== 'deck' && isWithin(place.path, from)))) return []
      const moved = place.kind === 'deck' || to === null ? place : { ...place, path: movedPath(place.path, from, to) }
      return [[to === null ? space : movedPath(space, from, to), moved]]
    })
  )
}

export function findPlace(nodes: readonly ContentNode[], place: SpacePlace | undefined): PlaceNode | undefined {
  if (!place) return undefined
  for (const node of nodes) {
    if (node.kind === 'deck' && place.kind === 'deck' && node.deck.id === place.id) return node
    if ((node.kind === 'note' || node.kind === 'pdf') && node.kind === place.kind && node.entry.path === place.path) return node
    const deeper = 'children' in node ? findPlace(node.children, place) : undefined
    if (deeper) return deeper
  }
  return undefined
}
