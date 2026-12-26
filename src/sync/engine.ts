import * as Y from 'yjs'
import type { Store } from '../main/db'
import { storedConfig, storedLayout } from '../main/study'
import { fromBase64, toBase64 } from '../shared/base64'
import { imageRefs, renameMediaRefs } from '../shared/cardHtml'
import { parseCardState } from '../shared/scheduler'
import { isDeckUid, isSendableDoc } from '../shared/syncId'
import { relinkPdfCardRefs } from '../shared/pdfs'
import { readSharedSpaces, SHARED_SPACES_SETTING, type SharedSpaceMount } from '../shared/sharedSpaces'
import { announcedIn, Library, MANY, SHARED, type LibraryHost, type LiveTexts } from './library'
import { SyncRows, USER_SCOPE, type CardRow, type DeckRow, type DirtyKind, type MountRow, type ReviewRow } from './rows'
import { ServerTransport, SnapshotConflict, WriteLimited } from './server'
import type { FolderObstacle, IsSharedAlone, KeptSpace, SharedSpaceEngine } from './sharedSpaceEngine'
import { isSharedDoc } from './spaceLinks'
import { insideOf, isPrivateIn } from './libraryHosts'
import { isName, VALUES } from './libraryTree'
import { PLACE } from './libraryValues'
import type { DeckLog } from './activityLog'
import type { SpaceActivity } from './spaceActivity'
import { sha256, type Pulled, type SyncMedia, type SyncTransport } from './transport'
import { eachOf } from './parallel'

// The sync engine. The database stays what the app reads and writes; next to it are Yjs documents that hold the
// same decks, cards, progress and reviews in a form that merges:
//
// - one document per top-level deck (`d-<the deck's uid>`): the deck, its subdecks and their cards, and the images
//   they use. It is what is shared with other people later.
// - one `user` document: the learning progress and the reviews, which stay each user's own.
//
// `flush` writes what changed here into the documents (the database's triggers noted it, see Store.migrateSync);
// `sync` exchanges updates with a target and writes what other devices changed into the database.
//
// There can be several targets at once (cloud storage and a sync server), each with a name. All of them get
// everything: what comes from one is passed on to the others, and a target that is new, or new to a document, gets
// what it lacks of the document as it is here.
//
// How changes merge:
// - a deck's or card's fields are entries of a Y.Map: of two changes to the same field one wins, changes to
//   different fields are both kept. They are plain values, not Y.Text: merging HTML by character can break it.
// - reviews are only added, or removed when an answer is undone.
// - progress: every device writes its own entry per card, with the time; the newest entry is the card's progress.
//   (Yjs itself would pick by client id, not by time.)

export const USER_DOC = 'user'
export const DOC_FORMAT = 1

const needsNewerApp = (doc: Y.Doc): boolean => {
  const compatible = doc.getMap('meta').get('compatible')
  return typeof compatible === 'number' && compatible > DOC_FORMAT
}

class NewerFormat extends Error {
  constructor(readonly doc: string) {
    super('Your synced data was written by a newer BrainSpace. Update BrainSpace on this device to keep syncing.')
  }
}

const isHash = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)
const imagesOf = (doc: Y.Doc): [string, string][] => [...doc.getMap<unknown>('media').entries()].filter((entry): entry is [string, string] => isHash(entry[1]))
export const deckDocId = (rootUid: string): string => `d-${rootUid}`
const isDeckDoc = (docId: string): boolean => docId.startsWith('d-') || isSharedDoc(docId)

/** The name an image gets here when another image already has its name, as MediaStore.save names it. */
export const clashFreeName = (name: string, hash: string): string => {
  const dot = name.lastIndexOf('.')
  const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, '']
  return `${stem}-${hash.slice(0, 8)}${ext}`
}

const missingName = (name: string): string => {
  const dot = name.lastIndexOf('.')
  return dot > 0 ? `${name.slice(0, dot)}-missing${name.slice(dot)}` : `${name}-missing`
}

const LOCAL = 'local'
const REMOTE = 'remote'
/** The name of the target when there is only one. */
export const DEFAULT_TARGET = 'main'

// --- updates with their author ---

// An update that was made here carries who made it, inside the encrypted blob: a magic, then JSON with the user's
// name on the sync server (folder sync has none), the device, the time, and the Yjs update itself. An update
// without the magic is an older one without an author, and is read as it is.
const UPDATE_MAGIC = new TextEncoder().encode('BSU1')

/** Who made an update. */
export interface UpdateAuthor {
  /** The user's name on the sync server, null when syncing with a folder only. */
  user: string | null
  device: string
  /** Epoch ms. */
  at: number
}

/** One recorded version of a card: what it was, and who changed it then. */
export interface CardVersion {
  /** Who made the change, e.g. `ada@laptop`. */
  by: string
  /** Epoch ms. */
  at: number
  front: string
  back: string
  tags: string
  variants: string | null
}

const startsWith = (data: Uint8Array, magic: Uint8Array): boolean => magic.every((b, i) => data[i] === b)

/** Wraps a Yjs update with its author. */
export const wrapUpdate = (author: UpdateAuthor, update: Uint8Array): Uint8Array => {
  const body = new TextEncoder().encode(JSON.stringify({ u: author.user, d: author.device, t: author.at, x: toBase64(update) }))
  const out = new Uint8Array(UPDATE_MAGIC.length + body.length)
  out.set(UPDATE_MAGIC)
  out.set(body, UPDATE_MAGIC.length)
  return out
}

/** Splits an update into its author (null for one from before authors were noted) and the Yjs update itself. */
export const unwrapUpdate = (data: Uint8Array): { author: UpdateAuthor | null; update: Uint8Array } => {
  if (!startsWith(data, UPDATE_MAGIC)) return { author: null, update: data }
  try {
    const parsed = JSON.parse(new TextDecoder().decode(data.subarray(UPDATE_MAGIC.length))) as { u?: string; d?: string; t?: number; x?: string }
    if (typeof parsed.x !== 'string') return { author: null, update: data }
    return { author: { user: parsed.u ?? null, device: String(parsed.d ?? ''), at: Number(parsed.t ?? 0) }, update: fromBase64(parsed.x) }
  } catch {
    return { author: null, update: data }
  }
}

/**
 * Batches log entries for one push: consecutive ones by the same author merge into a single update. Each batch
 * names the last log entry in it, so a target can be marked as having it as soon as it took the batch.
 */
export const mergeEnvelopes = (entries: readonly { id: number; data: Uint8Array }[]): { data: Uint8Array; lastId: number }[] => {
  const out: { data: Uint8Array; lastId: number }[] = []
  let key: string | null = null
  let author: UpdateAuthor | null = null
  let parts: Uint8Array[] = []
  let lastId = 0
  const flush = (): void => {
    if (!parts.length) return
    const merged = parts.length === 1 ? parts[0] : Y.mergeUpdates(parts)
    out.push({ data: author ? wrapUpdate(author, merged) : merged, lastId })
    parts = []
  }
  for (const entry of entries) {
    const parsed = unwrapUpdate(entry.data)
    const next = parsed.author ? `${parsed.author.user}\n${parsed.author.device}` : ''
    if (next !== key) {
      flush()
      key = next
      author = parsed.author
    }
    parts.push(parsed.update)
    lastId = entry.id
  }
  flush()
  return out
}

/** How many versions of a card are kept. */
const HISTORY_LIMIT = 50

/**
 * A card's recorded versions: a list of its own at the top of the document, so that versions two devices add while
 * offline are both kept (one value per card would keep only one device's list).
 */
const historyOf = (doc: Y.Doc, cardUid: string): Y.Array<string> => doc.getArray<string>(`history/${cardUid}`)

/** A recorded version, or null when it is not one. */
function readVersion(raw: unknown): CardVersion | null {
  if (typeof raw !== 'string') return null
  try {
    const v = JSON.parse(raw) as Record<string, unknown> | null
    if (typeof v !== 'object' || v === null) return null
    if (typeof v.by !== 'string' || !isFiniteNumber(v.at) || typeof v.front !== 'string' || typeof v.back !== 'string' || typeof v.tags !== 'string') return null
    if (v.variants !== null && typeof v.variants !== 'string') return null
    return { by: v.by, at: v.at, front: v.front, back: v.back, tags: v.tags, variants: v.variants }
  } catch {
    return null
  }
}
/** A document's log is folded into its state when it has this many entries. */
const LOG_LIMIT = 200
/** How often an entry from another device that cannot be written here is tried before it is set aside. */
const TRIES = 3
/** How far ahead of this device's clock another device's progress time may be. */
const MAX_AHEAD_MS = 5 * 60_000

type Entry = Y.Map<unknown>
type Fields = Record<string, string | number | null>

/** A card's progress as one device left it. */
interface Progress {
  state: string
  due: number
  reps: number
  lastReview: number | null
  suspended: boolean
  /** Null from versions that did not send it: the card keeps its bookmark here. */
  bookmarked: boolean | null
  /** The uid of the review a reset came after. */
  resetAfter: string | null
  /** When the card was reset, epoch ms; null also from versions that did not send it. */
  resetAt: number | null
  /** When this device wrote it, epoch ms. */
  at: number
}

/** A review as the user document holds it; short keys, there are many. */
interface Review {
  c: string
  r: number
  t: number
  b: string
  a: string
  d: number
  pd: number | null
  pl: number | null
  ms: number
  im: number
  lt: number
  ls: number
}

interface LeftOut {
  decks: { uid: string; parent: string | null; fields: Omit<DeckRow, 'id' | 'uid' | 'parent_id'> }[]
  cards: { uid: string; deck: string; isElsewhere: boolean; fields: Omit<Parameters<SyncRows['insertCard']>[0], 'uid' | 'deck_id'> }[]
}

interface Loaded {
  id: string
  doc: Y.Doc
  logged: number
  lastLog: number
}

interface Changed {
  decks: Set<string>
  cards: Set<string>
  reviews: Set<string>
  progress: Set<string>
}

const noChanges = (): Changed => ({ decks: new Set(), cards: new Set(), reviews: new Set(), progress: new Set() })

const KIND_NAMES: Record<keyof Changed, string> = { decks: 'deck', cards: 'card', reviews: 'review', progress: 'progress of card' }

export interface SyncResult {
  /** Whether the database changed, so the window should reload. */
  changed: boolean
  cards: boolean
  pulled: number
  pushed: number
}

export type KeepDeck = (deckId: number) => () => Promise<void>

export interface EngineOptions {
  store: Store
  /** This installation's id; it names the device's progress entries. */
  device: string
  /** The user's name on the sync server, to name them as the author of changes; folder sync has none. */
  user?: string
  media?: SyncMedia
  /** The image names of a deck's dashboard layout (deckFile.ts knows the layout). */
  layoutImages?: (layout: unknown) => string[]
  /** The layout with its images under their new names. */
  renameLayoutImages?: (layout: unknown, renamed: ReadonlyMap<string, string>) => unknown
  clock?: () => number
  library?: LibraryHost
  isSharedAlone?: IsSharedAlone
  keepDeck?: KeepDeck
  live?: () => LiveTexts | null
}

const deckFields = (row: DeckRow, parentUid: string | null): Fields => ({
  name: row.name,
  parent: parentUid,
  description: row.description,
  icon: row.icon,
  cover: row.cover,
  dashboard: row.dashboard,
  config: row.config,
  createdAt: row.created_at
})

const DECK_TEXTS = ['name', 'parent', 'description', 'icon', 'cover', 'dashboard'] as const

function goneDeckFields(value: unknown): Fields {
  if (typeof value !== 'object' || value === null) return {}
  const known = value as Record<string, unknown>
  const fields: Fields = {}
  for (const key of DECK_TEXTS) if (typeof known[key] === 'string' || known[key] === null) fields[key] = known[key]
  if (isFiniteNumber(known.createdAt)) fields.createdAt = known.createdAt
  return fields
}

const LEECH = /(^|\s)leech(?=\s|$)/gi
const isLeech = (tags: string): boolean => tags.search(LEECH) >= 0
const withoutLeech = (tags: string): string => (isLeech(tags) ? tags.replace(LEECH, '').trim() : tags)

const reviewValue = (r: ReviewRow): Review => ({
  c: r.card_uid,
  r: r.rating,
  t: r.reviewed_at,
  b: r.state_before,
  a: r.state_after,
  d: r.due,
  pd: r.prev_due,
  pl: r.prev_last_review,
  ms: r.taken_ms,
  im: r.imported,
  lt: r.leech_tagged,
  ls: r.leech_suspended
})

const reviewRow = (uid: string, v: Review): ReviewRow => ({
  uid,
  card_uid: v.c,
  rating: v.r,
  reviewed_at: v.t,
  state_before: v.b,
  state_after: v.a,
  due: v.d,
  prev_due: v.pd,
  prev_last_review: v.pl,
  taken_ms: v.ms,
  imported: v.im,
  leech_tagged: v.lt,
  leech_suspended: v.ls
})

const isObjectJson = (value: unknown): value is string => {
  if (typeof value !== 'string') return false
  try {
    const parsed: unknown = JSON.parse(value)
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
  } catch {
    return false
  }
}

/** A review from another device, or null when it is not one. */
function readReview(value: unknown): Review | null {
  if (typeof value !== 'object' || value === null) return null
  const v = value as Record<string, unknown>
  if (typeof v.c !== 'string' || ![1, 2, 3, 4].includes(v.r as number) || !isObjectJson(v.b) || !isObjectJson(v.a)) return null
  if (!isFiniteNumber(v.t) || !isFiniteNumber(v.d)) return null
  return {
    c: v.c,
    r: v.r as number,
    t: v.t,
    b: v.b,
    a: v.a,
    d: v.d,
    pd: numOrNull(v.pd),
    pl: numOrNull(v.pl),
    ms: num(v.ms, 0),
    im: flag(v.im),
    lt: flag(v.lt),
    ls: flag(v.ls)
  }
}

/**
 * A progress entry from another device, or null when it is not one. A time after `latest` counts as the oldest: a
 * cap would let a far-future entry beat every later answer again as the clock moves on.
 */
function readProgress(value: unknown, latest: number): Progress | null {
  if (typeof value !== 'object' || value === null) return null
  const v = value as Record<string, unknown>
  if (typeof v.state !== 'string' || !parseCardState(v.state) || !isFiniteNumber(v.due) || !isFiniteNumber(v.reps)) return null
  if (typeof v.suspended !== 'boolean' || (v.lastReview !== null && !isFiniteNumber(v.lastReview))) return null
  if (v.resetAfter !== null && typeof v.resetAfter !== 'string') return null
  return {
    state: v.state,
    due: v.due,
    reps: v.reps,
    lastReview: v.lastReview,
    suspended: v.suspended,
    bookmarked: typeof v.bookmarked === 'boolean' ? v.bookmarked : null,
    resetAfter: v.resetAfter,
    resetAt: isFiniteNumber(v.resetAt) && v.resetAt <= latest ? v.resetAt : null,
    at: isFiniteNumber(v.at) && v.at <= latest ? v.at : 0
  }
}

const progressOf = (card: CardRow): Omit<Progress, 'at'> => ({
  state: card.state,
  due: card.due,
  reps: card.reps,
  lastReview: card.last_review,
  suspended: card.suspended === 1,
  bookmarked: card.bookmarked === 1,
  resetAfter: card.reset_uid,
  resetAt: card.reset_at
})

const sameProgress = (a: Omit<Progress, 'at'>, b: Omit<Progress, 'at'>): boolean =>
  a.state === b.state &&
  a.due === b.due &&
  a.reps === b.reps &&
  a.lastReview === b.lastReview &&
  a.suspended === b.suspended &&
  (a.bookmarked === b.bookmarked || a.bookmarked === null || b.bookmarked === null) &&
  a.resetAfter === b.resetAfter &&
  // a device that does not send the time of the reset does not change it
  (a.resetAt === b.resetAt || a.resetAt === null || b.resetAt === null)

