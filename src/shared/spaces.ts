import { decksBelow, findFolderNode, type ContentNode } from './folders'
import type { DeckInfo } from './api'
import { isWithin, movedPath } from './notes'
import { isLocalDate } from './calendar'
import { readSeen, relocateSeen, withoutRepeats } from './spaceSeen'

// A space is what a folder becomes when it is made into one: a page that collects and sorts what is in it. Its
// modules (decks, folders, notes, texts, images, to-do lists, calendars, statistics, plug-in blocks) sit in groups with a
// heading, each group folds, and the modules are ordered and sized on a grid of four columns, as on a dashboard.
// Spaces are kept in the setting `spaces`, by folder path; `spaceDefaults` holds what every space starts with.

export const SPACE_COLORS = ['plain', 'sky', 'aqua', 'mint', 'sun', 'sand', 'peach', 'rose', 'lilac', 'slate'] as const
export type SpaceColor = (typeof SPACE_COLORS)[number]
export const SPACE_PATTERNS = ['none', 'dots', 'grid', 'lines', 'stripes', 'diamonds', 'checks', 'rings', 'waves'] as const
export type SpacePattern = (typeof SPACE_PATTERNS)[number]

export interface SpaceLook {
  color: SpaceColor
  pattern: SpacePattern
  background?: string
}

const BACKGROUND_KEY = /^plugin:[a-z0-9][a-z0-9._-]*\/[a-z][a-z0-9-]*$/

export const pluginOfBackground = (background: string): string => background.slice('plugin:'.length).split('/')[0]

export const lookOf = ({ color, pattern, background }: SpaceLook): SpaceLook => ({ color, pattern, ...(background && { background }) })

export function withLook<T extends SpaceLook>(target: T, look: SpaceLook): T {
  const { background: _background, ...rest } = target
  return { ...rest, ...lookOf(look) } as T
}

const readBackground = (value: unknown): { background?: string } =>
  typeof value === 'string' && value.length <= 200 && BACKGROUND_KEY.test(value) ? { background: value } : {}

export interface TodoItem {
  id: string
  text: string
  done: boolean
}

export type SpaceModuleKind =
  | { kind: 'deck'; deckId: number }
  | { kind: 'folder'; path: string }
  | { kind: 'note'; path: string }
  /** A file of the folder that is not a note: slides, a PDF, a sheet. */
  | { kind: 'file'; path: string }
  | { kind: 'text'; html: string }
  | { kind: 'image'; image: string | null; size: 'small' | 'medium' | 'large' }
  | { kind: 'todo'; title: string; items: TodoItem[] }
  | { kind: 'link'; url: string; title: string; embed: boolean }
  | { kind: 'stats' }
  /** The parts of the statistics on their own: the four tiles, today's counts, the progress bar. */
  | { kind: 'tiles' }
  | { kind: 'counts' }
  | { kind: 'progress' }
  /** A button that studies, or makes new again, the decks of its group. */
  | { kind: 'study' }
  | { kind: 'forget' }
  | { kind: 'heatmap' }
  /** The bookmarked cards of the decks in the space. */
  | { kind: 'bookmarks' }
  /** The part of the app's calendar that belongs to the space. */
  | { kind: 'calendar' }
  | { kind: 'exam'; title: string; date: string | null; eventId?: string }
  | { kind: 'plugin'; pluginId: string; blockId: string; title?: string; pluginName?: string }

/** A module: what it shows, how many of the four columns it spans, and whether it is folded. */
export type SpaceModule = SpaceModuleKind & { id: string; w: number; collapsed: boolean }

export interface SpaceGroup {
  id: string
  title: string
  collapsed: boolean
  modules: SpaceModule[]
}

export interface Space {
  background?: string
  color: SpaceColor
  pattern: SpacePattern
  /** The name of the space's icon in Lucide ("FlaskConical"); without one it shows the icon of every space. */
  icon?: string
  seen?: string[]
  groups: SpaceGroup[]
}

/** What every space starts with. */
export interface SpaceDefaults {
  background?: string
  color: SpaceColor
  pattern: SpacePattern
  /** New modules pop in, the statistics cheer when nothing is due, a ticked-off list celebrates. */
  playful: boolean
  autoSort: boolean
}

export const DEFAULT_SPACE_DEFAULTS: SpaceDefaults = { color: 'sky', pattern: 'dots', playful: true, autoSort: true }

export const COLUMNS = 4

const WIDTHS: Record<SpaceModuleKind['kind'], number> = {
  deck: 1,
  folder: 4,
  note: 2,
  file: 1,
  text: 2,
  image: 2,
  todo: 1,
  link: 2,
  stats: 4,
  tiles: 4,
  counts: 2,
  progress: 4,
  study: 1,
  forget: 1,
  heatmap: 4,
  bookmarks: 4,
  calendar: 2,
  exam: 2,
  plugin: 2
}

export function nameOfPluginId(id: string): string {
  const words = id.replace(/[-_.]+/g, ' ').trim()
  return words ? words[0].toUpperCase() + words.slice(1) : id
}

