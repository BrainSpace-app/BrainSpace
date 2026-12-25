import type { Store } from '../main/db'
import type { SqliteDatabase } from '../main/sqlite'
import { readVersion, type Version } from './libraryTree'

// The sync's view of the database: rows by uid, the changes the triggers noted, and the stored Yjs documents
// (see `Store.migrateSync` for the tables).

export type DirtyKind = 'deck' | 'card' | 'progress' | 'review'

export interface DeckRow {
  id: number
  uid: string
  parent_id: number | null
  name: string
  config: string
  created_at: number
  icon: string | null
  cover: string | null
  description: string
  dashboard: string | null
}

export interface CardRow {
  id: number
  uid: string
  deck_id: number
  front: string
  back: string
  tags: string
  /** JSON array of the card's variants, or null. */
  variants: string | null
  created_at: number
  state: string
  due: number
  reps: number
  last_review: number | null
  suspended: number
  bookmarked: number
  /** The uid of the review a reset came after, or null. */
  reset_uid: string | null
  /** When the card was last reset, or null. */
  reset_at: number | null
}

export interface ReviewRow {
  uid: string
  card_uid: string
  rating: number
  reviewed_at: number
  state_before: string
  state_after: string
  due: number
  prev_due: number | null
  prev_last_review: number | null
  taken_ms: number
  imported: number
  leech_tagged: number
  leech_suspended: number
}

export interface StoredDoc {
  docId: string
  state: Uint8Array
  /** The updates since `state`, oldest first. */
  log: { id: number; data: Uint8Array }[]
}

/** What a target has not got of a document: updates, or (`whole`) the document as it is. */
export interface Pending {
  whole: boolean
  /** The last log entry the updates include. */
  lastId: number
  /** The log entries, oldest first. */
  updates: { id: number; data: Uint8Array }[]
}

const DECK = `id, uid, parent_id, name, config, created_at, icon, cover, description, dashboard`
const CARD = `c.id, c.uid, c.deck_id, c.front, c.back, c.tags, c.variants, c.created_at, c.state, c.due, c.reps, c.last_review, c.suspended, c.bookmarked, c.reset_at,
  (SELECT r.uid FROM revlog r WHERE r.id = c.reset_after_review_id) AS reset_uid`
const REVIEW = `r.uid, c.uid AS card_uid, r.rating, r.reviewed_at, r.state_before, r.state_after, r.due, r.prev_due, r.prev_last_review,
  r.taken_ms, r.imported, r.leech_tagged, r.leech_suspended`

export const KEEP_RELEASED = `
  INSERT OR IGNORE INTO sync_released (doc_id, space) SELECT 'user', doc_id FROM sync_mounts;
  INSERT OR IGNORE INTO sync_released (doc_id, space) SELECT 'd-' || uid, doc_id FROM sync_owners WHERE kind = 'decks' AND doc_id IN (SELECT doc_id FROM sync_mounts);`

export interface ReleasedRow {
  doc: string
  space: string
  name: string
}

export interface FileRow {
  uid: string
  path: string
  kind: 'folder' | 'note' | 'file'
  fileId: string
  modified: number
  size: number
  text: string | null
  hash: string | null
  kept: boolean
  sentTo: string[] | null
  version: Version
  base: string | null
}

