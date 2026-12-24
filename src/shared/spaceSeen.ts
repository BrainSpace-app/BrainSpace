import { isWithin, movedPath } from './notes'
import type { Space, SpaceGroup, SpaceModule, SpaceModuleKind } from './spaces'

const AUTOMATIC = 'auto:'

export const itemKey = (item: SpaceModuleKind): string | null =>
  item.kind === 'deck' ? `deck:${item.deckId}` : 'path' in item ? `${item.kind}:${item.path}` : null

export const automaticId = (name: string): string => `${AUTOMATIC}${name}`

const isAutomatic = (id: string): boolean => id.startsWith(AUTOMATIC)

export const shownKeys = (space: Space): string[] =>
  space.groups.flatMap((g) => g.modules.map(itemKey)).filter((key): key is string => key !== null)

const inOrder = (keys: Iterable<string>): string[] => [...new Set(keys)].sort()

export const readSeen = (stored: unknown): Pick<Space, 'seen'> =>
  Array.isArray(stored) ? { seen: inOrder(stored.filter((key): key is string => typeof key === 'string')) } : {}

export function rememberItems(space: Space, keys: readonly string[]): Space {
  if (!space.seen) return space
  const known = new Set(space.seen)
  return keys.every((key) => known.has(key)) ? space : { ...space, seen: inOrder([...known, ...keys]) }
}

export const rememberShown = (next: Space, before: Space): Space =>
  rememberItems(next, [...(before.seen ?? []), ...shownKeys(before), ...shownKeys(next)])

const pathOfKey = (key: string): string | null => (key.startsWith('deck:') ? null : key.slice(key.indexOf(':') + 1))

export const hasSeenWithin = (space: Space, folder: string): boolean =>
  (space.seen ?? []).some((key) => {
    const path = pathOfKey(key)
    return path !== null && isWithin(path, folder)
  })

function withoutModules(space: Space, drop: (m: SpaceModule) => boolean, keepGroup?: string): Space {
  if (!space.groups.some((g) => g.modules.some(drop))) return space
  const groups = space.groups.flatMap((g): SpaceGroup[] => {
    const modules = g.modules.filter((m) => !drop(m))
    const emptied = modules.length === 0 && g.modules.length > 0 && isAutomatic(g.id) && g.id !== keepGroup
    return emptied ? [] : [{ ...g, modules }]
  })
  return { ...space, groups }
}

export function withoutAutomatic(space: Space, item: SpaceModuleKind, keepGroup?: string): Space {
  const key = itemKey(item)
  return key === null ? space : withoutModules(space, (m) => isAutomatic(m.id) && itemKey(m) === key, keepGroup)
}

export function relocateSeen(moved: Space, before: Space, from: string, to: string | null): Space {
  const relocated = (key: string): string | null => {
    const path = pathOfKey(key)
    if (path === null || !isWithin(path, from)) return key
    return to === null ? null : `${key.slice(0, key.indexOf(':'))}:${movedPath(path, from, to)}`
  }
  const present = (keys: readonly string[]): string[] => keys.map(relocated).filter((key): key is string => key !== null)
  const known = [...(before.seen ?? []), ...shownKeys(before)]
  const arrived = new Set(known.filter((key) => relocated(key) !== key).map(relocated))
  const doubled = new Set(
    before.groups.flatMap((g) => g.modules.filter((m) => isAutomatic(m.id) && arrived.has(itemKey(m)))).map((m) => m.id)
  )
  const single = withoutModules(moved, (m) => doubled.has(m.id))
  return before.seen ? { ...single, seen: inOrder(present(before.seen)) } : single
}

export function withoutRepeats(groups: readonly SpaceGroup[]): SpaceGroup[] {
  const met = new Set<string>()
  return groups.map((g) => ({
    ...g,
    modules: g.modules.filter((m) => {
      if (!isAutomatic(m.id)) return true
      if (met.has(m.id)) return false
      met.add(m.id)
      return true
    })
  }))
}