export const newId = (): string => Math.random().toString(36).slice(2, 10)

/** A new module of a kind, at its usual width. */
export const newModule = (kind: SpaceModuleKind): SpaceModule => ({ ...kind, id: newId(), w: WIDTHS[kind.kind], collapsed: false })

/** The id of the group a new space starts with, its statistics: an empty space shows its starter in its place. */
export const STARTER_GROUP_ID = 'overview'

/** Whether the space still has only what it started with. */
export const onlyStarterGroup = (groups: readonly SpaceGroup[]): boolean =>
  groups.length === 1 && groups[0].id === STARTER_GROUP_ID && groups[0].modules.length === 1 && groups[0].modules[0].kind === 'stats'

export const newGroup = (title: string, modules: SpaceModule[] = []): SpaceGroup => ({ id: newId(), title, collapsed: false, modules })

const oneOf = <T extends string>(list: readonly T[], value: unknown, fallback: T): T =>
  list.includes(value as T) ? (value as T) : fallback
const LABEL_LIMIT = 200
const readLabel = <K extends string>(key: K, value: unknown): { [P in K]?: string } =>
  (typeof value === 'string' && value !== '' ? { [key]: value.slice(0, LABEL_LIMIT) } : {}) as { [P in K]?: string }
const text = (v: unknown): string => (typeof v === 'string' ? v : '')

export function readSpaceDefaults(stored: unknown): SpaceDefaults {
  const s = (stored && typeof stored === 'object' ? stored : {}) as Partial<Record<keyof SpaceDefaults, unknown>>
  return {
    color: oneOf(SPACE_COLORS, s.color, DEFAULT_SPACE_DEFAULTS.color),
    pattern: oneOf(SPACE_PATTERNS, s.pattern, DEFAULT_SPACE_DEFAULTS.pattern),
    ...readBackground(s.background),
    playful: typeof s.playful === 'boolean' ? s.playful : DEFAULT_SPACE_DEFAULTS.playful,
    autoSort: typeof s.autoSort === 'boolean' ? s.autoSort : DEFAULT_SPACE_DEFAULTS.autoSort
  }
}

function readKind(r: Record<string, unknown>): SpaceModuleKind | null {
  switch (r.kind) {
    case 'deck':
      return typeof r.deckId === 'number' ? { kind: 'deck', deckId: r.deckId } : null
    case 'folder':
    case 'note':
    case 'file':
      return typeof r.path === 'string' ? { kind: r.kind, path: r.path } : null
    case 'text':
      return { kind: 'text', html: text(r.html) }
    case 'image':
      return { kind: 'image', image: typeof r.image === 'string' ? r.image : null, size: oneOf(['small', 'medium', 'large'], r.size, 'medium') }
    case 'todo': {
      const items = Array.isArray(r.items) ? r.items : []
      return {
        kind: 'todo',
        title: text(r.title),
        items: items.flatMap((i): TodoItem[] =>
          i && typeof i === 'object' && typeof (i as TodoItem).id === 'string'
            ? [{ id: (i as TodoItem).id, text: text((i as TodoItem).text), done: (i as TodoItem).done === true }]
            : []
        )
      }
    }
    case 'link':
      return { kind: 'link', url: text(r.url), title: text(r.title), embed: r.embed !== false }
    case 'stats':
    case 'tiles':
    case 'counts':
    case 'progress':
    case 'study':
    case 'forget':
    case 'heatmap':
    case 'bookmarks':
    case 'calendar':
      return { kind: r.kind }
    case 'exam':
      return { kind: 'exam', title: text(r.title), date: isLocalDate(r.date) ? r.date : null, ...(typeof r.eventId === 'string' && r.eventId && { eventId: r.eventId }) }
    // a plug-in's block stays while its plug-in is off, to come back with it
    case 'plugin':
      return typeof r.pluginId === 'string' && typeof r.blockId === 'string' 
        ? { kind: 'plugin', pluginId: r.pluginId, blockId: r.blockId, ...readLabel('title', r.title), ...readLabel('pluginName', r.pluginName) }
        : null
  }
  return null
}

function readModule(raw: unknown): SpaceModule | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const kind = readKind(r)
  if (!kind || typeof r.id !== 'string') return null
  const w = Math.min(Math.max(Math.round(Number(r.w)) || WIDTHS[kind.kind], 1), COLUMNS)
  return { ...kind, id: r.id, w, collapsed: r.collapsed === true }
}

function readSpace(raw: unknown): Space | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const groups = (Array.isArray(r.groups) ? r.groups : []).flatMap((g): SpaceGroup[] => {
    if (!g || typeof g !== 'object' || typeof (g as SpaceGroup).id !== 'string') return []
    const modules = Array.isArray((g as SpaceGroup).modules) ? (g as SpaceGroup).modules.map(readModule).filter((m): m is SpaceModule => m !== null) : []
    return [{ id: (g as SpaceGroup).id, title: text((g as SpaceGroup).title), collapsed: (g as SpaceGroup).collapsed === true, modules }]
  })
  const icon = typeof r.icon === 'string' && /^[A-Z][A-Za-z0-9]*$/.test(r.icon) ? { icon: r.icon } : {}
  return { color: oneOf(SPACE_COLORS, r.color, 'plain'), pattern: oneOf(SPACE_PATTERNS, r.pattern, 'none'), ...readBackground(r.background), ...icon, ...readSeen(r.seen), groups: withoutRepeats(groups) }
}