const PUT_FILE = `INSERT OR REPLACE INTO sync_files (scope, uid, path, kind, file_id, modified, size, text, hash, kept, sent_to, version, base) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
const fileColumns = (row: FileRow): (string | number | null)[] => [
  row.uid,
  row.path,
  row.kind,
  row.fileId,
  row.modified,
  row.size,
  row.text,
  row.hash,
  row.kept ? 1 : 0,
  row.sentTo && JSON.stringify(row.sentTo),
  JSON.stringify(row.version),
  row.base
]

export interface MountRow {
  doc: string
  uid: string
  fileId: string
  readOnly: boolean | null
  joined: boolean
  fresh: boolean
}

export const USER_SCOPE = 'user'

const bytes = (value: unknown): Uint8Array => new Uint8Array(value as ArrayBufferLike)

export class SyncRows {
  private readonly db: SqliteDatabase

  constructor(private readonly store: Store) {
    this.db = store.connection()
  }

  transaction<R>(fn: () => R): R {
    return this.store.transaction(fn)
  }

  /** Runs `fn` inside a transaction so that what it wrote is undone when it throws; the error is passed on. */
  attempt(fn: () => void): void {
    this.db.exec(`SAVEPOINT sync_entry`)
    try {
      fn()
    } catch (e) {
      this.db.exec(`ROLLBACK TO sync_entry`)
      throw e
    } finally {
      this.db.exec(`RELEASE sync_entry`)
    }
  }

  // --- what changed here ---

  tracking(): boolean {
    return (this.db.prepare(`SELECT tracking FROM sync_state`).get() as { tracking: number }).tracking === 1
  }

  setTracking(on: boolean): void {
    this.db.prepare(`UPDATE sync_state SET tracking = ?`).run(on ? 1 : 0)
  }

  /** Runs `fn` without the triggers noting what it changes: it writes what other devices did. */
  applying<R>(fn: () => R): R {
    this.db.exec(`UPDATE sync_state SET applying = 1`)
    try {
      return fn()
    } finally {
      this.db.exec(`UPDATE sync_state SET applying = 0`)
    }
  }

  /** The noted changes; they are forgotten with this. */
  takeDirty(): { kind: DirtyKind; uid: string }[] {
    const rows = this.db.prepare(`SELECT kind, uid FROM sync_dirty`).all() as { kind: DirtyKind; uid: string }[]
    if (rows.length) this.db.exec(`DELETE FROM sync_dirty`)
    return rows
  }

  hasDirty(): boolean {
    return this.db.prepare(`SELECT 1 FROM sync_dirty LIMIT 1`).get() !== undefined
  }

  markDirty(kind: DirtyKind, uid: string): void {
    this.db.prepare(`INSERT OR IGNORE INTO sync_dirty (kind, uid) VALUES (?, ?)`).run(kind, uid)
  }

  /** Every row as a change, for the first sync. */
  everything(): { kind: DirtyKind; uid: string }[] {
    const uids = (table: string): string[] => (this.db.prepare(`SELECT uid FROM ${table} ORDER BY id`).all() as { uid: string }[]).map((r) => r.uid)
    const cards = uids('cards')
    return [
      ...uids('decks').map((uid) => ({ kind: 'deck' as const, uid })),
      ...cards.map((uid) => ({ kind: 'card' as const, uid })),
      ...uids('revlog').map((uid) => ({ kind: 'review' as const, uid })),
      ...cards.map((uid) => ({ kind: 'progress' as const, uid }))
    ]
  }

  // --- decks ---

  decks(): DeckRow[] {
    return this.db.prepare(`SELECT ${DECK} FROM decks ORDER BY id`).all() as DeckRow[]
  }

  deck(uid: string): DeckRow | undefined {
    return this.db.prepare(`SELECT ${DECK} FROM decks WHERE uid = ?`).get(uid) as DeckRow | undefined
  }

  deckById(id: number): DeckRow | undefined {
    return this.db.prepare(`SELECT ${DECK} FROM decks WHERE id = ?`).get(id) as DeckRow | undefined
  }

  deckNamed(parentId: number | null, name: string): DeckRow | undefined {
    return this.db.prepare(`SELECT ${DECK} FROM decks WHERE IFNULL(parent_id, 0) = ? AND name = ?`).get(parentId ?? 0, name) as DeckRow | undefined
  }

  childDecks(id: number): DeckRow[] {
    return this.db.prepare(`SELECT ${DECK} FROM decks WHERE parent_id = ?`).all(id) as DeckRow[]
  }

  firstDeck(): DeckRow | undefined {
    return this.db.prepare(`SELECT ${DECK} FROM decks ORDER BY id LIMIT 1`).get() as DeckRow | undefined
  }

  /** Whether nothing was ever put into or set on the deck, like the Default deck of a new installation. */
  untouched(deck: DeckRow): boolean {
    if (deck.config !== '{}' || deck.icon || deck.cover || deck.description || deck.dashboard) return false
    const used = this.db
      .prepare(`SELECT EXISTS (SELECT 1 FROM cards WHERE deck_id = ?) OR EXISTS (SELECT 1 FROM decks WHERE parent_id = ?) AS used`)
      .get(deck.id, deck.id) as { used: number }
    return used.used === 0
  }

  insertDeck(d: Omit<DeckRow, 'id'>): number {
    const { lastInsertRowid } = this.db
      .prepare(`INSERT INTO decks (uid, parent_id, name, config, created_at, icon, cover, description, dashboard) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(d.uid, d.parent_id, d.name, d.config, d.created_at, d.icon, d.cover, d.description, d.dashboard)
    return Number(lastInsertRowid)
  }

  updateDeck(d: DeckRow): void {
    this.db
      .prepare(`UPDATE decks SET parent_id = ?, name = ?, config = ?, created_at = ?, icon = ?, cover = ?, description = ?, dashboard = ? WHERE id = ?`)
      .run(d.parent_id, d.name, d.config, d.created_at, d.icon, d.cover, d.description, d.dashboard, d.id)
  }

  /** Deletes the deck alone: its cards and subdecks must be gone or moved before. */
  deleteDeck(id: number): void {
    this.db.prepare(`DELETE FROM decks WHERE id = ?`).run(id)
  }

  deckCount(): number {
    return (this.db.prepare(`SELECT COUNT(*) AS n FROM decks`).get() as { n: number }).n
  }

  // --- cards ---

  card(uid: string): CardRow | undefined {
    return this.db.prepare(`SELECT ${CARD} FROM cards c WHERE c.uid = ?`).get(uid) as CardRow | undefined
  }

  cardsIn(deckId: number): CardRow[] {
    return this.db.prepare(`SELECT ${CARD} FROM cards c WHERE c.deck_id = ?`).all(deckId) as CardRow[]
  }

  cardUidsIn(deckIds: readonly number[]): string[] {
    const rows = this.db.prepare(`SELECT uid FROM cards WHERE deck_id IN (SELECT value FROM json_each(?))`).all(JSON.stringify(deckIds)) as { uid: string }[]
    return rows.map((r) => r.uid)
  }

  /** A new card as another device made it; its schedule follows with its progress. */
  insertCard(c: { uid: string; deck_id: number; front: string; back: string; tags: string; variants: string | null; created_at: number }): number {
    const { n } = this.db.prepare(`SELECT COUNT(*) AS n FROM cards`).get() as { n: number }
    const { lastInsertRowid } = this.db
      .prepare(`INSERT INTO cards (uid, deck_id, front, back, tags, variants, state, due, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(c.uid, c.deck_id, c.front, c.back, c.tags, c.variants, JSON.stringify({ kind: 'new', position: n }), c.created_at, c.created_at)
    return Number(lastInsertRowid)
  }

  updateCard(id: number, c: { deck_id: number; front: string; back: string; tags: string; variants: string | null; created_at: number }): void {
    this.db
      .prepare(`UPDATE cards SET deck_id = ?, front = ?, back = ?, tags = ?, variants = ?, created_at = ? WHERE id = ?`)
      .run(c.deck_id, c.front, c.back, c.tags, c.variants, c.created_at, id)
  }

  moveCard(id: number, deckId: number): void {
    this.db.prepare(`UPDATE cards SET deck_id = ? WHERE id = ?`).run(deckId, id)
  }

  /** Deletes the card and, with it, its reviews. */
  deleteCard(id: number): void {
    this.db.prepare(`DELETE FROM cards WHERE id = ?`).run(id)
  }

  /**
   * `reset_at` null: from a device that does not send it, so the time of the review the reset came after.
   * `bookmarked` null: from a device that does not send it, so the card keeps its bookmark.
   */
  setProgress(id: number, p: { state: string; due: number; reps: number; last_review: number | null; suspended: number; bookmarked: number | null; reset_uid: string | null; reset_at: number | null }): void {
    this.db
      .prepare(
        `UPDATE cards SET state = ?, due = ?, reps = ?, last_review = ?, suspended = ?, bookmarked = COALESCE(?, bookmarked),
           reset_after_review_id = IFNULL((SELECT id FROM revlog WHERE uid = ?), 0),
           reset_at = COALESCE(?, (SELECT reviewed_at FROM revlog WHERE uid = ?)) WHERE id = ?`
      )
      .run(p.state, p.due, p.reps, p.last_review, p.suspended, p.bookmarked, p.reset_uid, p.reset_at, p.reset_uid, id)
  }

  // --- reviews ---

  review(uid: string): ReviewRow | undefined {
    return this.db.prepare(`SELECT ${REVIEW} FROM revlog r JOIN cards c ON c.id = r.card_id WHERE r.uid = ?`).get(uid) as ReviewRow | undefined
  }

  reviewUidsOf(cardId: number): string[] {
    return (this.db.prepare(`SELECT uid FROM revlog WHERE card_id = ?`).all(cardId) as { uid: string }[]).map((r) => r.uid)
  }

  insertReview(cardId: number, r: ReviewRow): void {
    this.db
      .prepare(
        `INSERT INTO revlog (uid, card_id, rating, reviewed_at, state_before, state_after, due, prev_due, prev_last_review, taken_ms, imported, leech_tagged, leech_suspended)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(r.uid, cardId, r.rating, r.reviewed_at, r.state_before, r.state_after, r.due, r.prev_due, r.prev_last_review, r.taken_ms, r.imported, r.leech_tagged, r.leech_suspended)
  }

  deleteReview(uid: string): void {
    this.db.prepare(`DELETE FROM revlog WHERE uid = ?`).run(uid)
  }

  // --- the library ---

  scoped(scope: string): ScopedRows {
    return new ScopedRows(this, this.db, scope)
  }

  dropScope(scope: string): void {
    for (const table of ['sync_files', 'sync_values', 'sync_roots']) this.db.prepare(`DELETE FROM ${table} WHERE scope = ?`).run(scope)
  }

  mounts(): MountRow[] {
    const rows = this.db.prepare(`SELECT doc_id AS doc, uid, file_id AS fileId, read_only AS readOnly, joined, fresh FROM sync_mounts ORDER BY doc_id`).all() as (Pick<MountRow, 'doc' | 'uid' | 'fileId'> & Record<'joined' | 'fresh', number> & { readOnly: number | null })[]
    return rows.map((row) => ({ ...row, readOnly: row.readOnly === null ? null : row.readOnly === 1, joined: row.joined === 1, fresh: row.fresh === 1 }))
  }

  setMount(m: MountRow): void {
    this.db
      .prepare(`INSERT OR REPLACE INTO sync_mounts (doc_id, uid, file_id, read_only, joined, fresh) VALUES (?, ?, ?, ?, ?, ?)`)
      .run(m.doc, m.uid, m.fileId, m.readOnly === null ? null : m.readOnly ? 1 : 0, m.joined ? 1 : 0, m.fresh ? 1 : 0)
  }

  dropMount(doc: string): void {
    this.db.prepare(`DELETE FROM sync_mounts WHERE doc_id = ?`).run(doc)
    this.dropScope(doc)
  }

  nameThere(uid: string, here: string): string {
    const row = this.db.prepare(`SELECT there FROM sync_names WHERE uid = ? AND here = ?`).get(uid, here) as { there: string } | undefined
    return row?.there ?? here
  }

  nameHere(uid: string, there: string): string {
    const row = this.db.prepare(`SELECT here FROM sync_names WHERE uid = ? AND there = ?`).get(uid, there) as { here: string } | undefined
    return row?.here ?? there
  }

  setName(uid: string, here: string, there: string): void {
    if (here === there) this.db.prepare(`DELETE FROM sync_names WHERE uid = ?`).run(uid)
    else this.db.prepare(`INSERT OR REPLACE INTO sync_names (uid, here, there) VALUES (?, ?, ?)`).run(uid, here, there)
  }

  dropName(uid: string): void {
    this.db.prepare(`DELETE FROM sync_names WHERE uid = ?`).run(uid)
  }

  homes(): Map<string, string> {
    return new Map((this.db.prepare(`SELECT uid, folder FROM sync_homes`).all() as { uid: string; folder: string }[]).map((row) => [row.uid, row.folder]))
  }

  setHome(uid: string, folder: string): void {
    this.db.prepare(`INSERT OR REPLACE INTO sync_homes (uid, folder) VALUES (?, ?)`).run(uid, folder)
  }

  dropHome(uid: string): void {
    this.db.prepare(`DELETE FROM sync_homes WHERE uid = ?`).run(uid)
  }

  released(): ReleasedRow[] {
    return this.db.prepare(`SELECT doc_id AS doc, space, name FROM sync_released ORDER BY space, doc_id`).all() as ReleasedRow[]
  }

  setReleased(rows: readonly ReleasedRow[]): void {
    this.db.prepare(`DELETE FROM sync_released`).run()
    for (const { doc, space, name } of rows) this.db.prepare(`INSERT INTO sync_released (doc_id, space, name) VALUES (?, ?, ?)`).run(doc, space, name)
  }

  owners(): Map<string, string> {
    const rows = this.db.prepare(`SELECT kind, uid, doc_id FROM sync_owners`).all() as { kind: string; uid: string; doc_id: string }[]
    return new Map(rows.map((row) => [`${row.kind}/${row.uid}`, row.doc_id]))
  }

  setOwner(kind: 'decks' | 'cards', uid: string, doc: string | null): void {
    if (doc === null) this.db.prepare(`DELETE FROM sync_owners WHERE kind = ? AND uid = ?`).run(kind, uid)
    else this.db.prepare(`INSERT OR REPLACE INTO sync_owners (kind, uid, doc_id) VALUES (?, ?, ?)`).run(kind, uid, doc)
  }

  ownerOfDeck(uid: string): string | null {
    const row = this.db.prepare(`SELECT doc_id FROM sync_owners WHERE kind = 'decks' AND uid = ?`).get(uid) as { doc_id: string } | undefined
    return row?.doc_id ?? null
  }

  setDeckUid(id: number, uid: string): void {
    this.db.prepare(`UPDATE decks SET uid = ? WHERE id = ?`).run(uid, id)
  }

  setCardUid(id: number, uid: string): string[] {
    const suffix = /-c\d+$/.exec(uid)?.[0] ?? `-${uid}`
    this.db.prepare(`UPDATE revlog SET uid = uid || ? WHERE card_id = ?`).run(suffix, id)
    this.db.prepare(`UPDATE cards SET uid = ? WHERE id = ?`).run(uid, id)
    return this.reviewUidsOf(id)
  }

  dropDoc(docId: string): void {
    for (const table of ['sync_log', 'sync_docs', 'sync_cursors', 'sync_sent', 'sync_unsent', 'sync_images', 'sync_owners']) this.db.prepare(`DELETE FROM ${table} WHERE doc_id = ?`).run(docId)
  }

  isSent(docId: string, target: string): boolean {
    return this.db.prepare(`SELECT 1 FROM sync_sent WHERE target = ? AND doc_id = ?`).get(target, docId) !== undefined && !this.pendingDocs(target).includes(docId)
  }

  sharedDocs(): string[] {
    return (this.db.prepare(`SELECT doc_id FROM sync_docs WHERE substr(doc_id, 1, 2) = 's-' ORDER BY doc_id`).all() as { doc_id: string }[]).map((row) => row.doc_id)
  }

  images(docId: string, own: boolean): Set<string> {
    const rows = this.db.prepare(`SELECT name FROM sync_images WHERE doc_id = ? AND own = ?`).all(docId, own ? 1 : 0) as { name: string }[]
    return new Set(rows.map((row) => row.name))
  }

  noteImage(docId: string, name: string, own: boolean): void {
    this.db.prepare(`INSERT OR REPLACE INTO sync_images (doc_id, name, own) VALUES (?, ?, ?)`).run(docId, name, own ? 1 : 0)
  }

  forgetImage(docId: string, name: string): void {
    this.db.prepare(`DELETE FROM sync_images WHERE doc_id = ? AND name = ?`).run(docId, name)
  }

  // --- the stored documents ---

  docs(): StoredDoc[] {
    const docs = this.db.prepare(`SELECT doc_id AS docId, state FROM sync_docs ORDER BY doc_id`).all() as { docId: string; state: unknown }[]
    const log = this.db.prepare(`SELECT id, data FROM sync_log WHERE doc_id = ? ORDER BY id`)
    return docs.map((d) => ({
      docId: d.docId,
      state: bytes(d.state),
      log: (log.all(d.docId) as { id: number; data: unknown }[]).map((l) => ({ id: l.id, data: bytes(l.data) }))
    }))
  }

  createDoc(docId: string, state: Uint8Array): void {
    this.db.prepare(`INSERT OR IGNORE INTO sync_docs (doc_id, state) VALUES (?, ?)`).run(docId, state)
  }

  /** Adds an update to the document's log: one made here (`source` null), or one that came from a target. Returns the entry's id. */
  logUpdate(docId: string, data: Uint8Array, source: string | null): number {
    return Number(this.db.prepare(`INSERT INTO sync_log (doc_id, data, source) VALUES (?, ?, ?)`).run(docId, data, source).lastInsertRowid)
  }

  /** The id of the newest log entry there ever was. */
  lastLogId(): number {
    const row = this.db.prepare(`SELECT seq FROM sqlite_sequence WHERE name = 'sync_log'`).get() as { seq: number } | undefined
    return row?.seq ?? 0
  }

  /** Replaces the state by one that holds the log entries up to `lastId`, and drops those that no target waits for. */
  compact(docId: string, state: Uint8Array, lastId: number): void {
    this.db.prepare(`UPDATE sync_docs SET state = ? WHERE doc_id = ?`).run(state, docId)
    this.db
      .prepare(
        `DELETE FROM sync_log WHERE doc_id = ? AND id <= ? AND NOT EXISTS (
           SELECT 1 FROM sync_sent s WHERE s.doc_id = sync_log.doc_id AND sync_log.id > s.last_id AND sync_log.source IS NOT s.target)`
      )
      .run(docId, lastId)
  }

  // --- the targets ---

  /** How far the target has been read, by document; without loading the documents. */
  cursors(target: string): Map<string, string | null> {
    const rows = this.db.prepare(`SELECT doc_id, cursor FROM sync_cursors WHERE target = ?`).all(target) as { doc_id: string; cursor: string | null }[]
    return new Map(rows.map((r) => [r.doc_id, r.cursor]))
  }

  setCursor(target: string, docId: string, cursor: string | null): void {
    this.db.prepare(`INSERT INTO sync_cursors (target, doc_id, cursor) VALUES (?, ?, ?) ON CONFLICT (target, doc_id) DO UPDATE SET cursor = excluded.cursor`).run(target, docId, cursor)
  }

  /** The target has the document up to the log entry `lastId`. */
  setSent(target: string, docId: string, lastId: number): void {
    this.db
      .prepare(`INSERT INTO sync_sent (target, doc_id, last_id) VALUES (?, ?, ?) ON CONFLICT (target, doc_id) DO UPDATE SET last_id = MAX(last_id, excluded.last_id)`)
      .run(target, docId, lastId)
  }

  /** The documents of which the target has not got everything; without their data. */
  pendingDocs(target: string): string[] {
    const rows = this.db
      .prepare(
        `SELECT d.doc_id FROM sync_docs d LEFT JOIN sync_sent s ON s.doc_id = d.doc_id AND s.target = ?
         WHERE s.doc_id IS NULL OR EXISTS (SELECT 1 FROM sync_log l WHERE l.doc_id = d.doc_id AND l.id > s.last_id AND l.source IS NOT s.target)`
      )
      .all(target) as { doc_id: string }[]
    return rows.map((r) => r.doc_id)
  }

  newDocs(target: string): string[] {
    return (this.db.prepare(`SELECT doc_id FROM sync_docs WHERE doc_id NOT IN (SELECT doc_id FROM sync_sent WHERE target = ?)`).all(target) as { doc_id: string }[]).map((row) => row.doc_id)
  }

  /** What the target has not got, by document: the updates since, or all of a document it never got from here. */
  pending(target: string): Map<string, Pending> {
    const out = new Map<string, Pending>()
    const whole = this.db
      .prepare(`SELECT doc_id FROM sync_docs WHERE doc_id NOT IN (SELECT doc_id FROM sync_sent WHERE target = ?) ORDER BY doc_id`)
      .all(target) as { doc_id: string }[]
    for (const row of whole) out.set(row.doc_id, { whole: true, lastId: 0, updates: [] })
    const rows = this.db
      .prepare(
        `SELECT l.id, l.doc_id, l.data FROM sync_log l JOIN sync_sent s ON s.doc_id = l.doc_id AND s.target = ?
         WHERE l.id > s.last_id AND l.source IS NOT s.target ORDER BY l.id`
      )
      .all(target) as { id: number; doc_id: string; data: unknown }[]
    for (const row of rows) {
      const entry = out.get(row.doc_id) ?? { whole: false, lastId: 0, updates: [] }
      entry.lastId = row.id
      entry.updates.push({ id: row.id, data: bytes(row.data) })
      out.set(row.doc_id, entry)
    }
    return out
  }

  /** Notes a card changed here that no target has yet, with the log entry the change went into. */
  noteUnsent(docId: string, cardUid: string, logId: number): void {
    this.db
      .prepare(`INSERT INTO sync_unsent (doc_id, card_uid, log_id) VALUES (?, ?, ?) ON CONFLICT (doc_id, card_uid) DO UPDATE SET log_id = MAX(log_id, excluded.log_id)`)
      .run(docId, cardUid, logId)
  }

  /** The cards of the document changed here that no target has yet. */
  unsent(docId: string): Set<string> {
    return new Set((this.db.prepare(`SELECT card_uid FROM sync_unsent WHERE doc_id = ?`).all(docId) as { card_uid: string }[]).map((r) => r.card_uid))
  }

  /** A target has got the document's changes up to the log entry `upTo`; marks of later local edits stay. */
  clearUnsent(docId: string, upTo: number): void {
    this.db.prepare(`DELETE FROM sync_unsent WHERE doc_id = ? AND log_id <= ?`).run(docId, upTo)
  }

  /** The target lost the document, or never had it: it is read from the start again, and gets all of it. */
  resend(target: string, docId: string): void {
    this.db.prepare(`DELETE FROM sync_cursors WHERE target = ? AND doc_id = ?`).run(target, docId)
    this.db.prepare(`DELETE FROM sync_sent WHERE target = ? AND doc_id = ?`).run(target, docId)
  }

  /** Forgets a target: nothing has been read from it, and it needs everything, should it be set up again. */
  dropTarget(target: string): void {
    this.db.prepare(`DELETE FROM sync_cursors WHERE target = ?`).run(target)
    this.db.prepare(`DELETE FROM sync_sent WHERE target = ?`).run(target)
    this.db.prepare(`UPDATE sync_log SET source = NULL WHERE source = ?`).run(target)
  }

  /** Gives a target another name. */
  renameTarget(from: string, to: string): void {
    this.dropTarget(to)
    for (const table of ['sync_cursors', 'sync_sent']) this.db.prepare(`UPDATE ${table} SET target = ? WHERE target = ?`).run(to, from)
    this.db.prepare(`UPDATE sync_log SET source = ? WHERE source = ?`).run(to, from)
  }

  /** The targets something is known about. */
  targets(): string[] {
    return (this.db.prepare(`SELECT target FROM sync_cursors UNION SELECT target FROM sync_sent`).all() as { target: string }[]).map((r) => r.target)
  }

  /** Forgets the sync: the documents, what was noted, and that changes are noted at all. The data stays. */
  forget(): void {
    this.db.exec(KEEP_RELEASED)
    this.db.exec(`DELETE FROM sync_log; DELETE FROM sync_docs; DELETE FROM sync_cursors; DELETE FROM sync_sent; DELETE FROM sync_dirty; DELETE FROM sync_unsent; DELETE FROM sync_files; DELETE FROM sync_values; DELETE FROM sync_roots; DELETE FROM sync_mounts; DELETE FROM sync_names; DELETE FROM sync_homes; DELETE FROM sync_images; DELETE FROM sync_owners; UPDATE sync_state SET tracking = 0`)
  }
}

