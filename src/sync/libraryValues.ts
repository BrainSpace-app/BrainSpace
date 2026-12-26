import { isObject } from '../shared/objects'
import { CALENDAR_SETTING, readCalendarEvents, type CalendarEvent } from '../shared/calendar'
import type { ExamEvent, ExamModule } from '../shared/exam'
import { mergeText } from '../shared/mergeText'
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
  exams?(): ExamEvent[]
  known?(key: string): string | undefined
  isPrivate?(module: SpaceModule): boolean
  roundOf?(page: string, id: string): number
}

export interface LocalValues {
  settings: Record<string, unknown>
  annotations: Map<string, PdfAnnotation[]>
  movedExams?: ExamEvent[]
}

export const MARK = 'mark/'
export const PLACE = 'place/'
export const SPACE = 'space/'
export const BLOCK = 'block/'
export const EVENT = 'event/'
export const OWN = 'own/'
const [LIMIT, FAVORITE, DEFAULTS] = ['limit/', 'favorite/', 'defaults']
const AUTOMATIC = automaticId('')
const REPEAT = /#\d+$/

interface Page {
  color: string
  pattern: string
  icon?: string
  groups: { id: string; title: string; collapsed?: boolean; private?: true; round?: number; modules: string[] }[]
}

export type Json = Record<string, unknown>

export const objectOf = (value: unknown): Json => (isObject(value) ? value : {})
export const isEntry = (ref: string | null): ref is string => !!ref && !ref.includes('/')
const isPage = (ref: string | null, places: Places): ref is string => isEntry(ref) || (places.shared && ref === '')
const isAutomaticItem = (id: string): boolean => id.startsWith(AUTOMATIC) && !id.startsWith(automaticId('group:'))

export function parse(json: string | undefined): unknown {
  try {
    return json === undefined ? undefined : (JSON.parse(json) as unknown)
  } catch {
    return undefined
  }
}

const linkedExam = (module: ExamModule, places: Places): ExamEvent | undefined =>
  module.eventId === undefined ? undefined : places.exams?.().find((event) => event.id === module.eventId)

function withSharedDate(module: ExamModule, places: Places): ExamModule {
  const { eventId: _, ...own } = module
  const event = linkedExam(module, places)
  return event ? { ...own, title: event.title || module.title, date: event.date } : own
}