/** The stored spaces by folder path; what cannot be read is left out. */
export function readSpaces(stored: unknown): Record<string, Space> {
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return {}
  const out: Record<string, Space> = {}
  for (const [path, raw] of Object.entries(stored)) {
    const space = readSpace(raw)
    if (space) out[path] = space
  }
  return out
}

const mapModules = (space: Space, fn: (m: SpaceModule) => SpaceModule): Space => ({
  ...space,
  groups: space.groups.map((g) => ({ ...g, modules: g.modules.map(fn) }))
})

/** Keeps the spaces with their folders when a folder is moved or renamed; a trashed folder's space goes with it. */
export function relocateSpaces(spaces: Record<string, Space>, from: string, to: string | null): Record<string, Space> {
  const out: Record<string, Space> = {}
  for (const [path, space] of Object.entries(spaces)) {
    if (isWithin(path, from) && to === null) continue
    const moved = mapModules(space, (m) =>
      'path' in m && isWithin(m.path, from) && to !== null ? { ...m, path: movedPath(m.path, from, to) } : m
    )
    out[isWithin(path, from) && to !== null ? movedPath(path, from, to) : path] = relocateSeen(moved, space, from, to)
  }
  return out
}

/** The decks, folders, notes and files of the folder that no module of the space shows yet. */
export function unsorted(space: Space, children: readonly ContentNode[], files: readonly string[] = []): SpaceModuleKind[] {
  const shown = space.groups.flatMap((g) => g.modules)
  const has = (test: (m: SpaceModule) => boolean): boolean => shown.some(test)
  const showsPath = (path: string): boolean => has((m) => 'path' in m && m.path === path)
  const content = children.flatMap((n): SpaceModuleKind[] => {
    if (n.kind === 'pdf' || n.kind === 'file') return []
    if (n.kind === 'deck') return has((m) => m.kind === 'deck' && m.deckId === n.deck.id) ? [] : [{ kind: 'deck', deckId: n.deck.id }]
    return showsPath(n.entry.path) ? [] : [{ kind: n.kind, path: n.entry.path }]
  })
  return [...content, ...files.filter((path) => !showsPath(path)).map((path): SpaceModuleKind => ({ kind: 'file', path }))]
}

/** A first space for a folder: an overview with its statistics, then its decks, folders, notes and PDFs, each in a group. */
export function generateSpace(children: readonly ContentNode[], defaults: SpaceDefaults): Space {
  const of = (kind: ContentNode['kind']): SpaceModule[] =>
    children.flatMap((n): SpaceModule[] =>
      n.kind !== kind
        ? []
        : [
            newModule(
              n.kind === 'deck'
                ? { kind: 'deck', deckId: n.deck.id }
                : n.kind === 'pdf'
                  ? { kind: 'file', path: n.entry.path }
                  : { kind: n.kind, path: n.entry.path }
            )
          ]
    )
  const groups = [
    { ...newGroup('Overview', [newModule({ kind: 'stats' })]), id: STARTER_GROUP_ID },
    newGroup('Decks', of('deck')),
    newGroup('Folders', of('folder')),
    newGroup('Notes', of('note')),
    newGroup('PDFs', of('pdf'))
  ].filter((g) => g.modules.length > 0)
  return { ...lookOf(defaults), seen: [], groups }
}

/** Moves a module before or after another one, or to the end of a group, also into another group. */
export function moveModule(space: Space, id: string, to: { group: string; before?: string; after?: string }): Space {
  const moving = space.groups.flatMap((g) => g.modules).find((m) => m.id === id)
  const target = to.before ?? to.after
  if (!moving || target === id || !space.groups.some((g) => g.id === to.group)) return space
  const groups = space.groups.map((g) => ({ ...g, modules: g.modules.filter((m) => m.id !== id) }))
  return {
    ...space,
    groups: groups.map((g) => {
      if (g.id !== to.group) return g
      const found = target ? g.modules.findIndex((m) => m.id === target) : -1
      const at = found === -1 ? g.modules.length : found + (to.after ? 1 : 0)
      return { ...g, modules: [...g.modules.slice(0, at), moving, ...g.modules.slice(at)] }
    })
  }
}

/** The decks a group stands for: its deck modules and the decks below its folder modules, each once. */
export function decksOfGroup(group: SpaceGroup, nodes: readonly ContentNode[], decks: readonly DeckInfo[]): DeckInfo[] {
  const found = group.modules.flatMap((m): DeckInfo[] => {
    if (m.kind === 'deck') return decks.filter((d) => d.id === m.deckId)
    if (m.kind === 'folder') return decksBelow(findFolderNode(nodes, m.path)?.children ?? [])
    return []
  })
  return [...new Map(found.map((d) => [d.id, d])).values()]
}
