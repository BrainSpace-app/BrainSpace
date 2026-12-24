import { CALENDAR_SETTING, readCalendarEvents, type CalendarEvent } from '../shared/calendar'
import { imageRefs, renameMediaRefs } from '../shared/cardHtml'
import { readPdfAnnotations, type PdfAnnotation } from '../shared/pdfs'
import { readSpaces, type Space, type SpaceGroup, type SpaceModule } from '../shared/spaces'
import { automaticId, itemKey } from '../shared/spaceSeen'

export type Values = Map<string, string>

export interface Places {
  deckUid(id: number): string | null
  deckId(uid: string): number | null
  ref(path: string): string | null
  path(ref: string): string | null
  shared: boolean
}

export interface LocalValues {
  settings: Record<string, unknown>
  annotations: Map<string, PdfAnnotation[]>
}

export const MARK = 'mark/'
export const PLACE = 'place/'
export const SPACE = 'space/'
export const BLOCK = 'block/'
const [LIMIT, FAVORITE, EVENT, DEFAULTS] = ['limit/', 'favorite/', 'event/', 'defaults']
const AUTOMATIC = automaticId('')
const REPEAT = /#\d+$/

interface Page {
  color: string
  pattern: string
  icon?: string
  groups: { id: string; title: string; collapsed?: boolean; modules: string[] }[]
}

type Json = Record<string, unknown>

const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)
const objectOf = (value: unknown): Json => (isObject(value) ? value : {})
const isEntry = (ref: string | null): ref is string => !!ref && !ref.includes('/')
const isPage = (ref: string | null, places: Places): ref is string => isEntry(ref) || (places.shared && ref === '')
const isAutomaticItem = (id: string): boolean => id.startsWith(AUTOMATIC) && !id.startsWith(automaticId('group:'))

export function parse(json: string | undefined): unknown {
  try {
    return json === undefined ? undefined : (JSON.parse(json) as unknown)
  } catch {
    return undefined
  }
}

function encodeModule(module: SpaceModule, places: Places): string | null {
  const { id: _, ...all } = module
  const { collapsed: __, ...unfolded } = all
  const shown = places.shared ? (unfolded as typeof all) : all
  if (shown.kind === 'deck') {
    const { deckId, ...rest } = shown
    const deck = places.deckUid(deckId)
    return deck && JSON.stringify({ ...rest, deck })
  }
  if ('path' in shown) {
    const { path, ...rest } = shown
    const ref = places.ref(path)
    return ref === null ? null : JSON.stringify({ ...rest, ref })
  }
  return JSON.stringify(shown)
}

function sharedId(module: SpaceModule, json: string, places: Places): string {
  if (!places.shared || !isAutomaticItem(module.id)) return module.id
  const { kind, deck, ref } = JSON.parse(json) as Record<'kind' | 'deck' | 'ref', string>
  return `${automaticId(`${kind}:${deck ?? ref}`)}${REPEAT.exec(module.id)?.[0] ?? ''}`
}

function localId(module: Json, places: Places): Json {
  const id = module.id as string
  if (!places.shared || !isAutomaticItem(id)) return module
  const key = itemKey(module as unknown as SpaceModule)
  return key === null ? module : { ...module, id: `${automaticId(key)}${REPEAT.exec(id)?.[0] ?? ''}` }
}

export const isWithheld = (module: SpaceModule, places: Places): boolean => encodeModule(module, places) === null

function decodeModule(id: string, json: string | undefined, places: Places): Json | null {
  const raw = parse(json)
  if (!isObject(raw)) return null
  const { deck, ref, ...rest } = raw
  if (rest.kind === 'deck') {
    const deckId = typeof deck === 'string' ? places.deckId(deck) : null
    return deckId === null ? null : { ...rest, id, deckId }
  }
  if (typeof ref !== 'string') return { ...rest, id }
  const path = places.path(ref)
  return path === null ? null : { ...rest, id, path }
}