export class ScopedRows {
  constructor(
    private readonly all: SyncRows,
    private readonly db: SqliteDatabase,
    readonly scope: string
  ) {}

  transaction<R>(fn: () => R): R {
    return this.all.transaction(fn)
  }

  filesRoot(): string | null {
    return (this.db.prepare(`SELECT root FROM sync_roots WHERE scope = ?`).get(this.scope) as { root: string } | undefined)?.root ?? null
  }

  setFilesRoot(root: string): void {
    this.db.prepare(`INSERT OR REPLACE INTO sync_roots (scope, root) VALUES (?, ?)`).run(this.scope, root)
  }

  clearFiles(): void {
    this.db.prepare(`DELETE FROM sync_files WHERE scope = ?`).run(this.scope)
  }

  files(): FileRow[] {
    type Stored = Omit<FileRow, 'kept' | 'sentTo' | 'version'> & { kept: number; sentTo: string | null; version: string }
    const rows = this.db.prepare(`SELECT uid, path, kind, file_id AS fileId, modified, size, text, hash, kept, sent_to AS sentTo, version, base FROM sync_files WHERE scope = ? ORDER BY path`).all(this.scope) as Stored[]
    return rows.map((row) => ({ ...row, kept: row.kept === 1, sentTo: row.sentTo === null ? null : (JSON.parse(row.sentTo) as string[]), version: readVersion(JSON.parse(row.version)) }))
  }

