import type * as Y from 'yjs'
import type { ActivityEntry, ActivityPage, ActivityQuery } from '../shared/spaceActivity'
import { isWithin } from '../shared/notes'
import { DeckLog, ItemLog, type Change, type ItemAction, type ItemKind } from './activityLog'
import { insideOf, isPrivateIn } from './libraryHosts'
import { ALIASES, isUid, joined, nameOf, Tree } from './libraryTree'
import type { SyncRows } from './rows'
import { isSharedDoc } from './spaceLinks'

export const ACTIVITY = 'activity'
export const SEEN = 'activitySeen'
export const MOST_ENTRIES = 500
export const TOGETHER_MS = 30 * 60_000
const TOUCH_MS = 60_000
const MAX_AHEAD_MS = 5 * 60_000
const MOST_CARDS = 1_000_000
const NAME_LENGTH = 200
const LONGEST_NAME = 1000
const PAGE_SIZE = 50

export interface MemberEvent {
  name: string
  at: number
  joined: boolean
}

export interface ActivitySpace {
  doc: string
  path: string
  events: readonly MemberEvent[]
  members: readonly string[]
}

interface Entry {
  key: string
  at: number
  start: number
  by: string
  device: string
  action: ItemAction
  kind: ItemKind
  uid: string
  name: string
  from?: string
  count: number
}

interface Seen {
  at: number
  devices: Record<string, number>
  members: string[] | null
}

interface Known {
  entries: Entry[]
  aliases: Map<string, string>
}

export interface ActivityDeps {
  rows: SyncRows
  doc(id: string): Y.Doc | undefined
  open(): void
  user(): string | null
  device: string
  clock(): number
  transact(fn: () => void): void
}

const ACTIONS: readonly ItemAction[] = ['edited', 'renamed', 'moved', 'added', 'deleted']
const KINDS: readonly ItemKind[] = ['note', 'pdf', 'file', 'folder', 'deck', 'card', 'page']
const KEY = /^([A-Za-z0-9_-]{1,8})\/(\d{1,4})$/
const DEVICE = /^[A-Za-z0-9_-]{1,8}$/
const UNREADABLE = /[\p{Cc}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]/gu

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const isTime = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0
const isShort = (value: unknown): value is string => typeof value === 'string' && value.length <= LONGEST_NAME
const plain = (name: string): string => name.replace(UNREADABLE, ' ')
const shortened = (name: string): string => [...plain(name).slice(0, LONGEST_NAME)].slice(0, NAME_LENGTH).join('')
const deviceKey = (device: string): string => device.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 8) || '0'
const slotOf = ({ kind, uid, action }: Pick<Entry, 'kind' | 'uid' | 'action'>): string => (kind === 'card' ? `card/${action}/${uid}` : kind === 'page' ? `page/${uid}` : `item/${uid}`)
const newestFirst = (a: Entry, b: Entry): number => b.at - a.at || (a.key < b.key ? 1 : -1)

function readEntry(key: string, raw: unknown): Entry | null {
  const writer = KEY.exec(key)
  if (!writer || !isObject(raw)) return null
  const { t, s = t, b, d = writer[1], a, k, u, n, f, c = 1 } = raw
  if (!isTime(t) || !isTime(s) || s > t || !isShort(b) || b === '' || plain(b) !== b || typeof d !== 'string' || !DEVICE.test(d)) return null
  if (!ACTIONS.includes(a as ItemAction) || !KINDS.includes(k as ItemKind) || !isShort(n) || (f !== undefined && !isShort(f))) return null
  if (typeof u !== 'string' || !(isUid(u) || (u === '' && k === 'page')) || (n === '' && u !== '')) return null
  if (!isTime(c) || c > MOST_CARDS) return null
  return { key, at: t, start: s, by: b, device: d, action: a as ItemAction, kind: k as ItemKind, uid: u, name: plain(n), ...(f === undefined ? {} : { from: plain(f) }), count: c }
}

function readEntries(doc: Y.Doc): Entry[] {
  const entries: Entry[] = []
  doc.getMap<unknown>(ACTIVITY).forEach((raw, key) => {
    const entry = readEntry(key, raw)
    if (entry) entries.push(entry)
  })
  return entries
}

const stored = ({ key, at, start, by, device, action, kind, uid, name, from, count }: Entry): Record<string, unknown> => ({
  t: at,
  ...(start === at ? {} : { s: start }),
  b: by,
  ...(key.startsWith(`${device}/`) ? {} : { d: device }),
  a: action,
  k: kind,
  u: uid,
  n: name,
  ...(from === undefined ? {} : { f: from }),
  ...(count === 1 ? {} : { c: count })
})