export function encodeValues({ settings, annotations }: LocalValues, places: Places): Values {
  const out: Values = new Map()
  for (const [id, path] of Object.entries(objectOf(settings.deckFolders))) {
    const deck = places.deckUid(Number(id))
    const ref = typeof path === 'string' ? places.ref(path) : null
    if (deck && ref !== null) out.set(PLACE + deck, JSON.stringify(ref))
  }
  for (const [path, limit] of Object.entries(objectOf(settings.folderLimits))) {
    const ref = places.ref(path)
    if (isEntry(ref)) out.set(LIMIT + ref, JSON.stringify(limit))
  }
  for (const path of Array.isArray(settings.favoriteSpaces) ? (settings.favoriteSpaces as unknown[]) : []) {
    const ref = typeof path === 'string' ? places.ref(path) : null
    if (isEntry(ref)) out.set(FAVORITE + ref, 'true')
  }
  if (isObject(settings.spaceDefaults)) out.set(DEFAULTS, JSON.stringify(settings.spaceDefaults))
  for (const event of readCalendarEvents(settings[CALENDAR_SETTING])) {
    out.set(EVENT + event.id, JSON.stringify({ ...event, space: event.space && places.ref(event.space) }))
  }
  for (const [path, space] of Object.entries(readSpaces(settings.spaces))) {
    const ref = places.ref(path)
    if (!isPage(ref, places)) continue
    const groups = space.groups.map(({ id, title, collapsed, modules }) => {
      const shown = modules.flatMap((module) => {
        const json = encodeModule(module, places)
        if (json === null) return []
        const shownId = sharedId(module, json, places)
        out.set(`${BLOCK}${ref}/${shownId}`, json)
        return [shownId]
      })
      return { id, title, ...(!places.shared && { collapsed }), modules: shown }
    })
    const page: Page = { color: space.color, pattern: space.pattern, ...(space.icon && { icon: space.icon }), groups }
    out.set(SPACE + ref, JSON.stringify(page))
  }
  for (const [path, list] of annotations) {
    const ref = places.ref(path)
    if (isEntry(ref)) for (const mark of list) out.set(`${MARK}${ref}/${mark.id}`, JSON.stringify(mark))
  }
  return out
}

function inOrder<T>(items: T[], known: readonly string[], key: (item: T) => string): T[] {
  const position = new Map(known.map((id, i) => [id, i]))
  const at = (item: T): number => position.get(key(item)) ?? known.length
  return items.sort((a, b) => at(a) - at(b) || (key(a) < key(b) ? -1 : 1))
}

function decodeSpaces(values: Values, places: Places, before: unknown): Record<string, Space> {
  const blocks = new Map<string, Map<string, Json>>()
  const shownIds = new Map<Json, Json>()
  for (const [key, json] of values) {
    if (!key.startsWith(BLOCK)) continue
    const [folder, id] = key.slice(BLOCK.length).split(/\/(.*)/s)
    const module = id ? decodeModule(id, json, places) : null
    if (module) shownIds.set(module, localId(module, places))
    if (module) blocks.set(folder, (blocks.get(folder) ?? new Map<string, Json>()).set(id, module))
  }
  const local = readSpaces(before)
  const order = Object.keys(local)
  const pages: [string, unknown][] = []
  for (const [key, json] of values) {
    if (!key.startsWith(SPACE)) continue
    const folder = key.slice(SPACE.length)
    const path = places.path(folder)
    const page = parse(json)
    if (path === null || !isObject(page)) continue
    const left = new Map([...(blocks.get(folder) ?? [])].sort(([a], [b]) => (a < b ? -1 : 1)))
    const take = (id: unknown): Json[] => {
      const module = left.get(String(id))
      left.delete(String(id))
      return module ? [shownIds.get(module)!] : []
    }
    const groups = (Array.isArray(page.groups) ? page.groups : []).filter(isObject).map((group) => ({
      ...group,
      modules: (Array.isArray(group.modules) ? (group.modules as unknown[]) : []).flatMap(take)
    }))
    if (left.size) {
      const last = groups.at(-1)
      if (last) last.modules.push(...[...left.values()].map((module) => shownIds.get(module)!))
      else groups.push({ id: `${folder}-rest`, title: '', collapsed: false, modules: [...left.values()].map((module) => shownIds.get(module)!) } as (typeof groups)[number])
    }
    pages.push([path, { ...page, groups }])
  }
  const read = readSpaces(Object.fromEntries(inOrder(pages, order, ([path]) => path)))
  return Object.fromEntries(Object.entries(read).map(([path, page]) => [path, Object.hasOwn(local, path) ? withLocalParts(page, local[path], places) : page]))
}

function withLocalParts(page: Space, before: Space, places: Places): Space {
  const seen = before.seen ? { seen: before.seen } : {}
  if (!places.shared) return { ...page, ...seen }
  const folded = new Set([...before.groups, ...before.groups.flatMap((group) => group.modules)].filter((part) => part.collapsed).map((part) => part.id))
  const groups = page.groups.map((group) => ({ ...group, collapsed: folded.has(group.id), modules: group.modules.map((module) => ({ ...module, collapsed: folded.has(module.id) })) }))
  for (const group of before.groups) {
    group.modules.forEach((module, i) => {
      if (!isWithheld(module, places)) return
      let into = groups.find((other) => other.id === group.id) ?? groups.at(-1)
      if (!into) groups.push((into = { ...group, modules: [] }))
      const earlier = new Set(group.modules.slice(0, i).map((other) => other.id))
      into.modules.splice(into.modules.findLastIndex((other) => earlier.has(other.id)) + 1, 0, module)
    })
  }
  return { ...page, ...seen, groups }
}