  filePaths(): Map<string, string> {
    const rows = this.db.prepare(`SELECT uid, path FROM sync_files WHERE scope = ? AND kept = 0`).all(this.scope) as { uid: string; path: string }[]
    return new Map(rows.map((row) => [row.uid, row.path]))
  }

  addFiles(rows: readonly FileRow[]): void {
    const put = this.db.prepare(PUT_FILE)
    this.transaction(() => {
      for (const row of rows) put.run(this.scope, ...fileColumns(row))
    })
  }

  setFilePaths(paths: ReadonlyMap<string, string>): void {
    const put = this.db.prepare(`UPDATE sync_files SET path = ? WHERE scope = ? AND uid = ? AND path <> ?`)
    this.transaction(() => {
      for (const [uid, path] of paths) put.run(path, this.scope, uid, path)
    })
  }

  setFiles(next: readonly FileRow[]): void {
    const before = new Map(this.files().map((row) => [row.uid, JSON.stringify(fileColumns(row))]))
    const put = this.db.prepare(PUT_FILE)
    const remove = this.db.prepare(`DELETE FROM sync_files WHERE scope = ? AND uid = ?`)
    this.all.transaction(() => {
      for (const row of next) {
        const columns = fileColumns(row)
        if (before.get(row.uid) !== JSON.stringify(columns)) put.run(this.scope, ...columns)
        before.delete(row.uid)
      }
      for (const uid of before.keys()) remove.run(this.scope, uid)
    })
  }