function merged(before: Entry, change: Change): Pick<Entry, 'action' | 'name' | 'from'> {
  const name = shortened(change.name)
  const next = { action: change.action, name, ...(change.from === undefined ? {} : { from: shortened(change.from) }) }
  const keepsAction = before.action !== 'deleted' && ACTIONS.indexOf(before.action) >= ACTIONS.indexOf(change.action)
  if (!keepsAction) return next
  if (before.action === 'renamed' && before.from === name) return { action: 'edited', name }
  return { action: before.action, name, ...(before.from === undefined ? {} : { from: before.from }) }
}

function readSeen(raw: unknown): Seen | null {
  if (!isObject(raw) || !isTime(raw.t)) return null
  const devices = Object.fromEntries(Object.entries(isObject(raw.d) ? raw.d : {}).filter((pair): pair is [string, number] => isTime(pair[1])))
  return { at: raw.t, devices, members: Array.isArray(raw.m) ? raw.m.filter((name): name is string => typeof name === 'string') : null }
}

function latestSeen(one: Seen, other: Seen): Seen {
  const devices = { ...one.devices }
  for (const [device, at] of Object.entries(other.devices)) devices[device] = Math.max(at, devices[device] ?? 0)
  return { ...(other.at > one.at ? other : one), devices }
}

export class SpaceActivity {
  private readonly known = new Map<string, Known>()
  private readonly seen = new Map<string, Seen | null>()
  private readonly changed = new Set<string>()

  constructor(private readonly deps: ActivityDeps) {}

  watch(id: string, doc: Y.Doc): void {
    if (isSharedDoc(id)) {
      const forget = (): void => {
        this.known.delete(id)
        this.changed.add(id)
      }
      doc.getMap(ACTIVITY).observe(forget)
      doc.getMap(ALIASES).observe(forget)
    } else if (id === 'user') {
      doc.getMap(SEEN).observe((event) => {
        for (const key of event.keysChanged) {
          const space = String(key).split('/')[0]
          this.seen.delete(space)
          this.changed.add(space)
        }
      })
    }
  }

  reset(): void {
    this.known.clear()
    this.seen.clear()
  }

  takeChanged(): string[] {
    if (!this.changed.size) return []
    const docs = [...this.changed]
    this.changed.clear()
    return docs
  }

  decks(mayWrite: (doc: string) => boolean): DeckLog {
    return new DeckLog({ mayWrite, doc: (id) => this.deps.doc(id), user: this.deps.user(), record: (id, changes) => this.record(id, changes) })
  }

  items(id: string): ItemLog {
    return new ItemLog((changes) => this.record(id, changes))
  }

  record(id: string, changes: readonly Change[]): void {
    const by = this.deps.user()
    const doc = this.deps.doc(id)
    if (!by || !doc || !changes.length || plain(by) !== by) return
    const map = doc.getMap<unknown>(ACTIVITY)
    const now = this.deps.clock()
    const device = deviceKey(this.deps.device)
    const all = new Map(readEntries(doc).map((entry) => [entry.key, entry]))
    const mine = new Map<string, Entry>()
    for (const entry of [...all.values()].sort(newestFirst).reverse()) if (entry.by === by && entry.start <= now && entry.at <= now + MAX_AHEAD_MS && now - entry.start < TOGETHER_MS) mine.set(slotOf(entry), entry)
    const written = new Map<string, Entry>()
    let fresh = 0
    for (const change of changes) {
      const cards = change.kind === 'card' ? this.uncounted(change, mine) : null
      const before = mine.get(slotOf(change))
      if (cards && !cards.length && !before) continue
      const count = cards ? Math.min((before?.count ?? 0) + cards.length, MOST_CARDS) : 1
      const next: Entry = before
        ? { ...before, from: undefined, ...merged(before, change), at: Math.max(now, before.at), device, count }
        : { key: `+${fresh++}`, at: now, start: now, by, device, action: change.action, kind: change.kind, uid: change.uid, name: shortened(change.name), ...(change.from === undefined ? {} : { from: shortened(change.from) }), count }
      if (before && this.isSame(before, next)) continue
      mine.set(slotOf(next), next)
      all.set(next.key, next)
      written.set(next.key, next)
    }
    if (written.size) this.write(map, device, all, written)
  }

  private uncounted(change: Change, mine: ReadonlyMap<string, Entry>): number[] {
    const cards = change.cards ?? []
    if (change.action !== 'edited') return cards
    const added = mine.get(slotOf({ ...change, action: 'added' }))
    const edited = mine.get(slotOf(change))
    return cards.filter((last) => !(added && last >= added.start) && !(edited && last >= edited.start))
  }

  private isSame(before: Entry, next: Entry): boolean {
    const same = (['action', 'name', 'from', 'count', 'kind'] as const).every((field) => before[field] === next[field])
    return same && next.at - before.at < TOUCH_MS
  }