export function decodeValues(values: Values, places: Places, local: LocalValues): LocalValues {
  const { settings } = local
  const entries = (prefix: string): [string, unknown][] =>
    [...values].flatMap(([key, json]): [string, unknown][] => (key.startsWith(prefix) ? [[key.slice(prefix.length), parse(json)]] : []))

  const deckFolders = entries(PLACE).flatMap(([deck, ref]): [string, string][] => {
    const id = places.deckId(deck)
    const path = typeof ref === 'string' ? places.path(ref) : null
    return id !== null && path ? [[String(id), path]] : []
  })
  const folderLimits = entries(LIMIT).flatMap(([ref, limit]): [string, unknown][] => {
    const path = places.path(ref)
    return path && isObject(limit) ? [[path, limit]] : []
  })
  const favorites = entries(FAVORITE).flatMap(([ref]) => places.path(ref) ?? [])
  const known = Array.isArray(settings.favoriteSpaces) ? (settings.favoriteSpaces as unknown[]).map(String) : []
  const events = readCalendarEvents(
    entries(EVENT).map(([, event]) => (isObject(event) && typeof event.space === 'string' ? { ...event, space: places.path(event.space) } : event))
  )
  const order = readCalendarEvents(settings[CALENDAR_SETTING]).map((e) => e.id)
  const defaults = parse(values.get(DEFAULTS))

  const annotations = new Map<string, PdfAnnotation[]>()
  for (const [key, mark] of entries(MARK)) {
    const path = places.path(key.slice(0, key.indexOf('/')))
    const [read] = readPdfAnnotations([mark])
    if (path && read) annotations.set(path, [...(annotations.get(path) ?? []), read])
  }
  for (const list of annotations.values()) list.sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1))

  return {
    settings: {
      deckFolders: Object.fromEntries(deckFolders),
      folderLimits: Object.fromEntries(inOrder(folderLimits, Object.keys(objectOf(settings.folderLimits)), ([path]) => path)),
      favoriteSpaces: inOrder(favorites, known, (path) => path),
      ...(isObject(defaults) && { spaceDefaults: defaults }),
      [CALENDAR_SETTING]: inOrder<CalendarEvent>(events, order, (event) => event.id),
      spaces: decodeSpaces(values, places, settings.spaces)
    },
    annotations
  }
}

const contentOf = (json: string): string => {
  const { w: _, collapsed: __, ...content } = objectOf(parse(json))
  return JSON.stringify(Object.entries(content).sort(([a], [b]) => (a < b ? -1 : 1)))
}

export function isRepeatedBlock(key: string, json: string, there: ReadonlyMap<string, string>): boolean {
  if (!key.startsWith(BLOCK)) return false
  const page = key.slice(0, key.indexOf('/', BLOCK.length) + 1)
  if (!there.has(SPACE + page.slice(BLOCK.length, -1))) return false
  const content = contentOf(json)
  return [...there].some(([other, value]) => other.startsWith(page) && contentOf(value) === content)
}

export function imagesIn(values: ReadonlyMap<string, string>): Set<string> {
  const names = new Set<string>()
  for (const [key, json] of values) {
    if (!key.startsWith(BLOCK)) continue
    const module = objectOf(parse(json))
    if (module.kind === 'image' && typeof module.image === 'string') names.add(module.image)
    if (module.kind === 'text' && typeof module.html === 'string') for (const name of imageRefs(module.html)) names.add(name)
  }
  return names
}

export function renameValueImages(values: Values, renamed: ReadonlyMap<string, string>): Values {
  if (!renamed.size) return values
  return new Map(
    [...values].map(([key, json]): [string, string] => {
      const module = key.startsWith(BLOCK) ? objectOf(parse(json)) : {}
      if (module.kind === 'image' && typeof module.image === 'string' && renamed.has(module.image)) return [key, JSON.stringify({ ...module, image: renamed.get(module.image) })]
      const html = module.kind === 'text' && typeof module.html === 'string' ? renameMediaRefs(module.html, renamed) : null
      return html === null || html === module.html ? [key, json] : [key, JSON.stringify({ ...module, html })]
    })
  )
}

export function renameSpaceImages(stored: unknown, renamed: ReadonlyMap<string, string>): Record<string, Space> {
  const module = (m: SpaceModule): SpaceModule => {
    if (m.kind === 'image' && m.image) return { ...m, image: renamed.get(m.image) ?? m.image }
    return m.kind === 'text' ? { ...m, html: renameMediaRefs(m.html, renamed) } : m
  }
  const group = (g: SpaceGroup): SpaceGroup => ({ ...g, modules: g.modules.map(module) })
  return Object.fromEntries(Object.entries(readSpaces(stored)).map(([path, space]) => [path, { ...space, groups: space.groups.map(group) }]))
}
