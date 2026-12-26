import type { ContentNode } from './folders'
import { automaticId, itemKey, rememberItems, shownKeys } from './spaceSeen'
import { newModule, unsorted, type Space, type SpaceGroup, type SpaceModuleKind } from './spaces'

type ItemKind = 'deck' | 'folder' | 'note' | 'file'

const TITLES: Record<ItemKind, string> = { deck: 'Decks', folder: 'Folders', note: 'Notes', file: 'PDFs' }
const TEMPLATE_TITLES: Partial<Record<ItemKind, string>> = { deck: 'Vocabulary', note: 'Grammar', file: 'Slides' }
const ORDER = Object.values(TITLES)

const isItemKind = (kind: SpaceModuleKind['kind']): kind is ItemKind => Object.hasOwn(TITLES, kind)

const sameTitle = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase()

function mostlyHolds(group: SpaceGroup, kind: ItemKind): boolean {
  const items = group.modules.filter((m) => isItemKind(m.kind))
  return items.filter((m) => m.kind === kind).length * 2 > items.length
}

function isTemplateGroup(group: SpaceGroup, kind: ItemKind): boolean {
  const title = TEMPLATE_TITLES[kind]
  if (title === undefined || !sameTitle(group.title, title)) return false
  const items = group.modules.filter((m) => isItemKind(m.kind))
  return items.length === 0 || items.some((m) => m.kind === kind)
}

export function groupForKind(all: readonly SpaceGroup[], kind: ItemKind): SpaceGroup | undefined {
  const groups = all.filter((g) => !g.private)
  return groups.find((g) => sameTitle(g.title, TITLES[kind])) ?? groups.find((g) => isTemplateGroup(g, kind)) ?? groups.find((g) => mostlyHolds(g, kind))
}

function freeId(space: Space, name: string): string {
  const taken = new Set(space.groups.flatMap((g) => [g.id, ...g.modules.map((m) => m.id)]))
  const id = automaticId(name)
  if (!taken.has(id)) return id
  let n = 2
  while (taken.has(`${id}#${n}`)) n++
  return `${id}#${n}`
}

function withStandardGroup(space: Space, kind: ItemKind): { space: Space; group: SpaceGroup } {
  const title = TITLES[kind]
  const group: SpaceGroup = { id: freeId(space, `group:${title}`), title, collapsed: false, modules: [] }
  const later = ORDER.slice(ORDER.indexOf(title) + 1)
  const next = space.groups.findIndex((g) => later.some((t) => sameTitle(g.title, t)))
  const at = next < 0 ? space.groups.length : next
  return { space: { ...space, groups: [...space.groups.slice(0, at), group, ...space.groups.slice(at)] }, group }
}

function place(space: Space, item: SpaceModuleKind): Space {
  const key = itemKey(item)
  if (key === null || !isItemKind(item.kind)) return space
  const existing = groupForKind(space.groups, item.kind)
  const target = existing ? { space, group: existing } : withStandardGroup(space, item.kind)
  const module = { ...newModule(item), id: freeId(space, key) }
  return {
    ...target.space,
    groups: target.space.groups.map((g) => (g.id === target.group.id ? { ...g, modules: [...g.modules, module] } : g))
  }
}

export function sortNewIn(space: Space, children: readonly ContentNode[], files: readonly string[], autoSort: boolean): Space {
  const loose = unsorted(space, children, files)
  const keys = [...shownKeys(space), ...loose.map(itemKey).filter((key): key is string => key !== null)]
  if (!space.seen) return rememberItems({ ...space, seen: [] }, keys)
  const seen = new Set(space.seen)
  const arrived = autoSort ? loose.filter((item) => !seen.has(itemKey(item) ?? '')) : []
  return rememberItems(arrived.reduce(place, space), keys)
}

export function filesAreRead(children: readonly ContentNode[], files: readonly string[]): boolean {
  const read = new Set(files)
  return children.every((n) => (n.kind !== 'pdf' && n.kind !== 'file') || read.has(n.entry.path))
}

export function reviseSpace(spaces: Record<string, Space>, path: string, update: (space: Space) => Space): Record<string, Space> {
  if (!Object.hasOwn(spaces, path)) return spaces
  const next = update(spaces[path])
  return next === spaces[path] ? spaces : { ...spaces, [path]: next }
}