  private write(map: Y.Map<unknown>, device: string, all: ReadonlyMap<string, Entry>, written: ReadonlyMap<string, Entry>): void {
    const latest = this.deps.clock() + MAX_AHEAD_MS
    const kept = [...all.values()].filter((entry) => entry.at <= latest).sort(newestFirst).slice(0, MOST_ENTRIES)
    const keys = new Set(kept.map((entry) => entry.key))
    const live = [...map.keys()]
    const dropped = new Set(live.length + written.size > MOST_ENTRIES ? live.filter((key) => !keys.has(key)) : [])
    const taken = new Set(live.filter((key) => !dropped.has(key)))
    let slot = 0
    const freeKey = (): string => {
      while (taken.has(`${device}/${slot}`)) slot++
      const key = `${device}/${slot}`
      taken.add(key)
      return key
    }
    for (const entry of kept) {
      if (!written.has(entry.key)) continue
      const key = entry.key.startsWith('+') ? freeKey() : entry.key
      dropped.delete(key)
      map.set(key, stored({ ...entry, key }))
    }
    for (const key of dropped) map.delete(key)
  }

  settle(docs: readonly string[]): void {
    for (const doc of docs) if (!this.seenOf(doc)) this.setSeen(doc, null)
  }

  forget(doc: string): void {
    const map = this.deps.doc('user')?.getMap(SEEN)
    for (const key of map ? [...map.keys()] : []) if (key.startsWith(`${doc}/`)) map!.delete(key)
    this.known.delete(doc)
    this.seen.delete(doc)
  }

  markSeen(space: ActivitySpace): boolean {
    if (this.seenOf(space.doc) && !this.unseen(space)) return false
    this.deps.open()
    this.setSeen(space.doc, [...space.members])
    return true
  }

  private setSeen(doc: string, members: string[] | null): void {
    const before = this.seenOf(doc)
    const devices: Record<string, number> = {}
    for (const { by, device, at } of this.entries(doc)) if (by !== this.deps.user()) devices[device] = Math.max(at, devices[device] ?? 0, before?.devices[device] ?? 0)
    const value = { t: Math.max(this.deps.clock(), before?.at ?? 0), d: devices, ...(members ? { m: members } : {}) }
    this.deps.transact(() => this.deps.doc('user')?.getMap(SEEN).set(`${doc}/${deviceKey(this.deps.device)}`, value))
  }

  private seenOf(doc: string): Seen | null {
    const kept = this.seen.get(doc)
    if (kept !== undefined) return kept
    this.deps.open()
    const all = [...(this.deps.doc('user')?.getMap<unknown>(SEEN).entries() ?? [])].flatMap(([key, raw]) => (key.startsWith(`${doc}/`) ? (readSeen(raw) ?? []) : []))
    const seen = all.length ? all.reduce(latestSeen) : null
    this.seen.set(doc, seen)
    return seen
  }

  private knownOf(id: string): Known {
    const kept = this.known.get(id)
    if (kept) return kept
    this.deps.open()
    const doc = this.deps.doc(id)
    const known: Known = { entries: [], aliases: new Map() }
    if (doc) {
      known.entries = readEntries(doc).sort(newestFirst)
      const tree = new Tree(doc)
      for (const { uid } of known.entries) if (tree.alias(uid) !== uid) known.aliases.set(uid, tree.alias(uid))
    }
    this.known.set(id, known)
    return known
  }

  private entries(doc: string): Entry[] {
    const latest = this.deps.clock() + MAX_AHEAD_MS
    return this.knownOf(doc).entries.filter((entry) => entry.at <= latest).slice(0, MOST_ENTRIES)
  }

  private isNew(entry: Entry, seen: Seen | null): boolean {
    return seen !== null && entry.by !== this.deps.user() && entry.at > (seen.devices[entry.device] ?? 0)
  }

  private isNewMember(event: MemberEvent, { events }: ActivitySpace, seen: Seen | null): boolean {
    if (!seen || event.name === this.deps.user() || events.some((other) => other.name === event.name && other.at > event.at)) return false
    return seen.members ? seen.members.includes(event.name) !== event.joined : event.at > seen.at
  }

  unseen(space: ActivitySpace): number {
    const seen = this.seenOf(space.doc)
    if (!seen) return 0
    return this.entries(space.doc).filter((entry) => this.isNew(entry, seen)).length + space.events.filter((event) => this.isNewMember(event, space, seen)).length
  }