const folderName = (name: string): string => {
  const clean = name.normalize('NFC').replace(/[/\\:*?"<>|\p{Cc}]/gu, ' ').replace(/\s+/g, ' ').replace(/^[. ]+|[. ]+$/g, '').slice(0, 100).trim()
  return isName(clean) ? clean : 'Shared space'
}
const str = (value: unknown, fallback = ''): string => (typeof value === 'string' ? value : fallback)
const strOrNull = (value: unknown): string | null => (typeof value === 'string' ? value : null)
const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const num = (value: unknown, fallback: number): number => (isFiniteNumber(value) ? value : fallback)
const numOrNull = (value: unknown): number | null => (isFiniteNumber(value) ? value : null)
const flag = (value: unknown): number => (value === 1 ? 1 : 0)

/** The decks as a tree, to find the top-level deck (and with it the document) of each. */
class Tree {
  private readonly byId = new Map<number, DeckRow>()
  private readonly byUid = new Map<string, DeckRow>()

  constructor(readonly decks: DeckRow[]) {
    for (const d of decks) {
      this.byId.set(d.id, d)
      this.byUid.set(d.uid, d)
    }
  }

  uid(uid: string): DeckRow | undefined {
    return this.byUid.get(uid)
  }

  id(id: number | null): DeckRow | undefined {
    return id === null ? undefined : this.byId.get(id)
  }

  root(deck: DeckRow): DeckRow {
    const seen = new Set<number>()
    let at = deck
    while (at.parent_id !== null && !seen.has(at.id)) {
      seen.add(at.id)
      const parent = this.byId.get(at.parent_id)
      if (!parent) break
      at = parent
    }
    return at
  }

  roots(): DeckRow[] {
    return this.decks.filter((d) => d.parent_id === null)
  }

  /** The deck's subdecks, at every level. */
  below(deck: DeckRow): DeckRow[] {
    const out: DeckRow[] = []
    const visit = (id: number): void => {
      for (const d of this.decks) {
        if (d.parent_id !== id || out.includes(d)) continue
        out.push(d)
        visit(d.id)
      }
    }
    visit(deck.id)
    return out
  }
}

const GONE = 'gone'
const OPTIONS = 'options'
const OWNERS = 'owners'
const RELEASED = 'released'
const AGREED = true
const EDITS = 'edits'
const DECK_GONE = 'deck/'
const stemOf = (uid: string): string => uid.replace(/-c\d+$/, '')
const NOT_STARTED = 'Sync this device once before you share a space.'

export class SyncEngine {
  readonly sharedSpaces: SharedSpaceEngine = {
    mounts: () => this.mounts(),
    obstacle: (path) => this.obstacle(path),
    share: (path) => this.share(path),
    mount: (doc, name) => this.mount(doc, name),
    unmount: (doc) => this.unmount(doc),
    isSent: (doc, target) => this.rows.isSent(doc, target)
  }
  private readonly isSharedAlone: IsSharedAlone
  private readonly undecided = new Set<string>()
  private doubled = new Set<string>()
  private owners = new Map<string, string>()
  private readonly provisional = new Set<string>()
  private releasedStale = false
  private readonly takenByOthers = new Map<string, string>()
  private keptDecks: { name: string; trash: () => Promise<void> }[] = []
  private readonly unclear = new Set<string>()
  private readonly leftOut = new Map<string, number>()
  private activity: SpaceActivity | null = null
  private hasShared = false
  private isQuiet = false
  private readonly repaired = new Set<string>()
  private readonly rows: SyncRows
  private readonly docs = new Map<string, Loaded>()
  private readonly device: string
  private userName: string | null
  private readonly clock: () => number
  private readonly media: SyncMedia | undefined
  private readonly library: Library | null
  private readonly layoutImages: (layout: unknown) => string[]
  private readonly renameLayoutImages: (layout: unknown, renamed: ReadonlyMap<string, string>) => unknown
  private changed: Changed = noChanges()
  /** Entries from other devices that could not be written here, to try again with the next sync. */
  private retry: Changed = noChanges()
  private readonly tries = new Map<string, number>()
  /** What was left out because it could not be used, described for the user. */
  private readonly setAside = new Set<string>()
  /** Documents with an update from a target that was received but not applied: their cursor stays before it, and no snapshot replaces them. */
  private readonly unreadDocs = new Set<string>()
  /** Deck documents whose images have to be looked at again. */
  private readonly mediaStale = new Set<string>()
  private readonly newer = new Set<string>()
  /** Images known to be on a target, as `target/doc/hash`. */
  private readonly uploaded = new Set<string>()
  private readonly hashes = new Map<string, string>()
  /** Whether the documents are in memory. They are large, so they are only loaded when there is something to do. */
  private live = false
  /** Images that cards refer to and that neither this device nor the target has yet. */
  private mediaWaiting = true
  /** The target whose updates are being applied. */
  private from: string | null = null
  /** The envelope of the update being applied from a target, while it is applied. */
  private incoming: Uint8Array | null = null
  /** Until when a target refused writes into a document (429 with Retry-After), by `target/doc`. */
  private readonly limitedUntil = new Map<string, number>()

  /** Whether the target refused writes into the document for now; the time passed, it is tried again. */
  private limited(target: string, doc: string): boolean {
    const until = this.limitedUntil.get(`${target}/${doc}`) ?? 0
    if (until <= this.clock()) {
      this.limitedUntil.delete(`${target}/${doc}`)
      return false
    }
    return true
  }

  constructor(private readonly options: EngineOptions) {
    this.rows = new SyncRows(options.store)
    this.device = options.device
    this.userName = options.user ?? null
    this.clock = options.clock ?? Date.now
    this.media = options.media
    this.library = options.library
      ? new Library({
          rows: this.rows,
          host: options.library,
          doc: (scope) => this.ensure(scope).doc,
          hasContent: (doc) => this.hasContent(doc),
          holder: (uid) => this.holder(uid),
          rootDecks: (doc) => this.rootDecks(doc).map((deck) => deck.id),
          transact: (fn) => this.transact(LOCAL, fn),
          clock: this.clock,
          device: this.device,
          images: {
            noteOwn: (scope, names) => names.forEach((name) => this.rows.noteImage(scope, name, true)),
            here: (scope, names) => this.hiddenImages(this.docs.get(scope), names),
            there: (scope) => this.namesThere(scope)
          },
          log: (doc) => (this.isQuiet ? null : (this.activity?.items(doc) ?? null)),
          live: options.live
        })
      : null
    this.isSharedAlone = options.isSharedAlone ?? (() => false)
    this.layoutImages = options.layoutImages ?? (() => [])
    this.renameLayoutImages = options.renameLayoutImages ?? ((layout) => layout)
  }

  // --- the documents ---

  /** Reads the documents from the database; also after an error, when the ones in memory may be ahead of it. */
  private load(): void {
    this.activity?.reset()
    for (const loaded of this.docs.values()) loaded.doc.destroy()
    this.docs.clear()
    for (const stored of this.rows.docs()) {
      const doc = new Y.Doc()
      Y.applyUpdate(doc, stored.state, REMOTE)
      for (const entry of stored.log) this.applyLogged(doc, entry.data)
      this.attach({ id: stored.docId, doc, logged: stored.log.length, lastLog: stored.log.at(-1)?.id ?? 0 })
    }
    for (const id of this.docs.keys()) this.mediaStale.add(id)
    this.readOwners()
    this.settleOwners()
    this.live = true
  }

  /** This device's author of a change made now. */
  private get author(): UpdateAuthor {
    return { user: this.userName, device: this.device, at: this.clock() }
  }

  /** Sets the user's name on the sync server, which names them as the author of changes from now on. */
  setUser(user: string | null): void {
    this.userName = user
  }

  /** Applies a logged update (an envelope with its author, or an older one without) and keeps the envelope in the log. */
  private applyLogged(doc: Y.Doc, data: Uint8Array): void {
    this.incoming = data
    try {
      Y.applyUpdate(doc, unwrapUpdate(data).update, REMOTE)
    } finally {
      this.incoming = null
    }
  }

  private open(): void {
    if (!this.live) this.load()
  }

  /** Lets the documents go from memory; they are read again when needed. */
  release(): void {
    if (!this.live) return
    for (const loaded of this.docs.values()) loaded.doc.destroy()
    this.docs.clear()
    this.live = false
  }

  private attach(loaded: Loaded): void {
    const { doc, id } = loaded
    this.docs.set(id, loaded)
    this.hasShared ||= isSharedDoc(id)
    this.activity?.watch(id, doc)
    doc.on('update', (update: Uint8Array, origin: unknown) => {
      // a change made here is logged with its author; one from a target is logged as the envelope it came in
      const logged = origin === REMOTE ? this.incoming ?? update : wrapUpdate(this.author, update)
      loaded.lastLog = this.rows.logUpdate(id, logged, origin === REMOTE ? this.from : null)
      loaded.logged++
    })
    if (!isSharedDoc(id)) doc.getMap(RELEASED).observe(() => {
      this.releasedStale = true
    })
    if (id === USER_DOC) {
      doc.getMap('reviews').observe((event, tx) => {
        if (tx.origin === REMOTE) for (const key of event.keys.keys()) this.changed.reviews.add(key)
      })
      doc.getMap('progress').observe((event, tx) => {
        if (tx.origin === REMOTE) for (const key of event.keys.keys()) this.changed.progress.add(key.slice(0, key.lastIndexOf('/')))
      })
      doc.getMap(OPTIONS).observe((event, tx) => {
        if (tx.origin === REMOTE) for (const key of event.keys.keys()) if (isSharedDoc(this.holder(key))) this.changed.decks.add(key)
      })
      doc.getMap('values').observe(() => this.mediaStale.add(id))
      doc.getMap('media').observe(() => this.mediaStale.add(id))
      this.library?.watch(doc, REMOTE)
      return
    }
    const watch = (name: 'decks' | 'cards'): void =>
      doc.getMap(name).observeDeep((events, tx) => {
        this.mediaStale.add(id)
        // an update from before versions were noted records them here; one that carries them skips (they match)
        if (name === 'cards' && tx.origin === REMOTE) this.noteRemote(id, events)
        if (tx.origin !== REMOTE) return
        for (const event of events) {
          if (event.path.length) this.changed[name].add(String(event.path[0]))
          else for (const key of event.keys.keys()) this.changed[name].add(key)
          if (!event.path.length && isSharedDoc(id) && this.isFromOthers()) this.noteTaken(id, name, event)
        }
      })
    watch('decks')
    watch('cards')
    if (isSharedDoc(id)) {
      doc.getMap('values').observe(() => this.mediaStale.add(id))
      this.library?.watch(doc, REMOTE)
    }
    doc.getMap('media').observe(() => this.mediaStale.add(id))
  }

  private ensure(id: string): Loaded {
    const existing = this.docs.get(id)
    if (existing) return existing
    const doc = new Y.Doc()
    this.rows.createDoc(id, Y.encodeStateAsUpdate(doc))
    const loaded: Loaded = { id, doc, logged: 0, lastLog: 0 }
    this.attach(loaded)
    return loaded
  }

  private deckDocs(): Loaded[] {
    return [...this.docs.values()].filter((d) => isDeckDoc(d.id)).sort((a, b) => (a.id < b.id ? -1 : 1))
  }

  private get user(): Y.Doc {
    return this.ensure(USER_DOC).doc
  }

  private entries(loaded: Loaded, kind: 'decks' | 'cards'): Y.Map<Entry> {
    return loaded.doc.getMap<Entry>(kind)
  }

  private each(loaded: Loaded, kind: 'decks' | 'cards', fn: (entry: Entry, uid: string) => void): void {
    this.entries(loaded, kind).forEach((entry, uid) => {
      if (entry instanceof Y.Map) fn(entry, uid)
    })
  }

  private find(kind: 'decks' | 'cards', uid: string): { loaded: Loaded; entry: Entry } | null {
    const held = this.deckDocs().flatMap((loaded) => {
      const entry = this.entries(loaded, kind).get(uid)
      return entry instanceof Y.Map ? [{ loaded, entry }] : []
    })
    if (held.length < 2) return held[0] ?? null
    const key = `${kind}/${uid}`
    const inDoc = (doc: unknown): { loaded: Loaded; entry: Entry } | undefined => held.find(({ loaded }) => loaded.id === doc)
    const own = held.filter(({ loaded }) => !isSharedDoc(loaded.id))
    const recorded = this.provisional.has(key) ? undefined : this.owners.get(key)
    const owner = inDoc(recorded)
    if (own.length) return own.find(({ loaded }) => !owner || this.isSharedAlone(loaded.id) === false) ?? owner ?? own[0]
    return owner ?? inDoc(this.docs.get(USER_DOC)?.doc.getMap(OWNERS).get(key)) ?? (recorded === undefined ? null : held[0])
  }

  private readOwners(): void {
    this.owners = this.rows.owners()
    this.provisional.clear()
  }

  private isAwaitingSpace(): boolean {
    return this.rows.mounts().some(({ doc }) => !this.hasContent(doc))
  }

  private setOwner(kind: 'decks' | 'cards', uid: string, doc: string | null, isGuess = false): void {
    const key = `${kind}/${uid}`
    const owner = isSharedDoc(doc) ? doc : null
    const isSame = (this.owners.get(key) ?? null) === owner
    if (isSame && (!this.provisional.has(key) || isGuess)) return
    if (owner === null) this.owners.delete(key)
    else this.owners.set(key, owner)
    const isProvisional = isGuess && owner !== null
    if (isProvisional) this.provisional.add(key)
    else this.provisional.delete(key)
    this.rows.setOwner(kind, uid, isProvisional ? null : owner)
  }

  private settleOwners(): { kind: 'decks' | 'cards'; uid: string; doc: string | null; before: string | undefined }[] {
    const settled: ReturnType<SyncEngine['settleOwners']> = []
    this.leftOut.clear()
    const docs = this.deckDocs()
    const shared = docs.filter((loaded) => isSharedDoc(loaded.id))
    if (!shared.length) return settled
    const isGuess = this.isAwaitingSpace()
    this.rows.transaction(() => {
      for (const kind of ['decks', 'cards'] as const) {
        const maps = docs.map((loaded) => this.entries(loaded, kind))
        for (const loaded of shared) {
          const here = this.entries(loaded, kind)
          this.each(loaded, kind, (_, uid) => {
            const before = this.owners.get(`${kind}/${uid}`)
            if (before === loaded.id && (isGuess || !this.provisional.has(`${kind}/${uid}`)) && !maps.some((map) => map !== here && map.has(uid))) return
            const doc = this.find(kind, uid)?.loaded.id ?? null
            if (doc !== loaded.id && !this.doubled.has(uid)) this.leftOut.set(loaded.id, (this.leftOut.get(loaded.id) ?? 0) + 1)
            this.setOwner(kind, uid, doc, isGuess)
            if (before !== (doc !== null && isSharedDoc(doc) ? doc : undefined)) settled.push({ kind, uid, doc, before })
          })
        }
      }
    })
    return settled
  }

  private followOwners(): void {
    if (!this.rows.mounts().length) return
    for (const { kind, uid, doc, before } of this.settleOwners()) {
      const isHere = kind === 'decks' ? this.rows.deck(uid) !== undefined : this.rows.card(uid) !== undefined
      if (isHere && before === undefined && doc !== null) continue
      this.changed[kind].add(uid)
      if (kind === 'decks' && before !== undefined && doc !== null) this.each(this.docs.get(doc)!, 'decks', (deck, below) => {
        if (deck.get('parent') === uid) this.changed.decks.add(below)
      })
    }
    this.agreeOnOwners()
  }

  private agreeOnOwners(): void {
    const shared = this.deckDocs().filter((loaded) => isSharedDoc(loaded.id))
    if (shared.some((loaded) => !this.hasContent(loaded.id))) return
    const agreed = this.user.getMap<string>(OWNERS)
    const holders = (kind: 'decks' | 'cards', uid: string): string[] => shared.filter((loaded) => this.entries(loaded, kind).has(uid)).map((loaded) => loaded.id)
    const holdersOf = (key: string): string[] => {
      const kind = key.startsWith('decks/') ? 'decks' : 'cards'
      return holders(kind, key.slice(kind.length + 1))
    }
    const twice = shared.length > 1 ? [...this.owners].filter(([key]) => holdersOf(key).length > 1) : []
    this.transact(LOCAL, () => {
      for (const key of [...agreed.keys()]) if (holdersOf(key).length < 2) agreed.delete(key)
      for (const [key, doc] of twice) if (!holdersOf(key).includes(agreed.get(key) ?? '')) agreed.set(key, doc)
    })
  }

  /** Runs `fn` as one change of every document, so each gets one update however much is written. */
  private transact(origin: string, fn: () => void): void {
    const docs = [...this.docs.values()]
    const open = (i: number): void => {
      if (i === docs.length) fn()
      else docs[i].doc.transact(() => open(i + 1), origin)
    }
    open(0)
  }

  /**
   * A remote update's changes to cards: versions are recorded, and a card this device also changed offline (not
   * sent yet) is marked as changed by the two of them, since the merge keeps one side of each field.
   */
  private noteRemote(docId: string, events: readonly Y.YEvent<Y.AbstractType<unknown>>[]): void {
    this.noteVersions(docId, events)
    const author = unwrapUpdate(this.incoming ?? new Uint8Array(0)).author
    const loaded = this.docs.get(docId)
    if (!author || !loaded) return
    // cards with changes made here that no target has yet: merged with another author's offline changes, that is a conflict
    const pending = this.rows.unsent(docId)
    if (!pending.size) return
    const me = this.author.user ? `${this.author.user}@${this.author.device}` : this.author.device
    const them = author.user ? `${author.user}@${author.device}` : author.device
    const conflicts = loaded.doc.getMap<string>('conflicts')
    for (const event of events) {
      const uids = event.path.length ? [String(event.path[0])] : [...event.keys.keys()].map(String)
      for (const uid of uids) if (pending.has(uid)) conflicts.set(uid, `${them} and ${me}`)
    }
  }

  /**
   * Records the versions of cards an update changed, with who changed them. An update from a target that carries
   * no versions (from before they were noted) is recorded here; one that carries them skips, they match. A card this
   * device also changed offline is left out: what merged is neither author's version, and the update carries the
   * incoming author's own.
   */
  private noteVersions(docId: string, events: readonly Y.YEvent<Y.AbstractType<unknown>>[]): void {
    const author = unwrapUpdate(this.incoming ?? new Uint8Array(0)).author
    if (!author) return
    const pending = this.rows.unsent(docId)
    for (const event of events) {
      const uids = event.path.length ? [String(event.path[0])] : [...event.keys.keys()].map(String)
      for (const uid of uids) if (!pending.has(uid)) this.noteVersion(docId, uid, author)
    }
  }

  /** Records one version of a card in the deck's document, when it differs from the last one recorded. */
  private noteVersion(docId: string, cardUid: string, author: UpdateAuthor): void {
    const loaded = this.docs.get(docId)
    if (!loaded) return
    const entry = loaded.doc.getMap<Entry>('cards').get(cardUid)
    if (!(entry instanceof Y.Map)) return
    const version: CardVersion = {
      by: author.user ? `${author.user}@${author.device}` : author.device,
      at: author.at,
      front: str(entry.get('front'), ''),
      back: str(entry.get('back'), ''),
      tags: str(entry.get('tags'), ''),
      variants: strOrNull(entry.get('variants'))
    }
    const history = historyOf(loaded.doc, cardUid)
    const last = readVersion(history.get(history.length - 1))
    if (last && last.front === version.front && last.back === version.back && last.tags === version.tags && last.variants === version.variants) return
    history.push([JSON.stringify(version)])
    if (history.length > HISTORY_LIMIT) history.delete(0, history.length - HISTORY_LIMIT)
  }

  /** The document that holds the card, by its uid; null when no document has it. */
  docOfCard(cardUid: string): string | null {
    this.open()
    return this.find('cards', cardUid)?.loaded.id ?? null
  }

  /** When offline changes of two authors to the card were merged, who they were; null otherwise. */
  conflictOf(cardUid: string): string | null {
    this.open()
    const found = this.find('cards', cardUid)
    return found ? strOrNull(found.loaded.doc.getMap('conflicts').get(cardUid)) : null
  }

  /** The versions of a card that were recorded, oldest first; empty for a card no document holds. */
  versionsOf(cardUid: string): CardVersion[] {
    this.open()
    const found = this.find('cards', cardUid)
    if (!found) return []
    return historyOf(found.loaded.doc, cardUid)
      .toArray()
      .map(readVersion)
      .filter((v): v is CardVersion => v !== null)
      .map((v) => ({ ...v, front: this.toLocal(v.front), back: this.toLocal(v.back) }))
      .sort((a, b) => a.at - b.at)
  }

  /** The card's progress entries by card, newest first; entries that are not progress are left out. */
  private progressIndex(): Map<string, { key: string; value: Progress }[]> {
    const index = new Map<string, { key: string; value: Progress }[]>()
    const latest = this.clock() + MAX_AHEAD_MS
    this.user.getMap('progress').forEach((raw, key) => {
      const value = readProgress(raw, latest)
      if (!value) return
      const card = key.slice(0, key.lastIndexOf('/'))
      index.set(card, [...(index.get(card) ?? []), { key, value }])
    })
    for (const list of index.values()) list.sort((a, b) => b.value.at - a.value.at || (a.key < b.key ? 1 : -1))
    return index
  }

  // --- from the database into the documents ---

  /**
   * Writes what changed here into the documents; whether there was anything. Does nothing before the first sync.
   * A card's progress gets its time here, and the newest wins on every device: so this has to run soon after the
   * change, also while the target cannot be reached, not only with the next sync.
   */
  flush(): boolean {
    if (!this.rows.tracking() || !this.rows.hasDirty()) return false
    this.open()
    if (this.hasShared && !this.activity) {
      void this.loadActivity()
      return false
    }
    this.guarded(() => this.rows.transaction(() => this.writeOwn()))
    return true
  }

  /**
   * Whether there is something to send: noted changes, or something one of the targets has not got (and may get:
   * `canWrite` tells for a document shared for reading only that it stays here).
   */
  hasWork(targets: readonly { target: string; canWrite?: (doc: string) => boolean }[] = [{ target: DEFAULT_TARGET }]): boolean {
    if (!this.rows.tracking()) return false
    return this.rows.hasDirty() || targets.some((t) => this.waiting(t.target, t.canWrite))
  }

  private waiting(target: string, canWrite?: (doc: string) => boolean): boolean {
    return this.rows.pendingDocs(target).some((doc) => (canWrite?.(doc) ?? true) && !this.limited(target, doc) && !this.newer.has(`${target}/${doc}`))
  }

  private guarded<R>(fn: () => R): R {
    try {
      return fn()
    } catch (e) {
      this.load()
      throw e
    }
  }

  private setFields(map: Y.Map<Entry>, uid: string, fields: Fields): boolean {
    const known = map.get(uid)
    const isNew = !(known instanceof Y.Map)
    const entry = isNew ? new Y.Map<unknown>() : known
    if (isNew) map.set(uid, entry)
    const changed = Object.entries(fields).filter(([key, value]) => entry.get(key) !== value)
    for (const [key, value] of changed) entry.set(key, value)
    return isNew || changed.length > 0
  }

  private fieldsFor(doc: string, row: DeckRow, parent: string | null): Fields {
    const options = this.user.getMap(OPTIONS)
    if (!isSharedDoc(doc)) {
      if (options.has(row.uid)) options.delete(row.uid)
      return deckFields(row, parent)
    }
    if ((options.get(row.uid) ?? '{}') !== row.config) options.set(row.uid, row.config)
    const { config: _, ...fields } = deckFields({ ...row, name: this.rows.nameThere(row.uid, row.name) }, parent)
    return fields
  }

  private async loadActivity(): Promise<SpaceActivity> {
    const { SpaceActivity: Activity } = await import('./spaceActivity')
    if (this.activity) return this.activity
    this.activity = new Activity({
      rows: this.rows,
      doc: (id) => this.docs.get(id)?.doc,
      open: () => this.open(),
      user: () => this.userName,
      device: this.device,
      clock: this.clock,
      transact: (fn) => this.guarded(() => this.rows.transaction(() => this.transact(LOCAL, fn)))
    })
    for (const { id, doc } of this.docs.values()) this.activity.watch(id, doc)
    return this.activity
  }

  async spaceActivity(): Promise<SpaceActivity | null> {
    return this.activity ?? (this.rows.tracking() && this.rows.mounts().length ? this.loadActivity() : null)
  }

  takeActivityChanges(): string[] {
    return this.activity?.takeChanged() ?? []
  }

  private writeOwn(): void {
    this.write(this.rows.takeDirty(), true)
    this.repaired.clear()
  }

  private deckLog(mounts: readonly MountRow[]): DeckLog | null {
    if (!this.activity || this.isQuiet || !mounts.length) return null
    const open = new Set(mounts.filter((mount) => mount.readOnly === false && !(this.library && mount.fresh)).map((mount) => mount.doc))
    return this.activity.decks((doc) => open.has(doc))
  }

  private write(dirty: { kind: DirtyKind; uid: string }[], isOwn = false): void {
    const mounts = this.rows.mounts()
    const sharing = mounts.length > 0
    if (!dirty.length && !sharing) return
    const tree = new Tree(this.rows.decks())
    this.ensure(USER_DOC)
    const homes = this.homes(tree.roots(), sharing)
    const homeOf = (deck: DeckRow): string => homes.get(tree.root(deck).uid)!
    for (const id of new Set(homes.values())) this.ensure(id)
    const strayed = sharing ? tree.roots().filter((root) => (this.holder(root.uid) ?? homeOf(root)) !== homeOf(root)).map((root) => root.uid) : []
    if (!dirty.length && !strayed.length) return
    const of = (kind: DirtyKind): string[] => dirty.filter((d) => d.kind === kind).map((d) => d.uid)

    const isGuess = this.isAwaitingSpace()
    // the cards changed here, to mark as unsent once their document's update is logged
    const unsent: [string, string][] = []
    this.transact(LOCAL, () => {
      const log = isOwn ? this.deckLog(mounts) : null
      const listed = this.user.getMap('docs')
      for (const id of [...listed.keys()]) if (!isSendableDoc(id)) listed.delete(id)
      for (const id of homes.values()) if (!isSharedDoc(id) && !listed.has(id)) listed.set(id, 1)
      const deckDocs = this.deckDocs()
      /** Takes the deck or card out of every document but `keep`; whether it was in another one. */
      const only = (kind: 'decks' | 'cards', uid: string, keep: string | null): boolean => {
        let moved = false
        const owner = this.owners.get(`${kind}/${uid}`)
        this.setOwner(kind, uid, keep, isGuess)
        for (const loaded of deckDocs) {
          const map = this.entries(loaded, kind)
          if (loaded.id === keep || !map.has(uid) || (isSharedDoc(loaded.id) && loaded.id !== owner)) continue
          if (isSharedDoc(loaded.id)) {
            log?.removed(loaded.id, kind, uid)
            this.noteGone(loaded, kind, uid)
          } else if (keep && !isSharedDoc(keep)) loaded.doc.getMap(RELEASED).forEach((_, space) => this.docs.get(keep)!.doc.getMap(RELEASED).set(space, 1))
          map.delete(uid)
          moved = true
        }
        return moved
      }

      const decks = [...of('deck'), ...strayed]
      const cards = new Set(of('card'))
      const done = new Set<string>()
      for (let i = 0; i < decks.length; i++) {
        const uid = decks[i]
        if (done.has(uid)) continue
        done.add(uid)
        const row = tree.uid(uid)
        if (!row) {
          only('decks', uid, null)
          this.user.getMap(OPTIONS).delete(uid)
          continue
        }
        const target = homeOf(row)
        const typed = this.fieldsFor(target, row, tree.id(row.parent_id)?.uid ?? null)
        const fields = this.withNamesThere(target, typed)
        this.noteOwnImages(target, 'decks', uid, typed)
        const moved = only('decks', uid, target)
        if (log && !this.repaired.has(uid)) log.deck(target, uid, fields)
        this.setFields(this.entries(this.docs.get(target)!, 'decks'), uid, fields)
        if (!moved) continue
        // it came from another top-level deck: its subdecks and cards come with it
        const below = tree.below(row)
        for (const sub of below) {
          done.delete(sub.uid)
          decks.push(sub.uid)
        }
        for (const card of this.rows.cardUidsIn([row.id, ...below.map((d) => d.id)])) cards.add(card)
      }

      for (const uid of cards) {
        const row = this.rows.card(uid)
        const deck = row && tree.id(row.deck_id)
        if (!row || !deck) {
          only('cards', uid, null)
          continue
        }
        const target = homeOf(deck)
        const shown = (html: string): string => (isSharedDoc(target) ? this.toShared(target, html) : html)
        const typed = {
          deck: deck.uid,
          front: shown(row.front),
          back: shown(row.back),
          tags: isSharedDoc(target) ? withoutLeech(row.tags) : row.tags,
          variants: row.variants,
          createdAt: row.created_at
        }
        const fields = this.withNamesThere(target, typed)
        this.noteOwnImages(target, 'cards', uid, typed)
        only('cards', uid, target)
        if (log && !this.repaired.has(uid)) log.cardSet(target, uid, fields)
        const isChanged = this.setFields(this.entries(this.docs.get(target)!, 'cards'), uid, fields)
        if (isChanged) this.noteCardEdit(target, uid)
        // the version goes into the same transaction, so one change is one update that carries it
        this.noteVersion(target, uid, this.author)
        // a change made here clears a conflict marker: this edit answers it
        this.docs.get(target)?.doc.getMap('conflicts').delete(uid)
        if (isChanged) unsent.push([target, uid])
      }
      log?.finish()

      const reviews = this.user.getMap('reviews')
      for (const uid of of('review')) {
        const row = this.rows.review(uid)
        if (!row) reviews.delete(uid)
        else if (!reviews.has(uid)) reviews.set(uid, reviewValue(row))
      }

      const changedProgress = of('progress')
      if (changedProgress.length) {
        const progress = this.user.getMap('progress')
        const index = this.progressIndex()
        for (const uid of changedProgress) {
          const row = this.rows.card(uid)
          const known = index.get(uid) ?? []
          if (!row) {
            for (const { key } of known) progress.delete(key)
            continue
          }
          const local = progressOf(row)
          const newest = known[0]?.value
          // an entry without a bookmark says nothing about it: this device's is sent
          if (newest && newest.bookmarked !== null && sameProgress(newest, local)) continue
          // newer than what is known, also when this device's clock is behind
          progress.set(`${uid}/${this.device}`, { ...local, at: Math.max(this.clock(), (newest?.at ?? 0) + 1) })
        }
      }
    })
    // each document's update was logged when its transaction ended: the marks get that entry's id
    for (const [docId, uid] of unsent) this.rows.noteUnsent(docId, uid, this.docs.get(docId)?.lastLog ?? 0)
  }

  // --- from the documents into the database ---

  /** What other devices wrote that could not be used here and was left out. */
  skipped(): string[] {
    const leftOut = [...this.leftOut].map(([doc, n]) => `${this.describe(doc)}: ${n} ${n === 1 ? 'deck or card that belongs' : 'decks and cards that belong'} to another place here and ${n === 1 ? 'was' : 'were'} left out.`)
    return [...this.setAside, ...leftOut]
  }

  /** Whether the document has an update from a target that was received but not applied (set aside). */
  hasUnread(doc: string): boolean {
    return this.unreadDocs.has(doc)
  }

  /** Writes one entry; when that fails, the entry is tried again with the next syncs, then set aside. */
  private entry(kind: keyof Changed, uid: string, fn: () => void): void {
    const key = `${kind}/${uid}`
    try {
      this.rows.attempt(fn)
      this.tries.delete(key)
    } catch (e) {
      const tries = (this.tries.get(key) ?? 0) + 1
      this.tries.set(key, tries)
      if (tries < TRIES) this.retry[kind].add(uid)
      else this.setAside.add(`The ${KIND_NAMES[kind]} ${uid}: ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  private fields(entry: Entry): { name: string; config: string; created_at: number; icon: string | null; cover: string | null; description: string; dashboard: string | null } {
    return {
      name: str(entry.get('name'), 'Deck') || 'Deck',
      config: JSON.stringify(storedConfig(str(entry.get('config'), '{}'))),
      created_at: num(entry.get('createdAt'), this.clock()),
      icon: strOrNull(entry.get('icon')),
      cover: strOrNull(entry.get('cover')),
      description: str(entry.get('description')),
      dashboard: storedLayout(strOrNull(entry.get('dashboard'))) === null ? null : strOrNull(entry.get('dashboard'))
    }
  }

  private freeName(parentId: number | null, name: string): string {
    for (let n = 2; ; n++) {
      const candidate = `${name} (${n})`
      if (!this.rows.deckNamed(parentId, candidate)) return candidate
    }
  }

  /** Whether `deckId` is `ancestorId` or below it. */
  private within(deckId: number, ancestorId: number): boolean {
    const seen = new Set<number>()
    for (let at: number | null = deckId; at !== null && !seen.has(at); at = this.rows.deckById(at)?.parent_id ?? null) {
      if (at === ancestorId) return true
      seen.add(at)
    }
    return false
  }

  private ownOptions(uid: string): string | null {
    const options = strOrNull(this.user.getMap(OPTIONS).get(uid))
    return options === null ? null : JSON.stringify(storedConfig(options))
  }

  /**
   * Writes a deck as the documents have it. What the database cannot hold is repaired, and the repair is noted as a
   * change made here, so it reaches the other devices: a second deck of the same name in one place gets a number
   * (an untouched one, like a new installation's Default deck, makes way instead), and a deck that would end up
   * below itself goes to the top level.
   */
  private placeDeck(uid: string, entry: Entry, parent: DeckRow | null, repaired: boolean): void {
    if (!isDeckUid(uid)) throw new Error('its uid is not valid')
    const local = this.rows.deck(uid)
    const holder = this.find('decks', uid)?.loaded
    const fields = this.withImagesHere(holder, this.fields(entry))
    let parentId = parent?.id ?? null
    if (local && parentId !== null && this.within(parentId, local.id)) {
      parentId = null
      repaired = true
    }
    const isShared = isSharedDoc(this.holder(uid))
    if (isShared) fields.config = this.ownOptions(uid) ?? local?.config ?? '{}'
    const there = fields.name
    if (isShared) fields.name = this.rows.nameHere(uid, there)
    const other = this.rows.deckNamed(parentId, fields.name)
    if (isShared) {
      if (other && other.uid !== uid) fields.name = this.freeName(parentId, there)
      this.rows.setName(uid, fields.name, there)
    } else if (other && other.uid !== uid) {
      if (isSharedDoc(this.holder(other.uid))) {
        const known = this.rows.nameThere(other.uid, other.name)
        const name = this.freeName(parentId, known)
        this.rows.setName(other.uid, name, known)
        this.rows.updateDeck({ ...other, name })
      } else if (this.rows.untouched(other)) {
        this.rows.deleteDeck(other.id)
        this.rows.markDirty('deck', other.uid)
      } else if (other.created_at > fields.created_at || (other.created_at === fields.created_at && other.uid > uid)) {
        this.rows.updateDeck({ ...other, name: this.freeName(parentId, fields.name) })
        this.rows.markDirty('deck', other.uid)
      } else {
        fields.name = this.freeName(parentId, fields.name)
        repaired = true
      }
    }
    if (local) this.rows.updateDeck({ ...local, ...fields, parent_id: parentId })
    else this.rows.insertDeck({ uid, parent_id: parentId, ...fields })
    if (repaired) this.rows.markDirty('deck', uid)
  }

  private isFromOthers(): boolean {
    const author = unwrapUpdate(this.incoming ?? new Uint8Array(0)).author
    return !author || author.user !== this.userName || (this.userName === null && author.device !== this.device)
  }

  private noteTaken(doc: string, kind: 'decks' | 'cards', event: { changes: { keys: Map<string, { action: string }> } }): void {
    event.changes.keys.forEach(({ action }, uid) => {
      if (action === 'delete') this.takenByOthers.set(`${kind}/${uid}`, doc)
      else this.takenByOthers.delete(`${kind}/${uid}`)
    })
  }

  private keepTaken(changed: Changed): void {
    if (!this.takenByOthers.size) return
    const tree = new Tree(this.rows.decks())
    const isTaken = (kind: 'decks' | 'cards', uid: string): boolean => this.takenByOthers.has(`${kind}/${uid}`) && !this.find(kind, uid)
    const decks = [...changed.decks].flatMap((uid) => {
      const deck = isTaken('decks', uid) ? tree.uid(uid) : undefined
      return deck && !this.isAwaited(deck) ? [deck] : []
    })
    const cards = [...changed.cards].flatMap((uid) => {
      const card = isTaken('cards', uid) ? this.rows.card(uid) : undefined
      return card ? [{ uid, deck: card.deck_id }] : []
    })
    const within = new Set(decks.flatMap((deck) => tree.below(deck).map((below) => below.id)))
    const kept = new Set(decks.map((deck) => deck.id).filter((id) => !within.has(id)))
    const counts = new Map<number, number>()
    for (const { deck } of cards) counts.set(deck, (counts.get(deck) ?? 0) + 1)
    for (const [deck, count] of counts) if (count >= MANY && !within.has(deck)) kept.add(deck)
    for (const id of kept) this.keepCopy(tree.id(id)!)
    this.noteLost(decks.map((deck) => deck.uid), cards.map((card) => card.uid))
    this.takenByOthers.clear()
  }

  private keepCopy(deck: DeckRow): void {
    if (!this.options.keepDeck) return
    try {
      this.keptDecks.push({ name: deck.name, trash: this.options.keepDeck(deck.id) })
    } catch (e) {
      this.setAside.add(`No copy of the deck ${deck.name}, which another member deleted, could be kept: ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  private noteLost(decks: readonly string[], cards: readonly string[]): void {
    for (const { doc } of this.rows.mounts()) {
      const loaded = this.docs.get(doc)
      if (!loaded || !this.library) continue
      const lost = {
        decks: decks.filter((uid) => this.takenByOthers.get(`decks/${uid}`) === doc).length,
        cards: cards.filter((uid) => this.takenByOthers.get(`cards/${uid}`) === doc).length
      }
      const gone = lost.decks + lost.cards
      if (gone >= MANY && gone >= this.entries(loaded, 'decks').size + this.entries(loaded, 'cards').size) this.library.noteEmptied(doc, lost)
    }
  }

  private async trashCopies(): Promise<void> {
    for (const { name, trash } of this.keptDecks.splice(0)) {
      try {
        await trash()
      } catch (e) {
        this.setAside.add(`The deck ${name}, which another member deleted: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
  }

  /** Writes what other devices changed into the database; whether anything was written. */
  private apply(changed: Changed): boolean {
    this.followOwners()
    this.keepTaken(changed)
    const any = changed.decks.size + changed.cards.size + changed.reviews.size + changed.progress.size > 0
    if (!any) return false

    // decks: parents before their subdecks
    const gone: DeckRow[] = []
    let waiting: { uid: string; entry: Entry }[] = []
    for (const uid of changed.decks) {
      const found = this.find('decks', uid)
      const local = this.rows.deck(uid)
      if (found) waiting.push({ uid, entry: found.entry })
      else if (local && !this.isAwaited(local)) gone.push(local)
    }
    const incoming = new Set(waiting.map((w) => w.uid))
    while (waiting.length) {
      const later: typeof waiting = []
      for (const item of waiting) {
        const parentUid = strOrNull(item.entry.get('parent'))
        const doc = this.holder(item.uid)!
        const isElsewhere = parentUid !== null && isSharedDoc(doc) && this.holder(parentUid) !== doc
        const parent = parentUid && !isElsewhere ? this.rows.deck(parentUid) : undefined
        if (parentUid && !parent && !isElsewhere && incoming.has(parentUid)) {
          later.push(item)
          continue
        }
        // a parent that is in no document: the deck goes to the top level
        this.entry('decks', item.uid, () => this.placeDeck(item.uid, item.entry, parent ?? null, !!parentUid && !parent && !this.entries(this.docs.get(doc)!, 'decks').has(parentUid)))
        incoming.delete(item.uid)
      }
      if (later.length === waiting.length) {
        // new decks that are each other's parents
        const first = later.shift()!
        this.entry('decks', first.uid, () => this.placeDeck(first.uid, first.entry, null, true))
        incoming.delete(first.uid)
      }
      waiting = later
    }
    const goneIds = new Set(gone.map((d) => d.id))
    /** Where cards go whose deck is gone: the top deck of their document, else any deck that stays. */
    const fallback = (docId: string | null): DeckRow | undefined => {
      const root = docId ? this.rows.deck(docId.slice(2)) : undefined
      if (root && !goneIds.has(root.id)) return root
      return this.rows.decks().find((d) => !goneIds.has(d.id))
    }

    // cards
    const inserted = new Set<string>()
    for (const uid of changed.cards) this.entry('cards', uid, () => this.placeCard(uid, inserted, goneIds, fallback))

    // deleted decks, subdecks first; what was put into them here meanwhile stays
    const depth = (deck: DeckRow): number => {
      let n = 0
      const seen = new Set<number>()
      for (let at = deck.parent_id; at !== null && !seen.has(at); at = this.rows.deckById(at)?.parent_id ?? null) {
        seen.add(at)
        n++
      }
      return n
    }
    for (const deck of gone.map((d) => ({ d, n: depth(d) })).sort((a, b) => b.n - a.n).map((x) => x.d)) {
      if (this.isTakenFromReader(deck.uid)) for (const card of this.rows.cardsIn(deck.id)) if (!this.isEditedHere(card.uid)) this.rows.deleteCard(card.id)
      const cards = this.rows.cardsIn(deck.id)
      const target = cards.length && !this.wasShared(deck.uid) ? fallback(null) : undefined
      if (cards.length && !target) {
        // the last deck, and it has cards: it stays, as a deck made here
        goneIds.delete(deck.id)
        this.rows.markDirty('deck', deck.uid)
        for (const card of cards) this.rows.markDirty('card', card.uid)
        continue
      }
      for (const card of cards) {
        this.rows.moveCard(card.id, target!.id)
        this.rows.markDirty('card', card.uid)
      }
      for (const child of this.rows.childDecks(deck.id)) {
        const name = this.rows.deckNamed(null, child.name) ? this.freeName(null, child.name) : child.name
        this.rows.updateDeck({ ...child, parent_id: null, name })
        this.rows.markDirty('deck', child.uid)
      }
      if (this.rows.deckCount() > 1) this.rows.deleteDeck(deck.id)
      else this.rows.markDirty('deck', deck.uid)
    }

    // reviews and progress, also those that waited for a card that only arrived now
    const reviews = this.user.getMap<unknown>('reviews')
    if (inserted.size) {
      reviews.forEach((value, uid) => {
        if (inserted.has(readReview(value)?.c ?? '')) changed.reviews.add(uid)
      })
      for (const uid of inserted) changed.progress.add(uid)
    }
    for (const uid of changed.reviews) {
      this.entry('reviews', uid, () => this.placeReview(uid, reviews.get(uid)))
      // a reset that came after this review could not point at it before it was here
      const card = readReview(reviews.get(uid))?.c
      if (card) changed.progress.add(card)
    }
    if (changed.progress.size) {
      const index = this.progressIndex()
      for (const uid of changed.progress) this.entry('progress', uid, () => this.placeProgress(uid, index.get(uid)?.[0]?.value))
    }
    return true
  }

  private cardFields(entry: Entry): { front: string; back: string; tags: string; variants: string | null; created_at: number } {
    return {
      front: this.toLocal(str(entry.get('front'))),
      back: this.toLocal(str(entry.get('back'))),
      tags: str(entry.get('tags')),
      variants: strOrNull(entry.get('variants')),
      created_at: num(entry.get('createdAt'), this.clock())
    }
  }

  private placeCard(uid: string, inserted: Set<string>, goneIds: Set<number>, fallback: (docId: string | null) => DeckRow | undefined): void {
    const found = this.find('cards', uid)
    const local = this.rows.card(uid)
    if (!found) {
      if (!local || this.isAwaited(this.rows.deckById(local.deck_id))) return
      if (this.isEditUnseen(uid)) this.rows.markDirty('card', uid)
      else this.rows.deleteCard(local.id)
      return
    }
    let deck = this.rows.deck(str(found.entry.get('deck')))
    let repaired = false
    if (isSharedDoc(found.loaded.id) && (!deck || goneIds.has(deck.id) || this.holder(deck.uid) !== found.loaded.id)) return
    if (!deck || goneIds.has(deck.id)) {
      deck = fallback(found.loaded.id)
      repaired = true
    }
    if (!deck) return
    const fields = this.withImagesHere(found.loaded, {
      deck_id: deck.id,
      ...this.cardFields(found.entry)
    })
    if (isSharedDoc(found.loaded.id)) fields.tags = `${withoutLeech(fields.tags)}${local && isLeech(local.tags) ? ' leech' : ''}`.trim()
    if (local) this.rows.updateCard(local.id, fields)
    else {
      this.rows.insertCard({ uid, ...fields })
      inserted.add(uid)
    }
    if (repaired) this.rows.markDirty('card', uid)
  }

  private placeReview(uid: string, raw: unknown): void {
    const local = this.rows.review(uid)
    if (raw === undefined) {
      if (local) this.rows.deleteReview(uid)
      return
    }
    const value = readReview(raw)
    if (local || !value) return
    const card = this.rows.card(value.c)
    if (card) this.rows.insertReview(card.id, reviewRow(uid, value))
  }

  private placeProgress(uid: string, newest: Progress | undefined): void {
    const card = this.rows.card(uid)
    if (!card || !newest || sameProgress(newest, progressOf(card))) return
    this.rows.setProgress(card.id, {
      state: newest.state,
      due: newest.due,
      reps: newest.reps,
      last_review: newest.lastReview,
      suspended: newest.suspended ? 1 : 0,
      bookmarked: newest.bookmarked === null ? null : newest.bookmarked ? 1 : 0,
      reset_uid: newest.resetAfter,
      reset_at: newest.resetAt
    })
  }

  // --- with the target ---

  /**
   * Exchanges changes with a target. The first time, what the target has is taken over first (cards with a uid
   * known here are updated, the others added), then everything here is sent. With several targets, each is synced
   * under its own name; what one brings goes to the others at their next sync.
   */
  async sync(transport: SyncTransport, target: string = DEFAULT_TARGET): Promise<SyncResult> {
    const cursors = this.rows.cursors(target)
    const listed = await transport.listDocs()
    const mounted = new Set(this.rows.sharedDocs())
    if (mounted.size && !this.activity) await this.loadActivity()
    const order = (id: string): number => (id === USER_DOC ? 2 : isSharedDoc(id) ? 1 : 0)
    const ids = [...new Set([USER_DOC, ...listed, ...cursors.keys(), ...mounted])].filter((id) => !isSharedDoc(id) || mounted.has(id)).sort((a, b) => order(a) - order(b))
    transport.expect?.('documents-in', '', ids.filter((id) => !cursors.get(id) && listed.includes(id)).map((id) => ({ id, size: null })))
    const atOnce = transport.atOnce ?? 1
    const pulled: ({ id: string } & Pulled)[] = []
    const read = async (some: readonly string[], cursorOf = (id: string): string | null => cursors.get(id) ?? null): Promise<void> => {
      const answers: ({ id: string } & Pulled)[] = []
      await eachOf(some, atOnce, async (id, i) => {
        answers[i] = { id, ...(await transport.pull(id, cursorOf(id))) }
      })
      pulled.push(...answers)
    }
    for (const rank of [0, 1, 2]) await read(ids.filter((id) => order(id) === rank))
    const announced = this.newlyAnnounced(pulled.find((p) => p.id === USER_DOC)?.updates ?? [])
    await read(announced.filter((id) => listed.includes(id)), () => null)

    // nothing came and nothing is to be sent: the documents need not be loaded for that
    const nothing = !this.doubled.size && !this.unclear.size && pulled.every((p) => !p.updates.length && !p.gone && p.cursor === (cursors.get(p.id) ?? null))
    const retrying = Object.values(this.retry).some((uids: Set<string>) => uids.size > 0)
    if (nothing && !retrying && !this.live && !this.mediaWaiting && !this.library?.needsExchange() && this.rows.tracking() && !this.rows.hasDirty() && !this.waiting(target, transport.canWrite?.bind(transport))) {
      return { changed: false, cards: false, pulled: 0, pushed: 0 }
    }
    this.open()

    /** All the target has of a document, where this sync read it from the start. */
    const theirs = new Map<string, Uint8Array[]>()
    const keptBefore = [...this.keptDecks]
    const changed = this.withoutNewer(target, pulled, () =>
      this.rows.transaction(() => {
        const first = !this.rows.tracking()
        // what changed here goes in before what others changed, so the documents merge the two
        if (!first) this.writeOwn()
        this.changed = this.retry
        this.retry = noChanges()
        this.takenByOthers.clear()
        this.keptDecks = [...keptBefore]
        this.from = target
        const awaited = new Set(this.rows.mounts().filter(({ doc }) => !this.hasContent(doc)).map(({ doc }) => doc))
        const ended = new Set<string>()
        const shared = this.sharedDecks()
        try {
          for (const p of pulled) {
            const known = this.docs.has(p.id)
            if (!p.updates.length && !known) continue
            const loaded = this.ensure(p.id)
            if (p.gone && isSharedDoc(p.id)) {
              ended.add(p.id)
              continue
            }
            if (p.gone) {
              // no longer shared with this user: what is here becomes their own document, sent whole
              this.rows.resend(target, p.id)
              for (const key of this.uploaded) if (key.startsWith(`${target}/${p.id}/`)) this.uploaded.delete(key)
              continue
            }
            // a document that comes from the target: only what is added to it here is sent there
            if (!known) this.rows.setSent(target, p.id, 0)
            else if (!cursors.get(p.id)) theirs.set(p.id, p.updates)
            let applied = true
            for (let i = 0; i < p.updates.length; i++) {
              if (!this.integrate(loaded.doc, p.updates[i], p.sources?.[i] ?? `an update of ${p.id}`)) {
                // the cursor stays before an update that did not apply, so it is tried again with the next sync;
                // the updates after it still apply now, and one already applied is ignored when it comes again
                applied = false
                this.unreadDocs.add(p.id)
              }
            }
            if (applied && p.cursor !== (cursors.get(p.id) ?? null)) {
              this.rows.setCursor(target, p.id, p.cursor)
              this.unreadDocs.delete(p.id)
            }
            if (needsNewerApp(loaded.doc)) throw new NewerFormat(p.id)
          }
        } finally {
          this.from = null
        }
        this.settleMounts(ended, awaited)
        this.followOwners()
        this.noteAccess(transport, listed)
        this.settleDoubles()
        this.followMovedCards()
        this.addMissingCards()
        const any = this.rows.applying(() => this.apply(this.changed))
        this.placeDecks()
        this.unplaceLeaving(shared)
        if (first) {
          this.rows.setTracking(true)
          this.rows.takeDirty()
          this.write(this.rows.everything())
          this.releaseAgain()
        } else this.write(this.rows.takeDirty())
        this.settleReleased()
        if (this.activity) this.activity.settle(this.rows.mounts().filter(({ doc }) => this.hasContent(doc)).map(({ doc }) => doc))
        return any
      })
    )
    if (this.hasShared && !this.activity) await this.loadActivity()

    await this.trashCopies()
    if (transport.expect) this.expectTransfers(transport, target, pulled.filter(({ id }) => !cursors.get(id)).map(({ id }) => id))
    const arranged = await this.exchangeLibrary(transport, target, !cursors.size)
    await this.registerMedia()
    let pushed = 0
    const waiting = [...this.rows.pending(target)]
    const joined = new Set(this.rows.mounts().filter((mount) => mount.joined).map((mount) => mount.doc))
    const announcing = waiting.some(([id, { whole }]) => whole && isSharedDoc(id) && !joined.has(id))
    const rank = (id: string): number => (isSharedDoc(id) ? 0 : id === USER_DOC ? (announcing ? 1 : 3) : 2)
    transport.expect?.('documents-out', '', waiting.filter(([id]) => transport.canWrite?.(id) ?? true).map(([id, { whole, updates }]) => ({ id, size: whole ? null : updates.reduce((sum, { data }) => sum + data.length, 0) })))
    const send = async ([docId, pending]: (typeof waiting)[number]): Promise<void> => {
      // shared for reading only: what was changed here stays here, and waits. It is not dropped, as later
      // updates of this device build on it, should the user be allowed to write one day
      if (transport.canWrite && !transport.canWrite(docId)) return
      // the target limited this member's writes (429 with Retry-After): what waits stays, until the time passes
      if (this.limited(target, docId) || this.newer.has(`${target}/${docId}`)) return
      try {
        if (pending.whole) {
          const loaded = this.docs.get(docId)
          if (!loaded) return
          const lastId = this.rows.lastLogId()
          const update = this.lacking(loaded.doc, theirs.get(docId) ?? [])
          if (update) {
            this.pastOwn(target, docId, await transport.push(docId, wrapUpdate(this.author, update)))
            pushed++
          }
          this.rows.setSent(target, docId, lastId)
          // an edit made while the push waited has a later log entry: its mark stays
          this.rows.clearUnsent(docId, lastId)
          return
        }
        // each batch goes as one update, with the author of the changes in it; the target has it once it took it,
        // so a refusal of a later batch does not send this one again
        for (const batch of mergeEnvelopes(pending.updates)) {
          this.pastOwn(target, docId, await transport.push(docId, batch.data))
          this.rows.setSent(target, docId, batch.lastId)
          // what this batch covered is sent, also when a later batch is refused; an edit made while the push
          // waited has a later log entry and keeps its mark
          this.rows.clearUnsent(docId, batch.lastId)
        }
        pushed += pending.updates.length
      } catch (e) {
        if (e instanceof WriteLimited) {
          this.limitedUntil.set(`${target}/${docId}`, this.clock() + e.retryAfter * 1000)
          return
        }
        throw e
      }
    }
    for (const at of [0, 1, 2, 3]) await eachOf(waiting.filter(([id]) => rank(id) === at), atOnce, send)
    for (const scope of [USER_SCOPE, ...this.rows.mounts().map((mount) => mount.doc)]) {
      const files = this.rows.scoped(scope)
      if (files.hasUnsentFiles(target) && !this.rows.pendingDocs(target).includes(scope)) files.markFilesSent(target, this.targets())
    }
    transport.expect?.('documents-out', '', [])
    const fetched = await this.transferMedia(transport, target)
    let recovered = false
    for (const loaded of [...this.docs.values()]) {
      // a document shared for reading only is not replaced either: its state holds the others' edits
      if (transport.canWrite && !transport.canWrite(loaded.id)) continue
      if (!transport.wantsSnapshot?.(loaded.id) || !transport.snapshot) continue
      // neither while an update of it is set aside: the snapshot would remove what this device has not applied
      if (this.unreadDocs.has(loaded.id)) continue
      try {
        await transport.snapshot(loaded.id, Y.encodeStateAsUpdate(loaded.doc))
      } catch (e) {
        if (!(e instanceof SnapshotConflict)) throw e
        // the snapshot would replace updates this device has not read: read them all, then replace them all by one
        const all = await transport.pull(loaded.id, null)
        recovered = this.recover(loaded, all, target, cursors.get(loaded.id) ?? null, this.unreadDocs) || recovered
        await this.trashCopies()
        if (this.unreadDocs.has(loaded.id)) continue
        try {
          await transport.snapshot(loaded.id, Y.encodeStateAsUpdate(this.docs.get(loaded.id)?.doc ?? loaded.doc))
        } catch (e2) {
          // what was read is committed already and is reported below; the snapshot is tried again with the next sync
          if (!recovered) throw e2
        }
      }
    }
    this.compact(false)
    const cards = changed || fetched || recovered
    return { changed: cards || arranged, cards, pulled: pulled.reduce((n, p) => n + p.updates.length, 0), pushed }
  }

  private pastOwn(target: string, docId: string, seq: number | void): void {
    if (seq && Number(this.rows.cursors(target).get(docId) ?? 0) === seq - 1) this.rows.setCursor(target, docId, String(seq))
  }

  private withoutNewer<R>(target: string, pulled: { id: string }[], fn: () => R): R {
    for (const key of this.newer) if (key.startsWith(`${target}/`)) this.newer.delete(key)
    const { retry } = this
    for (;;) {
      try {
        return this.guarded(fn)
      } catch (e) {
        if (!(e instanceof NewerFormat) || e.doc === USER_DOC) throw e
        const doc = e.doc
        this.retry = retry
        this.newer.add(`${target}/${doc}`)
        this.unreadDocs.add(doc)
        this.setAside.add(`${this.describe(doc)} was changed by a newer BrainSpace. Update BrainSpace on this device to sync it.`)
        pulled.splice(pulled.findIndex(({ id }) => id === doc), 1)
      }
    }
  }

  private describe(doc: string): string {
    const deck = this.rows.deck(doc.slice(2))
    if (deck) return `The deck ${deck.name}`
    const space = isSharedDoc(doc) ? this.library?.pathOf(doc) : null
    return space ? `The shared space ${space}` : `The document ${doc}`
  }

  private expectTransfers(transport: SyncTransport, target: string, newHere: readonly string[]): void {
    transport.expect?.('documents-in', '', [])
    const fresh = new Set(newHere)
    for (const doc of [USER_DOC, ...this.rows.mounts().map((mount) => mount.doc)]) if (fresh.has(doc)) transport.expect?.('files-in', doc, this.library?.absentFiles(doc) ?? [])
    const newThere = this.rows.newDocs(target).filter((doc) => transport.canWrite?.(doc) ?? true)
    transport.expect?.('documents-out', '', newThere.map((id) => ({ id, size: null })))
    const { media } = this
    if (!media) return
    for (const doc of new Set([...fresh, ...newThere])) {
      const loaded = this.docs.get(doc)
      if (!loaded) continue
      const hashes = new Map(imagesOf(loaded.doc))
      if (fresh.has(doc)) transport.expect?.('images-in', doc, [...hashes].flatMap(([name, hash]) => (media.has(name) ? [] : [{ id: hash, size: null }])))
      if (newThere.includes(doc)) transport.expect?.('images-out', doc, [...this.referenced(loaded)].flatMap((name) => (media.has(name) ? [{ id: hashes.get(name) ?? name, size: media.size?.(name) ?? null }] : [])))
    }
  }

  private async exchangeLibrary(transport: SyncTransport, target: string, isFirst: boolean): Promise<boolean> {
    if (!this.library) return false
    const key = (doc: string, hash: string): string => `${target}/${doc}/${hash}`
    const fetch = (doc: string) => async (hash: string): Promise<Uint8Array | null> => {
      const data = await transport.getMedia(doc, hash)
      if (!data || (await sha256(data)) !== hash) return null
      this.uploaded.add(key(doc, hash))
      return data
    }
    const { expect } = transport
    const plan = expect && { isFirst, expect }
    try {
      const changed = this.library.needsExchange() && (await this.library.exchange(fetch, target, transport.atOnce, plan))
      this.settleHomes()
      const scopes = [USER_DOC, ...this.rows.mounts().map((mount) => mount.doc)]
      for (const doc of scopes) {
        expect?.('files-in', doc, [])
        if (transport.canWrite && !transport.canWrite(doc)) expect?.('files-out', doc, [])
      }
      for (const doc of scopes) {
        if (transport.canWrite && !transport.canWrite(doc)) continue
        await this.library.send(
          doc,
          { has: (hashes) => transport.hasMedia(doc, hashes), put: (hash, data) => transport.putMedia(doc, hash, data) },
          (hash) => this.uploaded.has(key(doc, hash)),
          (hash) => this.uploaded.add(key(doc, hash)),
          transport.atOnce,
          plan
        )
        expect?.('files-out', doc, [])
      }
      return changed
    } catch (e) {
      this.load()
      throw e
    }
  }

  private mounts(): SharedSpaceMount[] {
    const known = new Set(this.rows.mounts().map((mount) => mount.doc))
    return this.library ? readSharedSpaces(this.options.library?.settings()[SHARED_SPACES_SETTING]).filter((mount) => known.has(mount.doc)) : []
  }

  private hasContent(doc: string): boolean {
    const loaded = this.docs.get(doc)
    return loaded !== undefined && Y.encodeStateVector(loaded.doc).length > 1
  }

  private holder(deckUid: string): string | null {
    return this.find('decks', deckUid)?.loaded.id ?? null
  }

  private rootDecks(doc: string): DeckRow[] {
    return this.rows.decks().filter((deck) => deck.parent_id === null && this.holder(deck.uid) === doc)
  }

  undecidedDecks(): string[] {
    return [...new Set([...this.undecided, ...this.unclear])]
  }

  placeDecidedDecks(): void {
    this.open()
    this.guarded(() => this.settleHomes())
  }

  private deckFolders(): Record<string, string> {
    return { ...(this.options.library?.settings().deckFolders as Record<string, string> | undefined) }
  }

  private homes(roots: DeckRow[], sharing: boolean): Map<string, string> {
    if (!sharing) return new Map(roots.map((root) => [root.uid, deckDocId(root.uid)]))
    const folders = this.deckFolders()
    const placed = this.rows.homes()
    const mounts = new Map(this.rows.mounts().map((mount) => [mount.doc, mount]))
    const lost = new Map<string, boolean>()
    const isLost = (doc: string): boolean => {
      if (!lost.has(doc)) lost.set(doc, this.library?.isLost(doc) ?? false)
      return lost.get(doc)!
    }
    const homeOf = (root: DeckRow): string => {
      const own = deckDocId(root.uid)
      const held = this.holder(root.uid)
      if (!this.library) return held ?? own
      const folder = folders[String(root.id)] ?? ''
      if (held !== null && placed.get(root.uid) === folder) return held
      if (held !== null && isSharedDoc(held) && (!placed.has(root.uid) || this.library.pathOf(held) === null || isLost(held))) return held
      const doc = folder ? this.library.ownerOf(folder) : null
      if (doc === held && held !== null) return held
      const mount = doc === null ? undefined : mounts.get(doc)
      const stays = held !== null && !isSharedDoc(held) ? held : own
      if (doc !== null && (!mount || mount.readOnly !== false || !this.hasContent(doc) || isLost(doc))) return stays
      const alone = doc !== null && this.docs.has(own) && held === own ? this.isSharedAlone(own) : false
      if (alone === null) this.undecided.add(own)
      else this.undecided.delete(own)
      if (alone !== false) return stays
      this.rows.setHome(root.uid, folder)
      return doc ?? own
    }
    return new Map(roots.map((root) => [root.uid, homeOf(root)]))
  }

  private settleHomes(): void {
    this.rows.transaction(() => {
      this.writeOwn()
      this.noteHomes()
    })
  }

  private noteHomes(): void {
    if (!this.library || !this.rows.mounts().length) return
    const folders = this.deckFolders()
    for (const root of this.rows.decks()) if (root.parent_id === null && !this.undecided.has(deckDocId(root.uid))) this.rows.setHome(root.uid, folders[String(root.id)] ?? '')
  }

  private placeDecks(): void {
    const { library } = this
    if (!library) return
    const folders = this.deckFolders()
    let changed = false
    for (const { doc } of this.rows.mounts()) {
      const path = library.pathOf(doc)
      if (path === null) continue
      for (const deck of this.rootDecks(doc)) {
        const now = folders[String(deck.id)]
        if (now !== undefined && library.ownerOf(now) === doc) continue
        folders[String(deck.id)] = path
        this.rows.setHome(deck.uid, path)
        changed = true
      }
    }
    if (changed) this.options.library!.setSetting('deckFolders', folders)
  }

  private sharedDecks(): Set<string> {
    return new Set(this.rows.mounts().flatMap(({ doc }) => (this.docs.has(doc) ? [...this.entries(this.docs.get(doc)!, 'decks').keys()] : [])))
  }

  private unplaceLeaving(shared: ReadonlySet<string>): void {
    const { library } = this
    if (!library || !shared.size) return
    const folders = this.deckFolders()
    const leaving = this.rows.decks().filter((deck) => shared.has(deck.uid) && library.ownerOf(folders[String(deck.id)] ?? '') !== null && this.holder(deck.uid) === deckDocId(deck.uid))
    if (!leaving.length) return
    for (const deck of leaving) {
      delete folders[String(deck.id)]
      this.rows.setHome(deck.uid, '')
    }
    this.options.library!.setSetting('deckFolders', folders)
  }

  private toShared(doc: string, html: string): string {
    const path = this.library?.pathOf(doc) ?? null
    if (path === null || !html.includes('data-pdf-ref')) return html
    return relinkPdfCardRefs(html, (file) => {
      if (/^@s-/.test(file)) return file
      const inside = insideOf(path, file)
      return inside === null || isPrivateIn(inside) ? '@elsewhere' : `@${doc}/${inside}`
    })
  }

  private toLocal(html: string): string {
    if (!html.includes('data-pdf-ref')) return html
    return relinkPdfCardRefs(html, (file) => {
      const shared = /^@(s-[0-9a-f-]+)\/(.*)$/s.exec(file)
      const path = shared ? (this.library?.pathOf(shared[1]) ?? null) : null
      return shared && path !== null && !isPrivateIn(shared[2]) && shared[2].split('/').every(isName) ? `${path}/${shared[2]}` : file
    })
  }

  private noteCardEdit(docId: string, uid: string): void {
    if (!isSharedDoc(docId)) return
    const { doc } = this.docs.get(docId)!
    const edits = doc.getMap<number>(EDITS)
    const key = `${uid}/${this.device}`
    edits.set(key, (edits.get(key) ?? 0) + 1)
    if (doc.getMap(GONE).has(uid)) doc.getMap(GONE).delete(uid)
  }

  private noteGone(loaded: Loaded, kind: 'decks' | 'cards', uid: string): void {
    const seen: Record<string, number> = {}
    if (kind === 'cards') loaded.doc.getMap<number>(EDITS).forEach((n, key) => {
      if (key.startsWith(`${uid}/`)) seen[key.slice(uid.length + 1)] = n
    })
    loaded.doc.getMap(GONE).set(kind === 'decks' ? DECK_GONE + uid : uid, kind === 'decks' ? this.goneDeck(loaded, uid) : seen)
  }

  private goneDeck(loaded: Loaded, uid: string): Record<string, unknown> {
    const entry = this.entries(loaded, 'decks').get(uid)
    return entry instanceof Y.Map ? entry.toJSON() : {}
  }

  private wasShared(deckUid: string): boolean {
    return this.deckDocs().some((loaded) => isSharedDoc(loaded.id) && loaded.doc.getMap(GONE).has(DECK_GONE + deckUid))
  }

  private isTakenFromReader(deckUid: string): boolean {
    return this.rows.mounts().some(({ doc, readOnly }) => readOnly === true && this.docs.get(doc)?.doc.getMap(GONE).has(DECK_GONE + deckUid))
  }

  private isEditedHere(cardUid: string): boolean {
    return this.deckDocs().some((loaded) => isSharedDoc(loaded.id) && loaded.doc.getMap(EDITS).has(`${cardUid}/${this.device}`))
  }

  private isEditUnseen(cardUid: string): boolean {
    return this.deckDocs().some((loaded) => {
      const seen = isSharedDoc(loaded.id) ? loaded.doc.getMap<Record<string, unknown>>(GONE).get(cardUid) : undefined
      return typeof seen === 'object' && seen !== null && (loaded.doc.getMap<number>(EDITS).get(`${cardUid}/${this.device}`) ?? 0) > num(seen[this.device], 0)
    })
  }

  private isAwaited(deck: DeckRow | undefined): boolean {
    if (!deck || !this.library || !this.rows.mounts().some(({ doc }) => !this.hasContent(doc))) return false
    const folder = this.deckFolders()[String(new Tree(this.rows.decks()).root(deck).id)]
    const doc = folder ? this.library.ownerOf(folder) : null
    return doc !== null && !this.hasContent(doc)
  }

  private newlyAnnounced(updates: readonly Uint8Array[]): string[] {
    if (!updates.length) return []
    this.open()
    const user = new Y.Doc()
    try {
      Y.applyUpdate(user, Y.encodeStateAsUpdate(this.user))
      for (const data of updates) {
        try {
          Y.applyUpdate(user, unwrapUpdate(data).update)
        } catch {
          continue
        }
      }
      return [...user.getMap(VALUES).keys()].flatMap((key) => {
        const doc = key.startsWith(SHARED) ? key.slice(SHARED.length) : ''
        return isSharedDoc(doc) && !this.docs.has(doc) ? [doc] : []
      })
    } finally {
      user.destroy()
    }
  }

  private noteAccess(transport: SyncTransport, listed: readonly string[]): void {
    if (!transport.decidesAccess) return
    for (const mount of this.rows.mounts()) {
      const readOnly = !(transport.canWrite?.(mount.doc) ?? true)
      if (listed.includes(mount.doc) && readOnly !== mount.readOnly) this.rows.setMount({ ...mount, readOnly })
    }
  }

  private settleMounts(ended: ReadonlySet<string>, awaited: ReadonlySet<string>): void {
    const announced = announcedIn(this.user)
    for (const mount of this.rows.mounts()) if (ended.has(mount.doc) || announced.get(mount.doc) !== mount.uid) this.dissolve(mount)
    const mounts = new Set(this.rows.mounts().map((mount) => mount.doc))
    for (const [doc, uid] of announced) {
      if (mounts.has(doc) || ended.has(doc)) continue
      this.ensure(doc)
      if (this.library) this.library.register(doc, uid)
      else this.rows.setMount({ doc, uid, fileId: '', readOnly: null, joined: false, fresh: true })
      this.arrived(doc)
    }
    for (const doc of awaited) if (this.docs.has(doc) && this.hasContent(doc)) this.arrived(doc)
  }

  private arrived(doc: string): void {
    const loaded = this.docs.get(doc)!
    if (!this.hasContent(doc)) return
    this.separateCopies(loaded)
    const folders = this.deckFolders()
    for (const deck of this.rows.decks()) {
      if (this.library?.ownerOf(folders[String(deck.id)] ?? '') !== doc) continue
      this.rows.dropHome(deck.uid)
      this.changed.decks.add(deck.uid)
      for (const below of new Tree(this.rows.decks()).below(deck)) this.changed.decks.add(below.uid)
    }
    for (const kind of ['decks', 'cards'] as const) for (const uid of this.entries(loaded, kind).keys()) this.changed[kind].add(uid)
  }

  private addMissingCards(): void {
    for (const { doc } of this.rows.mounts()) {
      const loaded = this.docs.get(doc)
      if (!loaded) continue
      const decks = new Set([...this.entries(loaded, 'decks').keys()].filter((uid) => this.holder(uid) === doc))
      this.each(loaded, 'cards', (card, uid) => {
        if (decks.has(str(card.get('deck'))) && !this.rows.card(uid)) this.changed.cards.add(uid)
      })
    }
  }

  private separable(): Loaded[] {
    return this.deckDocs().filter((loaded) => !isSharedDoc(loaded.id) && this.isSharedAlone(loaded.id) === false)
  }

  private heldTwice(shared: Loaded, kind: 'decks' | 'cards'): string[] {
    const own = this.separable()
    const held: string[] = []
    this.each(shared, kind, (_, uid) => void (own.some((loaded) => this.entries(loaded, kind).has(uid)) && held.push(uid)))
    return held
  }

  private overlap(one: Loaded, other: Loaded): boolean {
    return (['decks', 'cards'] as const).some((kind) => [...this.entries(one, kind)].some(([uid, entry]) => entry instanceof Y.Map && this.entries(other, kind).has(uid)))
  }

  private settleDoubles(): void {
    const before = this.doubled
    this.doubled = new Set()
    this.unclear.clear()
    for (const { doc } of this.rows.mounts()) {
      const loaded = this.docs.get(doc)
      if (!loaded) continue
      for (const own of this.deckDocs()) if (!isSharedDoc(own.id) && this.isSharedAlone(own.id) === null && this.overlap(loaded, own)) this.unclear.add(own.id)
      const twice = [...this.heldTwice(loaded, 'decks'), ...this.heldTwice(loaded, 'cards')]
      if (twice.some((uid) => before.has(uid))) this.separateCopies(loaded)
      else for (const uid of twice) this.doubled.add(uid)
    }
  }

  private copyUid(uid: string): string {
    const stem = stemOf(uid)
    const isTaken = (copy: string): boolean => this.rows.deck(copy) !== undefined || this.rows.card(copy) !== undefined || this.find('decks', copy) !== null || this.find('cards', copy) !== null
    let n = 2
    while (isTaken(`${stem}-c${n}`)) n++
    return `${stem}-c${n}`
  }

  private renameHere(decks: readonly string[], cards: readonly string[]): { dirty: [DirtyKind, string][]; copies: [string, string][] } {
    const dirty: [DirtyKind, string][] = []
    const copies: [string, string][] = []
    this.rows.applying(() => {
      for (const uid of cards) {
        const card = this.rows.card(uid)
        const copy = this.copyUid(uid)
        for (const review of card ? this.rows.setCardUid(card.id, copy) : []) dirty.push(['review', review])
        dirty.push(['card', copy], ['progress', copy])
      }
      for (const uid of decks) {
        const deck = this.rows.deck(uid)
        const copy = this.copyUid(uid)
        if (deck) this.rows.setDeckUid(deck.id, copy)
        copies.push([uid, copy])
        dirty.push(['deck', copy])
      }
    })
    return { dirty, copies }
  }

  private keepPlaces(copies: readonly [string, string][]): void {
    const values = this.user.getMap(VALUES)
    for (const [uid, copy] of copies) {
      const place = values.get(PLACE + uid)
      if (place !== undefined && !values.has(PLACE + copy)) values.set(PLACE + copy, place)
    }
  }

  private separateCopies(shared: Loaded, only?: ReadonlySet<string>): void {
    const own = this.separable()
    const before = new Tree(this.rows.decks())
    const folders = this.deckFolders()
    const isInside = (deck: DeckRow | undefined): boolean => deck !== undefined && this.library?.ownerOf(folders[String(before.root(deck).id)] ?? '') === shared.id
    const isMeant = (uid: string): boolean => only === undefined || only.has(uid)
    const allDecks = this.heldTwice(shared, 'decks').filter((uid) => isMeant(uid) && this.rows.deck(uid))
    const allCards = this.heldTwice(shared, 'cards').filter((uid) => this.rows.card(uid) && isMeant(str(this.entries(shared, 'cards').get(uid)?.get('deck'))))
    if (!allDecks.length && !allCards.length) return
    const decks = allDecks.filter((uid) => !isInside(before.uid(uid)))
    const cards = allCards.filter((uid) => !isInside(before.id(this.rows.card(uid)?.deck_id ?? null)))
    const { dirty, copies } = this.renameHere(decks, cards)
    const tree = new Tree(this.rows.decks())
    for (const [kind, uid] of [...dirty]) {
      const deck = kind === 'deck' ? tree.uid(uid) : undefined
      if (!deck) continue
      const all = [deck, ...tree.below(deck)]
      for (const row of all) dirty.push(['deck', row.uid])
      for (const card of this.rows.cardUidsIn(all.map((row) => row.id))) {
        if (this.entries(shared, 'cards').has(card)) this.changed.cards.add(card)
        else dirty.push(['card', card])
      }
    }
    const inside = allDecks.filter((uid) => !decks.includes(uid)).flatMap((uid) => this.rows.deck(uid)?.id ?? [])
    for (const card of this.rows.cardUidsIn(inside)) if (!this.entries(shared, 'cards').has(card)) dirty.push(['card', card])
    this.transact(LOCAL, () => {
      this.keepPlaces(copies)
      const renamed = new Map(copies)
      for (const loaded of own) {
        for (const [kind, field] of [['decks', 'parent'], ['cards', 'deck']] as const) {
          this.each(loaded, kind, (entry) => {
            const copy = renamed.get(str(entry.get(field)))
            if (copy) entry.set(field, copy)
          })
        }
        for (const uid of allDecks) this.entries(loaded, 'decks').delete(uid)
        for (const uid of allCards) this.entries(loaded, 'cards').delete(uid)
      }
    })
    for (const [kind, uid] of dirty) this.rows.markDirty(kind, uid)
    for (const uid of allDecks) this.changed.decks.add(uid)
    for (const uid of allCards) this.changed.cards.add(uid)
  }

  private followCopies(): void {
    const own = this.separable()
    const isOwn = (deck: string): boolean => own.some((loaded) => this.entries(loaded, 'decks').has(deck))
    const copies = new Map([...this.changed.decks].filter((uid) => stemOf(uid) !== uid && isOwn(uid)).map((uid) => [stemOf(uid), uid]))
    if (!copies.size) return
    this.transact(LOCAL, () => {
      for (const loaded of own) {
        this.each(loaded, 'cards', (card, uid) => {
          const deck = str(card.get('deck'))
          const copy = copies.get(stemOf(deck))
          if (!copy || isOwn(deck)) return
          card.set('deck', copy)
          this.changed.cards.add(uid)
        })
      }
    })
  }

  private followMovedCards(): void {
    this.followCopies()
    if (!this.rows.mounts().length) return
    for (const uid of this.changed.cards) {
      const found = this.find('cards', uid)
      const deck = str(found?.entry.get('deck'))
      if (found && !isSharedDoc(found.loaded.id) && !this.entries(found.loaded, 'decks').has(deck) && this.holder(deck) !== null) this.rows.markDirty('card', uid)
    }
    for (const { doc, readOnly } of this.rows.mounts()) if (readOnly === false && this.docs.has(doc)) this.keepDecksOfLeftCards(this.docs.get(doc)!)
    for (const loaded of this.deckDocs()) {
      for (const uid of this.rows.unsent(loaded.id)) {
        if (this.entries(loaded, 'cards').has(uid) || !this.find('cards', uid) || !this.rows.card(uid)) continue
        this.changed.cards.delete(uid)
        this.rows.markDirty('card', uid)
      }
    }
  }

  private keepDecksOfLeftCards(shared: Loaded): void {
    const decks = this.entries(shared, 'decks')
    const gone = shared.doc.getMap(GONE)
    const kept = new Set<string>()
    this.each(shared, 'cards', (card) => {
      const uid = str(card.get('deck'))
      if (!decks.has(uid) && gone.has(DECK_GONE + uid)) kept.add(uid)
    })
    if (!kept.size) return
    this.transact(LOCAL, () => {
      for (const uid of kept) this.setFields(decks, uid, goneDeckFields(gone.get(DECK_GONE + uid)))
    })
    for (const uid of kept) this.changed.decks.add(uid)
    this.each(shared, 'cards', (card, uid) => {
      if (kept.has(str(card.get('deck')))) this.changed.cards.add(uid)
    })
    const twice = [...kept].filter((uid) => this.deckDocs().some((loaded) => !isSharedDoc(loaded.id) && this.entries(loaded, 'decks').has(uid)))
    const tree = new Tree(this.rows.decks())
    const isInside = (uid: string): boolean => {
      const deck = tree.uid(uid)
      return deck !== undefined && this.library?.ownerOf(this.deckFolders()[String(tree.root(deck).id)] ?? '') === shared.id
    }
    const own = twice.filter((uid) => !isInside(uid))
    for (const uid of twice) this.doubled.add(uid)
    if (own.length) this.separateCopies(shared, new Set(own))
    for (const uid of own) this.doubled.delete(uid)
  }

  private dissolve(mount: MountRow): KeptSpace {
    const loaded = this.docs.get(mount.doc)
    let kept: KeptSpace = { path: null, notDownloaded: [] }
    const hadContent = this.hasContent(mount.doc)
    if (loaded) this.keepDecksOfLeftCards(loaded)
    const leftOut = loaded ? this.leftOutOf(loaded) : null
    this.transact(LOCAL, () => {
      this.activity?.forget(mount.doc)
      if (loaded && this.library) kept = this.library.release(mount)
      else this.user.getMap(VALUES).delete(SHARED + mount.doc)
    })
    const heldIn = (kind: 'decks' | 'cards'): string[] => (loaded ? [...this.entries(loaded, kind).keys()] : []).filter((uid) => this.find(kind, uid)?.loaded === loaded)
    const held = { decks: heldIn('decks'), cards: heldIn('cards') }
    this.docs.delete(mount.doc)
    loaded?.doc.destroy()
    this.mediaStale.delete(mount.doc)
    this.unreadDocs.delete(mount.doc)
    for (const key of this.uploaded) if (key.includes(`/${mount.doc}/`)) this.uploaded.delete(key)
    this.rows.dropDoc(mount.doc)
    this.readOwners()
    this.rows.dropMount(mount.doc)
    const isClaimed = (kind: 'decks' | 'cards') => (uid: string): boolean => isSharedDoc(this.find(kind, uid)?.loaded.id)
    const here = held.decks.flatMap((uid) => this.rows.deck(uid)?.id ?? [])
    if (leftOut) here.push(...this.keepLeftOut(leftOut, kept.path))
    const { dirty: renamed, copies } = this.renameHere(
      held.decks.filter((uid) => isClaimed('decks')(uid) && this.rows.deck(uid)),
      held.cards.filter((uid) => isClaimed('cards')(uid) && this.rows.card(uid))
    )
    this.transact(LOCAL, () => this.keepPlaces(copies))
    if (loaded && hadContent) this.holdBack(mount.doc, kept.path ?? '', here)
    for (const [kind, uid] of renamed) this.rows.markDirty(kind, uid)
    for (const uid of held.decks) {
      this.rows.dropName(uid)
      this.rows.dropHome(uid)
    }
    for (const [kind, dirty] of [['decks', 'deck'], ['cards', 'card']] as const) {
      for (const uid of held[kind]) {
        if (this.find(kind, uid)) this.changed[kind].add(uid)
        else {
          this.changed[kind].delete(uid)
          this.rows.markDirty(dirty, uid)
        }
      }
    }
    return kept
  }

  private leftOutOf(loaded: Loaded): LeftOut | null {
    const isElsewhere = (kind: 'decks' | 'cards', uid: string): boolean => {
      const doc = this.find(kind, uid)?.loaded.id
      return doc === undefined || (doc !== loaded.id && isSharedDoc(doc))
    }
    const all = (kind: 'decks' | 'cards'): Map<string, Entry> => {
      const entries = new Map<string, Entry>()
      this.each(loaded, kind, (entry, uid) => entries.set(uid, entry))
      return entries
    }
    const decks = new Map([...all('decks')].filter(([uid]) => isDeckUid(uid) && isElsewhere('decks', uid)))
    const cards = new Map([...all('cards')].filter(([uid, card]) => isElsewhere('cards', uid) || decks.has(str(card.get('deck')))))
    if (!decks.size && !cards.size) return null
    return {
      decks: [...decks].map(([uid, entry]) => ({ uid, parent: strOrNull(entry.get('parent')), fields: this.withImagesHere(loaded, this.fields(entry)) })),
      cards: [...cards].map(([uid, entry]) => ({ uid, deck: str(entry.get('deck')), isElsewhere: isElsewhere('cards', uid), fields: this.withImagesHere(loaded, this.cardFields(entry)) }))
    }
  }

  private keepLeftOut({ decks, cards }: LeftOut, folder: string | null): number[] {
    const copies = new Map<string, number>()
    const waiting = new Map(decks.map((deck) => [deck.uid, deck]))
    const roots: number[] = []
    const copy = (deck: LeftOut['decks'][number]): void => {
      waiting.delete(deck.uid)
      const above = deck.parent === null ? undefined : waiting.get(deck.parent)
      if (above) copy(above)
      const parentId = deck.parent === null ? null : (copies.get(deck.parent) ?? this.rows.deck(deck.parent)?.id ?? null)
      const name = this.rows.deckNamed(parentId, deck.fields.name) ? this.freeName(parentId, deck.fields.name) : deck.fields.name
      const uid = this.copyUid(deck.uid)
      const id = this.rows.insertDeck({ uid, parent_id: parentId, ...deck.fields, name, config: this.ownOptions(deck.uid) ?? '{}' })
      this.rows.markDirty('deck', uid)
      copies.set(deck.uid, id)
      if (parentId === null) roots.push(id)
    }
    while (waiting.size) copy(waiting.values().next().value!)
    for (const card of cards) {
      const deckId = copies.get(card.deck) ?? this.rows.deck(card.deck)?.id
      if (deckId === undefined) continue
      const local = card.isElsewhere ? undefined : this.rows.card(card.uid)
      const uid = local ? card.uid : this.copyUid(card.uid)
      if (local) this.rows.moveCard(local.id, deckId)
      else this.rows.insertCard({ uid, deck_id: deckId, ...card.fields })
      this.rows.markDirty('card', uid)
    }
    if (folder !== null && this.options.library) this.options.library.setSetting('deckFolders', { ...this.deckFolders(), ...Object.fromEntries(roots.map((id) => [id, folder])) })
    return [...copies.values()]
  }

  private holdBack(space: string, name: string, decks: readonly number[]): void {
    const tree = new Tree(this.rows.decks())
    const docs = new Set(decks.flatMap((id) => {
      const deck = tree.id(id)
      return deck ? [deckDocId(tree.root(deck).uid)] : []
    }))
    for (const doc of docs) this.ensure(doc)
    this.transact(LOCAL, () => {
      this.user.getMap(RELEASED).set(space, name)
      for (const doc of docs) this.docs.get(doc)!.doc.getMap(RELEASED).set(space, 1)
    })
  }

  private releaseAgain(): void {
    const user = this.user.getMap(RELEASED)
    this.transact(LOCAL, () => {
      for (const { doc, space, name } of this.rows.released()) {
        if (!user.get(space)) user.set(space, name)
        if (doc !== USER_DOC) this.docs.get(doc)?.doc.getMap(RELEASED).set(space, 1)
      }
    })
    this.releasedStale = true
  }

  private settleReleased(): void {
    if (!this.releasedStale) return
    this.releasedStale = false
    const user = this.user.getMap(RELEASED)
    const nameOf = (space: string): string => str(user.get(space), '')
    const rows = [...this.docs.values()].filter((loaded) => !isSharedDoc(loaded.id)).flatMap((loaded) =>
      [...loaded.doc.getMap(RELEASED).keys()].filter((space) => user.get(space) !== AGREED).map((space) => ({ doc: loaded.id, space, name: nameOf(space) }))
    )
    this.rows.setReleased(rows)
  }

  isHeldBack(doc: string): boolean {
    return this.rows.released().some((row) => row.doc === doc)
  }

  heldBack(): string[] {
    const names = new Map<string, string>()
    for (const { space, name } of this.rows.released()) names.set(space, names.get(space) || name)
    return [...names.values()].map((name) => name || 'Shared space').sort()
  }

  releaseHeldBack(): void {
    if (!this.rows.tracking()) return this.rows.setReleased([])
    this.open()
    this.guarded(() =>
      this.rows.transaction(() => {
        const user = this.user.getMap(RELEASED)
        this.transact(LOCAL, () => {
          for (const { space } of this.rows.released()) user.set(space, AGREED)
        })
        this.releasedStale = true
        this.settleReleased()
      })
    )
  }

  private obstacle(path: string): FolderObstacle | null {
    const { library } = this.options
    if (!this.library || !library?.withFiles()) return { kind: 'files-off' }
    for (const mount of this.mounts()) {
      if (insideOf(mount.path, path) !== null) return { kind: 'inside-shared', path: mount.path }
      if (insideOf(path, mount.path) !== null) return { kind: 'contains-shared', path: mount.path }
    }
    if (!path || library.item(path)?.kind !== 'folder') return { kind: 'error', message: 'This folder is not there any more.' }
    const folders = this.deckFolders()
    const alone = this.rows.decks().find((deck) => {
      const inside = deck.parent_id === null ? insideOf(path, folders[String(deck.id)] ?? '') : null
      return inside !== null && !isPrivateIn(inside) && this.isSharedAlone(deckDocId(deck.uid)) === true
    })
    return alone ? { kind: 'deck-shared', deck: alone.name } : null
  }

  private requireShareable(path: string): void {
    const obstacle = this.obstacle(path)
    if (!obstacle) return
    if (obstacle.kind === 'error') throw new Error(obstacle.message)
    if (obstacle.kind === 'files-off') throw new Error('Sync notes and files on this device to share a space.')
    if (obstacle.kind === 'deck-shared') throw new Error(`The deck ${obstacle.deck} is shared on its own. End that sharing first.`)
    throw new Error(`A shared space cannot be inside another one: ${obstacle.path} is shared.`)
  }

  private async exchangeHere(): Promise<void> {
    try {
      await this.library!.exchange(() => () => Promise.resolve(null), this.targets()[0] ?? DEFAULT_TARGET)
      this.settleHomes()
    } catch (e) {
      this.load()
      throw e
    }
  }

  private async share(path: string): Promise<SharedSpaceMount> {
    this.requireShareable(path)
    if (!this.rows.tracking()) throw new Error(NOT_STARTED)
    this.open()
    await this.loadActivity()
    await this.exchangeHere()
    this.requireShareable(path)
    const folder = this.library!.folderAt(path)
    if (!folder) throw new Error('This folder is not synced yet. Try again in a moment.')
    const doc = `s-${crypto.randomUUID()}`
    this.guarded(() =>
      this.rows.transaction(() => {
        this.writeOwn()
        const { doc: shared } = this.ensure(doc)
        this.transact(LOCAL, () => {
          shared.getMap('space').set('format', DOC_FORMAT)
          this.library!.shareFolder(doc, folder)
          this.library!.absorb()
        })
        for (const deck of this.rows.decks()) if (this.library!.ownerOf(this.deckFolders()[String(deck.id)] ?? '') === doc) this.rows.dropHome(deck.uid)
        this.write([])
      })
    )
    this.isQuiet = true
    try {
      await this.exchangeHere()
    } finally {
      this.isQuiet = false
    }
    return { doc, path: this.library!.pathOf(doc) ?? path }
  }

  private mount(doc: string, name: string): Promise<SharedSpaceMount> {
    return Promise.resolve().then(() => {
      const { library } = this
      if (!library || !isSharedDoc(doc)) throw new Error('This space cannot be opened on this device.')
      if (!this.rows.tracking()) throw new Error(NOT_STARTED)
      this.open()
      const known = this.mounts().find((mount) => mount.doc === doc)
      if (known && !library.isLost(doc)) return known
      const path = this.guarded(() =>
        this.rows.transaction(() => {
          this.writeOwn()
          if (known) return library.remakeFolder(doc, folderName(name))
          this.ensure(doc)
          let made = ''
          this.transact(LOCAL, () => {
            made = library.mountFolder(doc, folderName(name))
          })
          this.noteHomes()
          return made
        })
      )
      return { doc, path }
    })
  }

  private unmount(doc: string): Promise<KeptSpace> {
    return Promise.resolve().then(() => {
      this.open()
      const mount = this.rows.mounts().find((row) => row.doc === doc)
      if (!mount) return { path: null, notDownloaded: [] }
      return this.guarded(() =>
        this.rows.transaction(() => {
          this.writeOwn()
          this.changed = noChanges()
          const kept = this.dissolve(mount)
          this.rows.applying(() => this.apply(this.changed))
          this.write(this.rows.takeDirty())
          this.settleReleased()
          return kept
        })
      )
    })
  }

  libraryChanged(): boolean {
    return this.rows.tracking() && !!this.library?.changedHere()
  }

  libraryStatus(): ReturnType<Library['status']> {
    return this.library?.status() ?? { missing: false, left: [], emptied: [] }
  }

  /**
   * Merges everything a target has of a document, writes what changed into the database and moves the cursor, in
   * one transaction: a cursor saved without the rows would skip those updates after a restart. Whether the database
   * changed.
   */
  private recover(loaded: Loaded, all: Pulled, target: string, cursor: string | null, unread: Set<string>): boolean {
    return this.guarded(() =>
      this.rows.transaction(() => {
        this.changed = noChanges()
        this.from = target
        let applied = true
        try {
          for (let i = 0; i < all.updates.length; i++) {
            if (!this.integrate(loaded.doc, all.updates[i], all.sources?.[i] ?? `an update of ${loaded.id}`)) {
              applied = false
              unread.add(loaded.id)
            }
          }
        } finally {
          this.from = null
        }
        if (needsNewerApp(loaded.doc)) throw new NewerFormat(loaded.id)
        if (applied && all.cursor !== cursor) {
          this.rows.setCursor(target, loaded.id, all.cursor)
          unread.delete(loaded.id)
        }
        const any = this.rows.applying(() => this.apply(this.changed))
        this.write(this.rows.takeDirty())
        this.settleReleased()
        return any
      })
    )
  }

  /** What a target that has `theirs` of a document lacks of it; null when it has everything. */
  private lacking(doc: Y.Doc, theirs: readonly Uint8Array[]): Uint8Array | null {
    if (!theirs.length) return Y.encodeStateAsUpdate(doc)
    const there = new Y.Doc()
    try {
      for (const update of theirs) {
        try {
          Y.applyUpdate(there, unwrapUpdate(update).update)
        } catch {
          // set aside when it was merged here (integrate)
        }
      }
      const update = Y.encodeStateAsUpdate(doc, Y.encodeStateVector(there))
      // the update always carries the deletions; whether it says anything new shows when it is applied
      let news = false
      there.on('update', () => {
        news = true
      })
      Y.applyUpdate(there, update)
      return news ? update : null
    } finally {
      there.destroy()
    }
  }

  /** Merges an update from the target; whether it applied. One that Yjs cannot read is set aside, it would fail every time. */
  private integrate(doc: Y.Doc, logged: Uint8Array, source: string): boolean {
    try {
      this.applyLogged(doc, logged)
      return true
    } catch (e) {
      this.setAside.add(`${source}: ${e instanceof Error ? e.message : String(e)}`)
      return false
    }
  }

  /** Folds long logs into the documents' states. */
  private compact(all: boolean): void {
    for (const loaded of this.docs.values()) {
      if (!all && loaded.logged < LOG_LIMIT) continue
      this.rows.compact(loaded.id, Y.encodeStateAsUpdate(loaded.doc), loaded.lastLog)
      loaded.logged = 0
    }
  }

  /** Forgets a target: should it be set up again, it is read from the start and gets everything that is here. */
  drop(target: string = DEFAULT_TARGET): void {
    this.rows.transaction(() => this.rows.dropTarget(target))
    for (const key of this.uploaded) if (key.startsWith(`${target}/`)) this.uploaded.delete(key)
    for (const key of this.limitedUntil.keys()) if (key.startsWith(`${target}/`)) this.limitedUntil.delete(key)
  }

  /** Gives a target another name, keeping what is known about it. */
  rename(from: string, to: string): void {
    this.rows.transaction(() => this.rows.renameTarget(from, to))
  }

  /** The targets something is known about. */
  targets(): string[] {
    return this.rows.targets()
  }

  /** Ends the sync on this device: the documents go, the data stays. */
  forget(): void {
    this.rows.transaction(() => {
      const released = this.rows.released()
      const ended = this.mounts().map(({ doc, path }) => ({ doc: USER_DOC, space: doc, name: path }))
      this.rows.setReleased([...released.filter((row) => !ended.some((other) => other.doc === row.doc && other.space === row.space)), ...ended])
      for (const { doc } of this.rows.mounts()) this.library?.setPath(doc, null)
      this.rows.forget()
    })
    this.uploaded.clear()
    this.load()
  }

  /** The document of a top-level deck, by the deck's id in the database; null for a subdeck or an unknown deck. */
  deckDoc(deckId: number): string | null {
    const deck = this.rows.deckById(deckId)
    if (!deck || deck.parent_id !== null) return null
    this.open()
    return isSharedDoc(this.holder(deck.uid)) ? null : deckDocId(deck.uid)
  }

  /** The document's whole state, e.g. to replace what a target holds of it; null when there is no such document. */
  state(docId: string): Uint8Array | null {
    this.open()
    const loaded = this.docs.get(docId)
    return loaded ? Y.encodeStateAsUpdate(loaded.doc) : null
  }

  syncedNote(doc: string, uid: string): string | null {
    return this.rows.scoped(doc).files().find((row) => row.uid === uid)?.text ?? null
  }

  keepLive(doc: string, ending: readonly string[]): void {
    if (!this.library || !this.rows.mounts().some((mount) => mount.doc === doc)) return
    this.open()
    this.guarded(() => this.rows.transaction(() => this.transact(LOCAL, () => this.library!.keepLive(doc, ending))))
  }

  /** Whether this device has synced before. */
  started(): boolean {
    return this.rows.tracking()
  }

  // --- images ---

  private async hash(name: string): Promise<string | null> {
    const known = this.hashes.get(name)
    if (known) return known
    const data = await this.media?.read(name)
    if (!data) return null
    const hash = await sha256(data)
    this.hashes.set(name, hash)
    return hash
  }

  /** The image names the document's decks and cards refer to. */
  private referenced(loaded: Loaded): Set<string> {
    if (loaded.id === USER_DOC) return this.library?.images(loaded.doc) ?? new Set()
    const names = new Set<string>(isSharedDoc(loaded.id) ? this.library?.images(loaded.doc) : [])
    this.each(loaded, 'cards', (card) => this.imagesIn(card.toJSON()).forEach((name) => names.add(name)))
    this.each(loaded, 'decks', (deck) => this.imagesIn(deck.toJSON()).forEach((name) => names.add(name)))
    return names
  }

  private imagesIn(fields: Record<string, unknown>): string[] {
    const cover = strOrNull(fields.cover)
    return [...imageRefs(str(fields.front)), ...imageRefs(str(fields.back)), ...(cover ? [cover] : []), ...this.layoutImages(storedLayout(strOrNull(fields.dashboard)))]
  }

  private renamedIn<T extends object>(fields: T, renamed: ReadonlyMap<string, string>): T {
    if (!renamed.size) return fields
    const next = { ...fields } as Record<string, unknown>
    for (const field of ['front', 'back']) if (typeof next[field] === 'string') next[field] = renameMediaRefs(next[field], renamed)
    if (typeof next.cover === 'string') next.cover = renamed.get(next.cover) ?? next.cover
    if (typeof next.dashboard === 'string') next.dashboard = this.renamedLayout(next.dashboard, renamed)
    return next as T
  }

  private withNamesThere(doc: string, fields: Fields): Fields {
    return this.renamedIn(fields, this.namesThere(doc))
  }

  private namesThere(doc: string): Map<string, string> {
    return new Map([...this.rows.images(doc, false)].map((name) => [missingName(name), name]))
  }

  private withImagesHere<T extends object>(loaded: Loaded | undefined, fields: T): T {
    return this.renamedIn(fields, this.hiddenImages(loaded, new Set(this.imagesIn(fields as Record<string, unknown>))))
  }

  private hiddenImages(loaded: Loaded | undefined, names: ReadonlySet<string>): Map<string, string> {
    if (!this.media || !loaded || loaded.id === USER_DOC || !names.size) return new Map()
    const known = loaded.doc.getMap('media')
    const own = this.rows.images(loaded.id, true)
    const hidden = this.rows.images(loaded.id, false)
    const missing = [...names].filter((name) => !isHash(known.get(name)) && !own.has(name) && (hidden.has(name) || this.media!.has(name)))
    for (const name of missing) if (!hidden.has(name)) this.rows.noteImage(loaded.id, name, false)
    return new Map(missing.map((name) => [name, missingName(name)]))
  }

  private noteOwnImages(doc: string, kind: 'decks' | 'cards', uid: string, fields: Fields): void {
    const names = this.media ? this.imagesIn(fields) : []
    if (!names.length) return
    const there = this.entries(this.docs.get(doc)!, kind).get(uid)
    const prior = there instanceof Y.Map ? { loaded: this.docs.get(doc)!, entry: there } : this.find(kind, uid)
    const before = new Set(prior ? this.imagesIn(prior.entry.toJSON()) : [])
    const own = prior && this.rows.images(prior.loaded.id, true)
    for (const name of names) {
      const isKnown = before.has(name)
      if (!isKnown || (prior!.loaded.id !== doc && (own!.has(name) || isHash(prior!.loaded.doc.getMap('media').get(name))))) this.rows.noteImage(doc, name, true)
    }
  }

  private noteRepaired(loaded: Loaded, uid: string): void {
    if (isSharedDoc(loaded.id)) this.repaired.add(uid)
  }

  /** Points the document's cards, deck covers and dashboards here at the images' new names; the triggers note it as an edit. */
  private pointAt(loaded: Loaded, renamed: ReadonlyMap<string, string>): void {
    if (loaded.id === USER_DOC || isSharedDoc(loaded.id)) this.library?.renameImages(loaded.id, renamed)
    if (loaded.id === USER_DOC) return
    this.rows.transaction(() => {
      for (const uid of this.entries(loaded, 'cards').keys()) {
        const card = this.find('cards', uid)?.loaded === loaded ? this.rows.card(uid) : undefined
        if (!card) continue
        const front = renameMediaRefs(card.front, renamed)
        const back = renameMediaRefs(card.back, renamed)
        if (front === card.front && back === card.back) continue
        this.noteRepaired(loaded, uid)
        this.rows.updateCard(card.id, { ...card, front, back })
      }
      for (const uid of this.entries(loaded, 'decks').keys()) {
        const deck = this.find('decks', uid)?.loaded === loaded ? this.rows.deck(uid) : undefined
        if (!deck) continue
        const cover = (deck.cover && renamed.get(deck.cover)) || deck.cover
        const dashboard = this.renamedLayout(deck.dashboard, renamed)
        if (cover === deck.cover && dashboard === deck.dashboard) continue
        this.noteRepaired(loaded, uid)
        this.rows.updateDeck({ ...deck, cover, dashboard })
      }
    })
  }

  private renamedLayout(dashboard: string | null, renamed: ReadonlyMap<string, string>): string | null {
    if (!dashboard) return dashboard
    let layout: unknown
    try {
      layout = JSON.parse(dashboard)
    } catch {
      return dashboard
    }
    const next = JSON.stringify(this.renameLayoutImages(layout, renamed))
    return next === JSON.stringify(layout) ? dashboard : next
  }

  /** Notes in each changed document which image (by its content's hash) its names stand for. */
  private async registerMedia(): Promise<void> {
    if (!this.media) return
    // also for transferMedia, which runs after this
    await this.media.refresh?.()
    for (const id of [...this.mediaStale]) {
      const loaded = this.docs.get(id)
      this.mediaStale.delete(id)
      if (!loaded) continue
      const known = loaded.doc.getMap('media')
      const add: [string, string][] = []
      const own = this.rows.images(id, true)
      for (const name of this.referenced(loaded)) {
        if (id !== USER_DOC && !own.has(name)) continue
        if (isHash(known.get(name)) || !this.media.has(name)) continue
        const hash = await this.hash(name)
        if (hash) add.push([name, hash])
      }
      if (add.length) loaded.doc.transact(() => add.forEach(([name, hash]) => known.set(name, hash)), LOCAL)
      this.mediaStale.delete(id)
    }
  }

  /**
   * Sends the images the target lacks and fetches the ones missing here; whether any arrived. An image whose name
   * another image has here is kept under a name with its hash, and the document's cards and decks here are pointed
   * at that name; the change reaches the other devices like an edit.
   */
  private async transferMedia(transport: SyncTransport, target: string): Promise<boolean> {
    if (!this.media) {
      this.mediaWaiting = false
      return false
    }
    const media = this.media
    let fetched = false
    let waiting = false
    for (const loaded of [...this.deckDocs(), this.ensure(USER_DOC)]) {
      const known = imagesOf(loaded.doc)
      const send: [string, string][] = []
      const fetch: { name: string; as: string; hash: string }[] = []
      const renamed = new Map<string, string>()
      const missing = this.rows.images(loaded.id, false)
      const referenced = known.length ? this.referenced(loaded) : new Set<string>()
      // the server was found to hold other bytes under this image's id: the own copy goes again, under a new id
      const corrupt = (hash: string): boolean => transport instanceof ServerTransport && transport.corrupt(loaded.id, hash)
      for (const [name, hash] of known) {
        if (!referenced.has(name)) continue
        if (!this.media.has(name)) fetch.push({ name, as: name, hash })
        else if ((await this.hash(name)) === hash) {
          if (!this.uploaded.has(`${target}/${loaded.id}/${hash}`) || corrupt(hash)) send.push([name, hash])
        } else {
          const as = clashFreeName(name, hash)
          if (this.media.has(as) && (await this.hash(as)) === hash) renamed.set(name, as)
          else if (!this.media.has(as)) fetch.push({ name, as, hash })
        }
      }
      if (send.length || fetch.length) {
        const wanted = [...send.map(([, hash]) => hash), ...fetch.map((f) => f.hash)]
        const there = await transport.hasMedia(loaded.id, wanted)
        const has = new Map(wanted.map((hash, i) => [hash, there[i]]))
        const writable = transport.canWrite?.(loaded.id) ?? true
        if (transport.expect) {
          const sizeOf = media.size?.bind(media)
          transport.expect('images-out', loaded.id, writable ? send.filter(([, hash]) => !has.get(hash) || corrupt(hash)).map(([name, hash]) => ({ id: hash, size: sizeOf?.(name) ?? null })) : [])
          transport.expect('images-in', loaded.id, fetch.filter(({ hash }) => has.get(hash)).map(({ hash }) => ({ id: hash, size: null })))
        }
        await eachOf(send, transport.atOnce ?? 1, async ([name, hash]) => {
          if (!has.get(hash) || corrupt(hash)) {
            if (!writable) return
            await transport.putMedia(loaded.id, hash, (await media.read(name))!)
            has.set(hash, true)
          }
          this.uploaded.add(`${target}/${loaded.id}/${hash}`)
        })
        await eachOf(fetch, transport.atOnce ?? 1, async ({ name, as, hash }) => {
          const data = has.get(hash) ? await transport.getMedia(loaded.id, hash) : null
          if (!data || (await sha256(data)) !== hash) {
            waiting = true
            return
          }
          await media.write(as, data)
          this.hashes.set(as, hash)
          this.uploaded.add(`${target}/${loaded.id}/${hash}`)
          if (as !== name) renamed.set(name, as)
          fetched = true
        })
      }
      transport.expect?.('images-out', loaded.id, [])
      transport.expect?.('images-in', loaded.id, [])
      for (const [name] of known) {
        const as = renamed.get(name) ?? name
        if (!missing.has(name) || !this.media.has(as)) continue
        renamed.set(missingName(name), as)
        this.rows.forgetImage(loaded.id, name)
      }
      if (renamed.size) {
        this.pointAt(loaded, renamed)
        fetched = true
      }
    }
    this.mediaWaiting = waiting
    return fetched
  }

  /**
   * Re-uploads the images the document's decks and cards refer to, under the document's current key — after a rekey
   * the target then holds them under the new key's ids — and returns their hashes, so the caller can delete the ids
   * they had under the older keys on a target that can (feature `media-delete`). An image not on this device is
   * fetched from the target first, under any of the document's keys.
   */
  async rekeyMedia(transport: SyncTransport, target: string, doc: string): Promise<string[]> {
    this.open()
    const loaded = this.docs.get(doc)
    if (!loaded) return []
    const { media } = this
    await this.registerMedia()
    const known = imagesOf(loaded.doc)
    const referenced = this.referenced(loaded)
    const hashes: string[] = []
    for (const [name, hash] of media ? known : []) {
      if (!referenced.has(name)) continue
      let data = media?.has(name) && (await this.hash(name)) === hash ? await media.read(name) : null
      if (!data) {
        const fetched = await transport.getMedia(doc, hash)
        if (!fetched || (await sha256(fetched)) !== hash) continue
        data = fetched
      }
      await transport.putMedia(doc, hash, data)
      this.uploaded.add(`${target}/${doc}/${hash}`)
      hashes.push(hash)
    }
    if (!isSharedDoc(doc) || !this.library) return hashes
    for (const hash of new Set(this.library.fileHashes(doc))) {
      const here = this.library.readFile(doc, hash)
      const data = here && (await sha256(here)) === hash ? here : await transport.getMedia(doc, hash)
      if (!data || (await sha256(data)) !== hash) continue
      await transport.putMedia(doc, hash, data)
      this.uploaded.add(`${target}/${doc}/${hash}`)
      hashes.push(hash)
    }
    return hashes
  }
}