  hasUnsentFiles(target: string): boolean {
    return this.db.prepare(`SELECT 1 FROM sync_files WHERE scope = ? AND sent_to IS NOT NULL AND NOT EXISTS (SELECT 1 FROM json_each(sent_to) WHERE value = ?) LIMIT 1`).get(this.scope, target) !== undefined
  }

  markFilesSent(target: string, targets: readonly string[]): void {
    const put = this.db.prepare(`UPDATE sync_files SET sent_to = ? WHERE scope = ? AND uid = ?`)
    this.all.transaction(() => {
      for (const { uid, sentTo } of this.files()) {
        if (!sentTo || sentTo.includes(target)) continue
        const next = [...sentTo, target]
        put.run(targets.every((name) => next.includes(name)) ? null : JSON.stringify(next), this.scope, uid)
      }
    })
  }

  values(): Map<string, { local: string | null; remote: string | null }> {
    const rows = this.db.prepare(`SELECT key, local, remote FROM sync_values WHERE scope = ?`).all(this.scope) as { key: string; local: string | null; remote: string | null }[]
    return new Map(rows.map(({ key, local, remote }) => [key, { local, remote }]))
  }

  setValues(local: ReadonlyMap<string, string>, remote: ReadonlyMap<string, string>): void {
    const before = this.values()
    const put = this.db.prepare(`INSERT OR REPLACE INTO sync_values (scope, key, local, remote) VALUES (?, ?, ?, ?)`)
    const remove = this.db.prepare(`DELETE FROM sync_values WHERE scope = ? AND key = ?`)
    for (const key of new Set([...local.keys(), ...remote.keys()])) {
      const [mine, theirs] = [local.get(key) ?? null, remote.get(key) ?? null]
      const known = before.get(key)
      if (!known || known.local !== mine || known.remote !== theirs) put.run(this.scope, key, mine, theirs)
      before.delete(key)
    }
    for (const key of before.keys()) remove.run(this.scope, key)
  }

  forgetValues(prefix: string): void {
    this.db.prepare(`DELETE FROM sync_values WHERE scope = ? AND substr(key, 1, ?) = ?`).run(this.scope, prefix.length, prefix)
  }
}