  list(space: ActivitySpace, query: ActivityQuery): ActivityPage {
    const seen = this.seenOf(space.doc)
    const { aliases } = this.knownOf(space.doc)
    const paths = this.deps.rows.scoped(space.doc).filePaths()
    const now = this.deps.clock()
    const decks = new Map<string, ReturnType<SpaceActivity['deckAt']>>()
    const deckAt = (uid: string): ReturnType<SpaceActivity['deckAt']> => {
      if (!decks.has(uid)) decks.set(uid, this.deckAt(space.doc, uid))
      return decks.get(uid) ?? null
    }
    const ofItems = this.entries(space.doc).map((entry): ActivityEntry => {
      const isDeck = entry.kind === 'deck' || entry.kind === 'card'
      const deck = isDeck ? deckAt(entry.uid) : null
      const inside = isDeck ? undefined : entry.uid === '' ? '' : paths.get(aliases.get(entry.uid) ?? entry.uid)
      const path = inside === undefined ? null : inside === '' ? space.path : joined(space.path, inside)
      const from = entry.from === '' ? nameOf(space.path) : entry.from
      return {
        id: `${entry.start.toString(36)}-${entry.key}`,
        at: Math.min(entry.at, now),
        by: entry.by,
        me: entry.by === this.deps.user(),
        action: entry.action,
        kind: entry.kind,
        name: deck?.name ?? (path === null ? entry.name : nameOf(path)),
        from: from ?? null,
        path,
        deckId: deck?.id ?? null,
        count: entry.count,
        isNew: this.isNew(entry, seen)
      }
    })
    const ofMembers = space.events.map((event): ActivityEntry => ({
      id: `${event.at.toString(36)}-${event.joined ? 'joined' : 'left'}/${event.name}`,
      at: Math.min(event.at, now),
      by: event.name,
      me: false,
      action: event.joined ? 'joined' : 'left',
      kind: 'member',
      name: event.name,
      from: null,
      path: null,
      deckId: null,
      count: 1,
      isNew: this.isNewMember(event, space, seen)
    }))
    const wantedDecks = query.deckId === undefined ? null : this.withSubdecks(query.deckId)
    const wanted = [...ofItems, ...ofMembers]
      .filter((entry) => query.by === undefined || entry.by === query.by)
      .filter((entry) => query.path === undefined || query.path === space.path || (entry.path !== null && isWithin(entry.path, query.path)))
      .filter((entry) => wantedDecks === null || (entry.deckId !== null && wantedDecks.has(entry.deckId)))
      .sort((a, b) => b.at - a.at || (a.id < b.id ? 1 : -1))
    return pageOf(wanted, query)
  }

  private withSubdecks(id: number): Set<number> {
    const found = new Set([id])
    for (const deck of found) for (const child of this.deps.rows.childDecks(deck)) found.add(child.id)
    return found
  }

  private deckAt(doc: string, uid: string): { id: number; name: string } | null {
    const deck = this.deps.rows.ownerOfDeck(uid) === doc ? this.deps.rows.deck(uid) : undefined
    return deck ? { id: deck.id, name: deck.name } : null
  }

  itemAt({ doc, path }: Pick<ActivitySpace, 'doc' | 'path'>, uid: string): { path: string | null; deckId: number | null } | null {
    const inside = this.deps.rows.scoped(doc).filePaths().get(uid)
    if (inside !== undefined) return { path: joined(path, inside), deckId: null }
    const deck = this.deckAt(doc, uid)
    return deck && { path: null, deckId: deck.id }
  }

  uidAt({ doc, path }: Pick<ActivitySpace, 'doc' | 'path'>, item: { path: string } | { deckId: number }, folderOf: (rootDeck: number) => string | null): string | null {
    const isShared = (at: string): boolean => {
      const inside = insideOf(path, at)
      return inside !== null && !isPrivateIn(inside)
    }
    const { rows } = this.deps
    if ('path' in item) {
      if (!isShared(item.path) || item.path === path) return null
      const inside = item.path.slice(path.length + 1)
      return [...rows.scoped(doc).filePaths()].find(([, at]) => at === inside)?.[0] ?? null
    }
    const deck = rows.deckById(item.deckId)
    let root = deck
    for (let depth = 0; root && root.parent_id !== null && depth < 1000; depth++) root = rows.deckById(root.parent_id)
    const folder = root ? folderOf(root.id) : null
    if (!deck || (folder !== null && !isShared(folder))) return null
    return rows.ownerOfDeck(deck.uid) === doc ? deck.uid : null
  }
}

function pageOf(entries: readonly ActivityEntry[], { before, limit = PAGE_SIZE }: ActivityQuery): ActivityPage {
  const size = Math.min(Math.max(Math.floor(limit) || PAGE_SIZE, 1), MOST_ENTRIES)
  let from = 0
  if (before !== undefined) {
    const at = entries.findIndex((entry) => entry.id === before)
    const time = parseInt(before.split('-')[0], 36)
    const older = entries.findIndex((entry) => entry.at < time)
    from = at >= 0 ? at + 1 : older < 0 ? entries.length : older
  }
  return { entries: entries.slice(from, from + size), hasMore: from + size < entries.length }
}