export function encodeModule(module: SpaceModule, places: Places, folder = ''): string | null {
  if (places.shared && module.kind === 'exam' && module.eventId !== undefined && !linkedExam(module, places)) {
    const known = places.known?.(`${BLOCK}${folder}/${module.id}`)
    if (known !== undefined) return known
  }
  const { id: _, ...all } = places.shared && module.kind === 'exam' ? withSharedDate(module, places) : module
  const { collapsed: __, ...unfolded } = all
  const { private: ___, ...open } = unfolded
  const shown = places.shared ? (open as typeof all) : all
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

const SPACE_REF = /^s-[0-9a-f-]+:/

export function steadyId(module: SpaceModule, json: string): string {
  if (!isAutomaticItem(module.id)) return module.id
  const { kind, deck, ref } = JSON.parse(json) as Record<'kind' | 'deck' | 'ref', string>
  return `${automaticId(`${kind}:${deck ?? ref.replace(SPACE_REF, '')}`)}${REPEAT.exec(module.id)?.[0] ?? ''}`
}

export function localId(module: Json): Json {
  const id = module.id as string
  if (!isAutomaticItem(id)) return module
  const key = itemKey(module as unknown as SpaceModule)
  return key === null ? module : { ...module, id: `${automaticId(key)}${REPEAT.exec(id)?.[0] ?? ''}` }
}

export function mergeMark(base: string, mine: string, theirs: string): string {
  const [before, own, other] = [base, mine, theirs].map((json) => readPdfAnnotations([parse(json)])[0])
  if (!before || !own || !other) return mine
  const pick = <K extends keyof PdfAnnotation>(key: K): PdfAnnotation[K] => (JSON.stringify(own[key]) === JSON.stringify(before[key]) ? other[key] : own[key])
  const later = other.updatedAt > own.updatedAt ? other : own
  return JSON.stringify({
    ...own,
    color: pick('color'),
    rects: pick('rects'),
    quote: pick('quote'),
    comment: mergeText(before.comment, own.comment, other.comment) ?? later.comment,
    updatedAt: later.updatedAt
  } satisfies PdfAnnotation)
}

export const isWithheld = (module: SpaceModule, places: Places): boolean => encodeModule(module, places) === null

export function decodeModule(id: string, json: string | undefined, places: Places): Json | null {
  const raw = parse(json)
  if (!isObject(raw)) return null
  const { deck, ref, ...rest } = raw
  if (places.shared) {
    delete rest.eventId
    delete rest.private
  }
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
    const groups = space.groups.map(({ id, title, collapsed, modules, private: isPrivate }) => {
      const shown = modules.flatMap((module) => {
        const json = encodeModule(module, places, ref)
        if (json === null) return []
        const shownId = places.shared ? steadyId(module, json) : module.id
        const round = places.roundOf?.(ref, shownId) ?? 0
        out.set(`${BLOCK}${ref}/${shownId}`, round ? JSON.stringify({ ...objectOf(parse(json)), round }) : json)
        return [shownId]
      })
      const round = places.roundOf?.(ref, id) ?? 0
      return { id, title, ...(!places.shared && { collapsed, ...(isPrivate && { private: isPrivate }) }), ...(round && { round }), modules: shown }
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

function decodeSpaces(values: Values, places: Places, before: unknown, movedExams: ExamEvent[]): Record<string, Space> {
  const blocks = new Map<string, Map<string, Json>>()
  const shownIds = new Map<Json, Json>()
  for (const [key, json] of values) {
    if (!key.startsWith(BLOCK)) continue
    const [folder, id] = key.slice(BLOCK.length).split(/\/(.*)/s)
    const module = id ? decodeModule(id, json, places) : null
    if (module) shownIds.set(module, places.shared ? localId(module) : module)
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
      ...(places.shared && { private: undefined }),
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
  return Object.fromEntries(Object.entries(read).map(([path, page]) => [path, Object.hasOwn(local, path) ? withLocalParts(page, local[path], places, (module, own) => withLocalExam(module, own, path, places, movedExams)) : page]))
}

function withLocalExam(module: ExamModule, own: ExamModule, path: string, places: Places, movedExams: ExamEvent[]): ExamModule {
  const event = linkedExam(own, places)
  if (!event) return module
  const { title, date } = withSharedDate(own, places)
  const same = title === module.title && date === module.date
  if (!same && (event.space !== path || module.date === null)) return module
  if (!same && module.date !== null) movedExams.push({ ...event, title: module.title, date: module.date })
  return { ...module, title: own.title, date: own.date, eventId: event.id }
}

function withLocalParts(page: Space, before: Space, places: Places, examOf: (module: ExamModule, own: ExamModule) => ExamModule): Space {
  const seen = before.seen ? { seen: before.seen } : {}
  if (!places.shared) return { ...page, ...seen }
  const folded = new Set([...before.groups, ...before.groups.flatMap((group) => group.modules)].filter((part) => part.collapsed).map((part) => part.id))
  const linked = new Map(before.groups.flatMap((group) => group.modules).flatMap((module) => (module.kind === 'exam' && module.eventId !== undefined ? [[module.id, module] as const] : [])))
  const localModule = (module: SpaceModule): SpaceModule => {
    const own = linked.get(module.id)
    return { ...(own && module.kind === 'exam' ? examOf(module, own) : module), collapsed: folded.has(module.id) }
  }
  const groups = page.groups.map((group) => ({ ...group, collapsed: folded.has(group.id), modules: group.modules.map(localModule) }))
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

  const movedExams: ExamEvent[] = []
  return {
    settings: {
      deckFolders: Object.fromEntries(deckFolders),
      folderLimits: Object.fromEntries(inOrder(folderLimits, Object.keys(objectOf(settings.folderLimits)), ([path]) => path)),
      favoriteSpaces: inOrder(favorites, known, (path) => path),
      ...(isObject(defaults) && { spaceDefaults: defaults }),
      [CALENDAR_SETTING]: inOrder<CalendarEvent>(events, order, (event) => event.id),
      spaces: decodeSpaces(values, places, settings.spaces, movedExams)
    },
    annotations,
    movedExams
  }
}

const holdsModule = (key: string): boolean => key.startsWith(BLOCK) || key.startsWith(OWN)

const contentOf = (json: string): string => {
  const { w: _, collapsed: __, round: ___, ...content } = objectOf(parse(json))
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
    if (!holdsModule(key)) continue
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
      const module = holdsModule(key) ? objectOf(parse(json)) : {}
      if (module.kind === 'image' && typeof module.image === 'string' && renamed.has(module.image)) return [key, JSON.stringify({ ...module, image: renamed.get(module.image) })]
      const html = module.kind === 'text' && typeof module.html === 'string' ? renameMediaRefs(module.html, renamed) : null
      return html === null || html === module.html ? [key, json] : [key, JSON.stringify({ ...module, html })]
    })
  )
}

export function renameSpaceImages(stored: unknown, renamed: ReadonlyMap<string, string>, isMeant: (path: string, group: SpaceGroup, module: SpaceModule) => boolean = () => true): Record<string, Space> {
  const module = (m: SpaceModule): SpaceModule => {
    if (m.kind === 'image' && m.image) return { ...m, image: renamed.get(m.image) ?? m.image }
    return m.kind === 'text' ? { ...m, html: renameMediaRefs(m.html, renamed) } : m
  }
  return Object.fromEntries(Object.entries(readSpaces(stored)).map(([path, space]) => [path, { ...space, groups: space.groups.map((group) => ({ ...group, modules: group.modules.map((one) => (isMeant(path, group, one) ? module(one) : one)) })) }]))
}
