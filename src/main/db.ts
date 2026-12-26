import { existsSync, realpathSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { openDatabase, type SqliteDatabase } from './sqlite'
import type { CardKind, CardProgress, Counts } from '../shared/api'
import type { ImportedProgress, ImportRow } from '../shared/csv'
import { parseSearch } from '../shared/bookmarks'
import { MAX_VARIANTS, splitVariants, type Variant } from '../shared/cardTypes'
import { reviewStateOf, type CardState, type Rating } from '../shared/scheduler'
import { isSendableDoc } from '../shared/syncId'
import { readMemory, type GraphMemory } from './graphMemory'
import { MATURE_DAYS, type CardStatRow, type HeatmapRow, type ReviewStatRow } from './stats'
import { deckConfig, storedConfig, type DeckConfig, type PastAnswer, type ScheduledCard } from './study'

interface CardRow {
  id: number
  deck_id: number
  front: string
  back: string
  tags: string
  suspended: number
  bookmarked: number
  state: string
  due: number
  reps: number
  last_review: number | null
  /** JSON array of the card's variants (shared/cardTypes.ts), or null. */
  variants: string | null
  deck_name?: string
}

export interface StoredCard extends ScheduledCard {
  deckId: number
  deckName: string
  front: string
  back: string
  tags: string
  suspended: boolean
  bookmarked: boolean
  due: number
  /** Other ways to ask the card (shared/cardTypes.ts). */
  variants: Variant[]
}

/** A card in a study queue: only what choosing it needs. */
interface QueueRow {
  id: number
  deckId: number
}

/** See `Store.queueData`. */
export interface QueueData {
  reviews: QueueRow[]
  fresh: QueueRow[]
  /** Learning cards due within the learn ahead limit, by deck. */
  learning: Map<number, number>
  answered: { deckId: number; kind: CardKind; n: number }[]
  countLeaf: (id: number, config: DeckConfig, allow: { review: boolean; new: boolean }) => Counts
}

export function limitCounts(due: Counts, config: DeckConfig, studiedNew: number, studiedReview: number): Counts {
  const room = Math.max(0, config.reviewsPerDay - studiedNew - studiedReview)
  const review = Math.min(due.review, room)
  const fresh = Math.max(0, Math.min(due.new, config.newPerDay - studiedNew, room - review))
  return { new: fresh, review, learning: due.learning }
}

function leafCounter(reviews: QueueRow[], fresh: QueueRow[], learning: Map<number, number>, answered: QueueData['answered']): QueueData['countLeaf'] {
  const totals = (rows: QueueRow[]): Map<number, number> => {
    const counts = new Map<number, number>()
    for (const { deckId } of rows) counts.set(deckId, (counts.get(deckId) ?? 0) + 1)
    return counts
  }
  let reviewDue: Map<number, number> | undefined
  let newDue: Map<number, number> | undefined
  let reviewDone: Map<number, number> | undefined
  let newDone: Map<number, number> | undefined
  return (id, config, allow) => {
    reviewDue ??= totals(reviews)
    newDue ??= totals(fresh)
    if (!reviewDone || !newDone) {
      reviewDone = new Map()
      newDone = new Map()
      for (const { deckId, kind, n } of answered) {
        if (kind === 'review') reviewDone.set(deckId, n)
        if (kind === 'new') newDone.set(deckId, n)
      }
    }
    const due = {
      review: allow.review ? (reviewDue.get(id) ?? 0) : 0,
      new: allow.new ? (newDue.get(id) ?? 0) : 0,
      learning: learning.get(id) ?? 0
    }
    return limitCounts(due, config, newDone.get(id) ?? 0, reviewDone.get(id) ?? 0)
  }
}

export interface DeckRow {
  id: number
  name: string
  parentId: number | null
  icon: string | null
  cover: string | null
  description: string
  /** The deck's own dashboard layout as JSON, or null for the default one. */
  dashboard: string | null
}

/** Anki's separator between deck levels, e.g. `Semester 1::Math::Analysis`. */
export const PATH_SEPARATOR = '::'

export const splitPath = (path: string): string[] =>
  path
    .split(PATH_SEPARATOR)
    .map((part) => part.trim())
    .filter(Boolean)

/** A card's schedule and answers as a deck file carries them (see deckFile.ts). */
export interface StoredProgress {
  state: CardState
  due: number
  reps: number
  lastReview: number | null
  suspended: boolean
  reviews: {
    rating: Rating
    reviewedAt: number
    stateBefore: unknown
    stateAfter: unknown
    due: number
    prevDue: number | null
    prevLastReview: number | null
    takenMs: number
  }[]
}

export interface CardFields {
  deckId: number
  front: string
  back: string
  tags: string
  /** Checked by the service. Left out: a new card has none, an updated card keeps its own. */
  variants?: Variant[]
}

/** Stored as JSON, or NULL for none. */
const variantsColumn = (variants: unknown[]): string | null => (variants.length ? JSON.stringify(variants) : null)

/** A card's stored variants: those this version can read, the entries of a type it does not know, and how many entries are stored. */
function storedVariants(json: string | null): { known: Variant[]; unread: unknown[]; size: number } {
  let parsed: unknown
  try {
    parsed = json ? JSON.parse(json) : []
  } catch {
    return { known: [], unread: [], size: 0 }
  }
  return { ...splitVariants(parsed), size: Array.isArray(parsed) ? parsed.length : 0 }
}

const readVariants = (json: string | null): Variant[] => storedVariants(json).known

const toCard = (row: CardRow): StoredCard => ({
  id: row.id,
  deckId: row.deck_id,
  deckName: row.deck_name ?? '',
  front: row.front,
  back: row.back,
  tags: row.tags,
  suspended: row.suspended === 1,
  bookmarked: row.bookmarked === 1,
  state: JSON.parse(row.state) as CardState,
  due: row.due,
  reps: row.reps,
  lastReview: row.last_review,
  variants: readVariants(row.variants)
})

export const lapsesOf = (card: StoredCard): number => reviewStateOf(card.state)?.lapses ?? 0
export const kindOf = (card: StoredCard): CardKind => card.state.kind

const CARD_SELECT = `SELECT c.*, p.path AS deck_name FROM cards c JOIN deck_paths p ON p.id = c.deck_id`
/** Matches a deck and its subdecks; the parameter is a JSON array of deck ids (see `scope`). */
const IN_SCOPE = `IN (SELECT value FROM json_each(?))`
const LEARNING = `('learning', 'relearning')`
/**
 * Anki's "learn ahead limit" (20 minutes by default): learning cards due this soon already count as due, and
 * are shown early when nothing else is left, instead of waiting for them.
 */
export const LEARN_AHEAD_MS = 20 * 60_000
const DECK_COLUMNS = `id, name, parent_id AS parentId, icon, cover, description, dashboard`
const DECK_SNAPSHOT_COLUMNS = `id, parent_id, name, config, created_at, icon, cover, description, dashboard, uid, origin, base`

export interface DeckSnapshot {
  id: number
  parent_id: number | null
  name: string
  config: string
  created_at: number
  icon: string | null
  cover: string | null
  description: string
  dashboard: string | null
  /** Its id in deck files (see deckFile.ts), given when it is first exported or imported. */
  uid: string | null
  /** The hash of its content as last imported from a deck file; null when it was made here. */
  origin: string | null
  /**
   * The hash of its content as it was stored here by that import, which can differ from the file's: a name taken
   * here gets a number, and options this version does not know are left out. When the deck no longer matches it,
   * the receiver has edited it. Null for decks imported before it was kept; `origin` stands in for it then.
   */
  base: string | null
}

/** Every stored column of a card (`kind` is computed from `state`). */
const LEGACY_CARD_COLUMNS = `id, deck_id, front, back, tags, suspended, state, due, reps, last_review, created_at`
const SNAPSHOT_COLUMNS = `${LEGACY_CARD_COLUMNS}, reset_after_review_id, reset_at, uid, origin, variants, bookmarked`
/**
 * Whether review `r` of card `c` was made after the card was last reset. By time, not by id: reviews synced from
 * other devices get later ids than older ones made here. A review made at the very time of the reset is one the reset
 * came after when its id is not higher than the reset's marker.
 */
const SINCE_RESET = `(c.reset_at IS NULL OR r.reviewed_at > c.reset_at OR (r.reviewed_at = c.reset_at AND r.id > c.reset_after_review_id))`
const UNDOABLE_REVIEWS = `SELECT r.*, c.due AS card_due, c.last_review AS card_last_review
  FROM revlog r JOIN cards c ON c.id = r.card_id WHERE r.made_here = 1 AND ${SINCE_RESET}`

interface UndoableReview {
  id: number
  card_id: number
  reviewed_at: number
  due: number
  state_before: string
  prev_due: number | null
  prev_last_review: number | null
  leech_tagged: number
  leech_suspended: number
  card_due: number
  card_last_review: number | null
}


export interface CardsSnapshot {
  cards: CardSnapshot[]
  /** Their rows in `revlog`, as stored. */
  reviews: Record<string, unknown>[]
}

export interface CardSnapshot {
  id: number
  deck_id: number
  front: string
  back: string
  tags: string
  suspended: number
  state: string
  due: number
  reps: number
  last_review: number | null
  created_at: number
  reset_after_review_id: number
  /** When the card was last reset, epoch ms; null if it never was. */
  reset_at: number | null
  /** See `DeckSnapshot`. */
  uid: string | null
  origin: string | null
  variants: string | null
  bookmarked: number
}
/** A random UUID (version 4) made by SQLite, for rows that are inserted without a uid. */
/** The one sync target of databases from before there could be two. */
export const LEGACY_SYNC_TARGET = 'legacy'

const SQL_UUID = `(lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' ||
  substr('89ab', abs(random()) % 4 + 1, 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6))))`
const escapeLike = (s: string): string => s.replace(/[\\%_]/g, (m) => `\\${m}`)

/** Deck names in the order of the sidebar: case-blind, numbers as numbers. One collator: `localeCompare` makes a new one on every call. */
export const byDeckName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

/** The path a file has once symlinks are followed, also when it does not exist yet. */
const canonical = (file: string): string => {
  const path = resolve(file)
  if (existsSync(path)) return realpathSync.native(path)
  const dir = dirname(path)
  return existsSync(dir) ? join(realpathSync.native(dir), path.slice(dir.length + 1)) : path
}

const SYNC_DOC_TABLES = ['sync_docs', 'sync_log', 'sync_cursors', 'sync_sent', 'sync_unsent']

export class Store {
  private readonly db: SqliteDatabase

  private readonly file: string | null

  /** `source`: the database file, or a database opened another way (the mobile app's, see mobile/src). */
  constructor(source: string | SqliteDatabase) {
    this.file = typeof source === 'string' ? source : null
    this.db = typeof source === 'string' ? openDatabase(source) : source
    this.db.pragma('journal_mode = WAL')
    // with WAL, NORMAL waits for the disk at checkpoints, not at every commit (an answer): a crash can lose the last
    // answers, never corrupt the database
    this.db.pragma('synchronous = NORMAL')
    this.migrate()
    // today's answers and the statistics ask for the reviews since a day: without it they read the whole history
    this.db.exec(`CREATE INDEX IF NOT EXISTS revlog_at ON revlog (reviewed_at)`)
  }

  /**
   * Migrations rebuild tables (create a new one, copy, drop the old one). The connection enforces
   * foreign keys, and dropping `cards` would then delete every review in `revlog` through
   * ON DELETE CASCADE. So, as SQLite's docs advise, foreign keys are off while migrating and are
   * checked before they are turned back on.
   */
  private migrate(): void {
    this.db.pragma('foreign_keys = OFF')
    try {
      this.migrateTables()
      const broken = this.db.pragma('foreign_key_check') as unknown[]
      if (broken.length) throw new Error(`database migration left ${broken.length} broken references`)
    } finally {
      this.db.pragma('foreign_keys = ON')
    }
    this.db.exec(`
      CREATE TEMP VIEW IF NOT EXISTS deck_paths AS
        WITH RECURSIVE paths (id, path) AS (
          SELECT id, name FROM decks WHERE parent_id IS NULL
          UNION ALL
          SELECT d.id, p.path || '${PATH_SEPARATOR}' || d.name FROM decks d JOIN paths p ON d.parent_id = p.id
        )
        SELECT id, path FROM paths;
      CREATE TEMP VIEW IF NOT EXISTS answers_of_deleted_cards AS
        WITH RECURSIVE ancestors (deck_id, ancestor_id) AS (
          SELECT id, parent_id FROM deleted_decks
          UNION
          SELECT a.deck_id, d.parent_id FROM ancestors a JOIN deleted_decks d ON d.id = a.ancestor_id
        )
        SELECT IFNULL(a.ancestor_id, k.deck_id) AS deck_id, k.rating, k.reviewed_at, k.kind, k.taken_ms, k.since_reset
        FROM deleted_card_answers k
        LEFT JOIN ancestors a ON a.deck_id = k.deck_id AND a.ancestor_id IN (SELECT id FROM decks)
    `)
  }

  private migrateTables(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS cards (
        id          INTEGER PRIMARY KEY,
        front       TEXT    NOT NULL,
        back        TEXT    NOT NULL,
        state       TEXT    NOT NULL, -- CardState as JSON
        kind        TEXT    GENERATED ALWAYS AS (json_extract(state, '$.kind')) VIRTUAL,
        due         INTEGER NOT NULL, -- epoch ms
        reps        INTEGER NOT NULL DEFAULT 0,
        last_review INTEGER,          -- epoch ms
        created_at  INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS cards_due ON cards (due);
      -- every answer is kept: FSRS parameters can later be fitted to this history
      CREATE TABLE IF NOT EXISTS revlog (
        id           INTEGER PRIMARY KEY,
        card_id      INTEGER NOT NULL REFERENCES cards (id) ON DELETE CASCADE,
        rating       INTEGER NOT NULL, -- 1 again, 2 hard, 3 good, 4 easy
        reviewed_at  INTEGER NOT NULL, -- epoch ms
        state_before TEXT    NOT NULL,
        state_after  TEXT    NOT NULL,
        due          INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS revlog_card ON revlog (card_id);
    `)

    const version = this.db.pragma('user_version', { simple: true }) as number
    if (version < 2) {
      this.db.transaction(() => {
        this.db.exec(`
          CREATE TABLE decks (
            id         INTEGER PRIMARY KEY,
            name       TEXT    NOT NULL UNIQUE COLLATE NOCASE,
            config     TEXT    NOT NULL DEFAULT '{}', -- overrides of DEFAULT_CONFIG as JSON
            created_at INTEGER NOT NULL
          );
          ALTER TABLE cards ADD COLUMN deck_id   INTEGER NOT NULL DEFAULT 1;
          ALTER TABLE cards ADD COLUMN tags      TEXT    NOT NULL DEFAULT '';
          ALTER TABLE cards ADD COLUMN suspended INTEGER NOT NULL DEFAULT 0;
          CREATE INDEX cards_deck ON cards (deck_id);
          -- previous scheduling fields, so an answer can be undone
          ALTER TABLE revlog ADD COLUMN prev_due         INTEGER;
          ALTER TABLE revlog ADD COLUMN prev_last_review INTEGER;
        `)
        this.db
          .prepare(`INSERT INTO decks (id, name, created_at) VALUES (1, 'Default', ?)`)
          .run(Date.now())
        this.db.pragma('user_version = 2')
      })()
    }
    if (version < 3) {
      this.db.transaction(() => {
        // Decks nest: names are unique among siblings instead of globally.
        this.db.exec(`
          CREATE TABLE decks_new (
            id         INTEGER PRIMARY KEY,
            parent_id  INTEGER REFERENCES decks (id),
            name       TEXT    NOT NULL COLLATE NOCASE,
            config     TEXT    NOT NULL DEFAULT '{}', -- overrides of DEFAULT_CONFIG as JSON
            created_at INTEGER NOT NULL
          );
          INSERT INTO decks_new (id, name, config, created_at) SELECT id, name, config, created_at FROM decks;
          DROP TABLE decks;
          ALTER TABLE decks_new RENAME TO decks;
          CREATE UNIQUE INDEX decks_name ON decks (IFNULL(parent_id, 0), name COLLATE NOCASE);
        `)
        // Anki packages were imported with flat "Parent::Child" names; turn them into real subdecks.
        const flat = this.db
          .prepare(`SELECT id, name FROM decks WHERE name LIKE '%::%' ORDER BY name`)
          .all() as { id: number; name: string }[]
        for (const { id, name } of flat) {
          const parts = splitPath(name)
          const leaf = parts.pop()
          if (!leaf) continue
          const parentId = parts.length ? this.ensurePath(parts, null, Date.now()).deck.id : null
          const existing = this.findDeck(parentId, leaf)
          if (existing && existing.id !== id) {
            this.db.prepare(`UPDATE cards SET deck_id = ? WHERE deck_id = ?`).run(existing.id, id)
            this.db.prepare(`UPDATE decks SET parent_id = ? WHERE parent_id = ?`).run(existing.id, id)
            this.db.prepare(`DELETE FROM decks WHERE id = ?`).run(id)
          } else {
            this.db.prepare(`UPDATE decks SET parent_id = ?, name = ? WHERE id = ?`).run(parentId, leaf, id)
          }
        }
        this.db.pragma('user_version = 3')
      })()
    }
    if (version < 4) {
      this.db.transaction(() => {
        this.db.exec(`
          ALTER TABLE decks ADD COLUMN icon  TEXT; -- an emoji
          ALTER TABLE decks ADD COLUMN cover TEXT; -- media file name of the dashboard's background image
        `)
        this.db.pragma('user_version = 4')
      })()
    }
    if (version < 5) {
      this.db.transaction(() => {
        this.db.exec(`
          ALTER TABLE revlog ADD COLUMN taken_ms INTEGER NOT NULL DEFAULT 0; -- time spent answering
          -- app-wide settings such as the appearance and the dashboard layout, as JSON
          CREATE TABLE settings (
            key   TEXT PRIMARY KEY,
            value TEXT NOT NULL
          );
        `)
        this.db.pragma('user_version = 5')
      })()
    }
    if (version < 6) {
      this.db.transaction(() => {
        // AUTOINCREMENT: a deleted card's id is never given to a new card, so the deleted card can be
        // restored with its id (and its review history, see `snapshot`).
        this.db.exec(`
          CREATE TABLE cards_new (
            id          INTEGER PRIMARY KEY AUTOINCREMENT,
            front       TEXT    NOT NULL,
            back        TEXT    NOT NULL,
            state       TEXT    NOT NULL, -- CardState as JSON
            kind        TEXT    GENERATED ALWAYS AS (json_extract(state, '$.kind')) VIRTUAL,
            due         INTEGER NOT NULL, -- epoch ms
            reps        INTEGER NOT NULL DEFAULT 0,
            last_review INTEGER,          -- epoch ms
            created_at  INTEGER NOT NULL,
            deck_id     INTEGER NOT NULL DEFAULT 1,
            tags        TEXT    NOT NULL DEFAULT '',
            suspended   INTEGER NOT NULL DEFAULT 0
          );
          INSERT INTO cards_new (${LEGACY_CARD_COLUMNS}) SELECT ${LEGACY_CARD_COLUMNS} FROM cards;
          DROP TABLE cards;
          ALTER TABLE cards_new RENAME TO cards;
          CREATE INDEX cards_due ON cards (due);
          CREATE INDEX cards_deck ON cards (deck_id);
          -- continue after the highest id ever used, including deleted cards that still have reviews
          DELETE FROM sqlite_sequence WHERE name = 'cards';
          INSERT INTO sqlite_sequence (name, seq)
            SELECT 'cards', IFNULL(MAX(id), 0) FROM (SELECT MAX(id) AS id FROM cards UNION ALL SELECT MAX(card_id) FROM revlog);
        `)
        this.db.pragma('user_version = 6')
      })()
    }
    if (version < 7) {
      this.db.transaction(() => {
        // the same for decks, so a deleted deck can be restored with its id
        this.db.exec(`
          CREATE TABLE decks_new (
            id         INTEGER PRIMARY KEY AUTOINCREMENT,
            parent_id  INTEGER REFERENCES decks (id),
            name       TEXT    NOT NULL COLLATE NOCASE,
            config     TEXT    NOT NULL DEFAULT '{}', -- overrides of DEFAULT_CONFIG as JSON
            created_at INTEGER NOT NULL,
            icon       TEXT,                          -- an emoji
            cover      TEXT                           -- media file name of the dashboard's background image
          );
          -- the columns as they were then (later versions add more)
          INSERT INTO decks_new (id, parent_id, name, config, created_at, icon, cover)
            SELECT id, parent_id, name, config, created_at, icon, cover FROM decks;
          DROP TABLE decks;
          ALTER TABLE decks_new RENAME TO decks;
          CREATE UNIQUE INDEX decks_name ON decks (IFNULL(parent_id, 0), name COLLATE NOCASE);
          DELETE FROM sqlite_sequence WHERE name = 'decks';
          INSERT INTO sqlite_sequence (name, seq) SELECT 'decks', IFNULL(MAX(id), 0) FROM decks;
        `)
        this.db.pragma('user_version = 7')
      })()
    }
    if (version < 8) {
      this.db.transaction(() => {
        // answers taken over from Anki: part of the history, but not something to undo
        this.db.exec(`ALTER TABLE revlog ADD COLUMN imported INTEGER NOT NULL DEFAULT 0;`)
        this.db.pragma('user_version = 8')
      })()
    }
    if (version < 9) {
      this.db.transaction(() => {
        // what the deck is about, shown on its dashboard
        this.db.exec(`ALTER TABLE decks ADD COLUMN description TEXT NOT NULL DEFAULT '';`)
        this.db.pragma('user_version = 9')
      })()
    }
    if (version < 10) {
      this.db.transaction(() => {
        // the deck's own dashboard layout (JSON), when it has one
        this.db.exec(`ALTER TABLE decks ADD COLUMN dashboard TEXT;`)
        this.db.pragma('user_version = 10')
      })()
    }
    if (version < 11) {
      this.db.transaction(() => {
        // AUTOINCREMENT, like cards and decks: without it SQLite hands the id of a deleted newest review to the
        // next answer, and undoing a deletion then collides with it. Also what an answer's leech handling changed
        // (the tag, the suspension), so undoing the answer can take exactly that back.
        this.db.exec(`
          CREATE TABLE revlog_new (
            id               INTEGER PRIMARY KEY AUTOINCREMENT,
            card_id          INTEGER NOT NULL REFERENCES cards (id) ON DELETE CASCADE,
            rating           INTEGER NOT NULL, -- 1 again, 2 hard, 3 good, 4 easy
            reviewed_at      INTEGER NOT NULL, -- epoch ms
            state_before     TEXT    NOT NULL,
            state_after      TEXT    NOT NULL,
            due              INTEGER NOT NULL,
            prev_due         INTEGER,
            prev_last_review INTEGER,
            taken_ms         INTEGER NOT NULL DEFAULT 0,
            imported         INTEGER NOT NULL DEFAULT 0,
            leech_tagged     INTEGER NOT NULL DEFAULT 0, -- the answer added the "leech" tag
            leech_suspended  INTEGER NOT NULL DEFAULT 0  -- the answer suspended the card
          );
          INSERT INTO revlog_new (id, card_id, rating, reviewed_at, state_before, state_after, due, prev_due, prev_last_review, taken_ms, imported)
            SELECT id, card_id, rating, reviewed_at, state_before, state_after, due, prev_due, prev_last_review, taken_ms, imported FROM revlog;
          DROP TABLE revlog;
          ALTER TABLE revlog_new RENAME TO revlog;
          CREATE INDEX revlog_card ON revlog (card_id);
          DELETE FROM sqlite_sequence WHERE name = 'revlog';
          INSERT INTO sqlite_sequence (name, seq) SELECT 'revlog', IFNULL(MAX(id), 0) FROM revlog;
        `)
        this.db.pragma('user_version = 11')
      })()
    }
    // Branches may share a schema version; ensure these additive tables exist independently.
    this.db.transaction(() => {
      // the study assistant's conversations; `data` holds a message's tool, attachments or error as JSON
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS chat_conversations (
          id         INTEGER PRIMARY KEY AUTOINCREMENT,
          title      TEXT    NOT NULL,
          session_id TEXT,             -- Claude Code's session, resumed by follow-ups
          model      TEXT,             -- null: Claude Code's default
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS chat_messages (
          id              INTEGER PRIMARY KEY AUTOINCREMENT,
          conversation_id INTEGER NOT NULL REFERENCES chat_conversations (id) ON DELETE CASCADE,
          role            TEXT    NOT NULL, -- user, assistant, tool, notice
          text            TEXT    NOT NULL DEFAULT '',
          status          TEXT    NOT NULL DEFAULT 'done', -- done, running, interrupted, error
          data            TEXT,
          created_at      INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS chat_messages_conversation ON chat_messages (conversation_id, id);
      `)
      this.db.pragma(`user_version = ${Math.max(version, 12)}`)
    })()
    // what the card graph remembers between openings (graphMemory.ts), as JSON, by deck and method
    this.db.exec(`CREATE TABLE IF NOT EXISTS graph_memory (key TEXT PRIMARY KEY, data TEXT NOT NULL)`)
    const cardColumns = this.db.pragma('table_info(cards)') as { name: string }[]
    if (!cardColumns.some((column) => column.name === 'reset_after_review_id')) {
      this.db.transaction(() => {
        // A reset keeps the history, but releases the daily limits consumed before it.
        this.db.exec(`ALTER TABLE cards ADD COLUMN reset_after_review_id INTEGER NOT NULL DEFAULT 0;`)
        this.db.pragma(`user_version = ${Math.max(version, 12)}`)
      })()
    }
    // deck files: the ids that match a shared deck and its cards to an earlier version of them, the hash of what was
    // received, to tell the receiver's own edits from the sharer's, and for decks the hash of what was stored (see
    // deckFile.ts). Checked by column, not by version: other changes have used versions 12 and 13 too.
    const missing = (table: string, column: string): boolean =>
      !(this.db.pragma(`table_info(${table})`) as { name: string }[]).some((c) => c.name === column)
    const deckFileColumns = [['decks', 'uid'], ['decks', 'origin'], ['decks', 'base'], ['cards', 'uid'], ['cards', 'origin']]
    if (deckFileColumns.some(([table, column]) => missing(table, column))) {
      this.db.transaction(() => {
        for (const [table, column] of deckFileColumns) if (missing(table, column)) this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} TEXT;`)
        for (const table of ['decks', 'cards']) this.db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS ${table}_uid ON ${table} (uid);`)
        this.db.pragma(`user_version = ${Math.max(version, 13)}`)
      })()
    }
    // card types (shared/cardTypes.ts): the card's variants as JSON. Checked by column, as above.
    if (missing('cards', 'variants')) this.db.exec(`ALTER TABLE cards ADD COLUMN variants TEXT;`)
    // a card the learner marked to come back to; it does not touch the schedule
    if (missing('cards', 'bookmarked')) this.db.exec(`ALTER TABLE cards ADD COLUMN bookmarked INTEGER NOT NULL DEFAULT 0;`)
    // when a card was reset, so that reviews synced later are counted by when they were made
    if (missing('cards', 'reset_at')) {
      this.db.transaction(() => {
        this.db.exec(`ALTER TABLE cards ADD COLUMN reset_at INTEGER;
          UPDATE cards SET reset_at = (SELECT reviewed_at FROM revlog WHERE id = cards.reset_after_review_id) WHERE reset_after_review_id > 0;`)
      })()
    }
    if (missing('revlog', 'made_here')) this.db.exec(`ALTER TABLE revlog ADD COLUMN made_here INTEGER NOT NULL DEFAULT 0;`)
    this.migrateSync(missing)
    this.renewUnsendableDecks()
    this.keepAnswersOfDeletedCards()
  }

  private keepAnswersOfDeletedCards(): void {
    this.db.transaction(() => {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS deleted_card_answers (
          uid         TEXT    PRIMARY KEY,
          deck_id     INTEGER NOT NULL,
          rating      INTEGER NOT NULL,
          reviewed_at INTEGER NOT NULL,
          kind        TEXT    NOT NULL,
          taken_ms    INTEGER NOT NULL,
          since_reset INTEGER NOT NULL
        ) WITHOUT ROWID;
        CREATE INDEX IF NOT EXISTS deleted_card_answers_at ON deleted_card_answers (reviewed_at);
        CREATE TABLE IF NOT EXISTS deleted_decks (
          id        INTEGER PRIMARY KEY,
          parent_id INTEGER NOT NULL
        );
        DROP TRIGGER IF EXISTS keep_answers_of_deleted_card;
        CREATE TRIGGER keep_answers_of_deleted_card BEFORE DELETE ON cards
          BEGIN
            INSERT OR REPLACE INTO deleted_card_answers (uid, deck_id, rating, reviewed_at, kind, taken_ms, since_reset)
              SELECT r.uid, c.deck_id, r.rating, r.reviewed_at, IFNULL(json_extract(r.state_before, '$.kind'), 'new'), r.taken_ms, ${SINCE_RESET}
              FROM revlog r JOIN cards c ON c.id = r.card_id
              WHERE r.card_id = OLD.id AND r.imported = 0 AND r.uid IS NOT NULL;
          END;
        DROP TRIGGER IF EXISTS drop_kept_answer_of_restored_card;
        CREATE TRIGGER drop_kept_answer_of_restored_card AFTER INSERT ON revlog WHEN NEW.uid IS NOT NULL
          BEGIN DELETE FROM deleted_card_answers WHERE uid = NEW.uid; END;
        DROP TRIGGER IF EXISTS keep_parent_of_deleted_deck;
        CREATE TRIGGER keep_parent_of_deleted_deck AFTER DELETE ON decks WHEN OLD.parent_id IS NOT NULL
          BEGIN INSERT OR REPLACE INTO deleted_decks (id, parent_id) VALUES (OLD.id, OLD.parent_id); END;
        DROP TRIGGER IF EXISTS drop_kept_parent_of_restored_deck;
        CREATE TRIGGER drop_kept_parent_of_restored_deck AFTER INSERT ON decks
          BEGIN DELETE FROM deleted_decks WHERE id = NEW.id; END;
      `)
    })()
  }

  /**
   * Sync (see src/sync/): every deck, card and review has a uid, the id it has on every device. While sync is set up
   * (`tracking`), triggers note each changed row in `sync_dirty`, whatever wrote it (the window, an import, MCP, the
   * assistant); while the sync itself writes what other devices changed (`applying`), they note nothing.
   * `sync_docs` and `sync_log` hold the Yjs documents: a state, and the updates since. There can be several sync
   * targets at once (cloud storage and a sync server): `sync_cursors` holds how far each has been read, `sync_sent`
   * up to which log entry each has got a document. An update that came from a target (`source`) is not sent back to
   * it, but goes to the others. A target without a `sync_sent` row for a document gets the whole document.
   * `sync_unsent` holds the cards changed here that no target has yet, to notice another author's offline change.
   */
  private migrateSync(missing: (table: string, column: string) => boolean): void {
    this.db.transaction(() => {
      if (missing('revlog', 'uid')) this.db.exec(`ALTER TABLE revlog ADD COLUMN uid TEXT;`)
      const tracked = `(SELECT tracking AND NOT applying FROM sync_state)`
      const note = (kind: string, row: string): string => `INSERT OR IGNORE INTO sync_dirty (kind, uid) SELECT '${kind}', ${row}.uid WHERE ${row}.uid IS NOT NULL;`
      // an update may also change the uid (a deck file brings its own): then the old one is gone
      const renamed = (kind: string): string => `INSERT OR IGNORE INTO sync_dirty (kind, uid) SELECT '${kind}', OLD.uid WHERE OLD.uid IS NOT NULL AND OLD.uid IS NOT NEW.uid;`
      // made anew at every start, so a column that is synced since a later version is watched too
      const triggers = (table: string, kinds: [kind: string, columns: string][]): string =>
        `
        DROP TRIGGER IF EXISTS sync_${table}_insert;
        DROP TRIGGER IF EXISTS sync_${table}_delete;
        ${kinds.map(([kind]) => `DROP TRIGGER IF EXISTS sync_${table}_${kind}_update;`).join(' ')}
        CREATE TRIGGER IF NOT EXISTS ${table}_set_uid AFTER INSERT ON ${table} WHEN NEW.uid IS NULL
          BEGIN UPDATE ${table} SET uid = ${SQL_UUID} WHERE id = NEW.id; END;
        CREATE TRIGGER IF NOT EXISTS sync_${table}_insert AFTER INSERT ON ${table} WHEN NEW.uid IS NOT NULL AND ${tracked}
          BEGIN ${kinds.map(([kind]) => note(kind, 'NEW')).join(' ')} END;
        CREATE TRIGGER IF NOT EXISTS sync_${table}_delete AFTER DELETE ON ${table} WHEN ${tracked}
          BEGIN ${kinds.map(([kind]) => note(kind, 'OLD')).join(' ')} END;
        ` +
        kinds
          .map(
            ([kind, columns]) => `
        CREATE TRIGGER IF NOT EXISTS sync_${table}_${kind}_update AFTER UPDATE OF ${columns}, uid ON ${table} WHEN ${tracked}
          BEGIN ${note(kind, 'NEW')} ${renamed(kind)} END;`
          )
          .join('')
      this.db.exec(`
        CREATE UNIQUE INDEX IF NOT EXISTS revlog_uid ON revlog (uid);
        UPDATE decks SET uid = ${SQL_UUID} WHERE uid IS NULL;
        UPDATE cards SET uid = ${SQL_UUID} WHERE uid IS NULL;
        UPDATE revlog SET uid = ${SQL_UUID} WHERE uid IS NULL;
        CREATE TABLE IF NOT EXISTS sync_state (
          id       INTEGER PRIMARY KEY CHECK (id = 1),
          tracking INTEGER NOT NULL DEFAULT 0,
          applying INTEGER NOT NULL DEFAULT 0
        );
        INSERT OR IGNORE INTO sync_state (id) VALUES (1);
        UPDATE sync_state SET applying = 0;
        CREATE TABLE IF NOT EXISTS sync_dirty (
          kind TEXT NOT NULL, -- deck, card, progress, review
          uid  TEXT NOT NULL,
          PRIMARY KEY (kind, uid)
        ) WITHOUT ROWID;
        CREATE TABLE IF NOT EXISTS sync_docs (
          doc_id TEXT PRIMARY KEY,
          state  BLOB NOT NULL
        );
        CREATE TABLE IF NOT EXISTS sync_log (
          id      INTEGER PRIMARY KEY AUTOINCREMENT,
          doc_id  TEXT    NOT NULL,
          data    BLOB    NOT NULL,
          source  TEXT             -- the target it came from, NULL when it was made here
        );
        CREATE INDEX IF NOT EXISTS sync_log_doc ON sync_log (doc_id, id);
        CREATE TABLE IF NOT EXISTS sync_cursors (
          target TEXT NOT NULL,
          doc_id TEXT NOT NULL,
          cursor TEXT,
          PRIMARY KEY (target, doc_id)
        ) WITHOUT ROWID;
        CREATE TABLE IF NOT EXISTS sync_sent (
          target  TEXT    NOT NULL,
          doc_id  TEXT    NOT NULL,
          last_id INTEGER NOT NULL,
          PRIMARY KEY (target, doc_id)
        ) WITHOUT ROWID;
        CREATE TABLE IF NOT EXISTS sync_unsent (
          doc_id   TEXT NOT NULL,
          card_uid TEXT NOT NULL,
          log_id   INTEGER NOT NULL DEFAULT 0, -- the log entry the change went into, so a send that predates it keeps the mark
          PRIMARY KEY (doc_id, card_uid)
        ) WITHOUT ROWID;
        CREATE TABLE IF NOT EXISTS sync_files (
          scope    TEXT NOT NULL DEFAULT 'user',
          uid      TEXT NOT NULL,
          path     TEXT NOT NULL,
          kind     TEXT NOT NULL,
          file_id  TEXT NOT NULL,
          modified REAL NOT NULL,
          size     INTEGER NOT NULL,
          text     TEXT,
          hash     TEXT,
          kept     INTEGER NOT NULL DEFAULT 0,
          sent_to  TEXT,
          version  TEXT NOT NULL DEFAULT '{}',
          base     TEXT,
          PRIMARY KEY (scope, uid)
        ) WITHOUT ROWID;
        CREATE TABLE IF NOT EXISTS sync_values (
          scope  TEXT NOT NULL DEFAULT 'user',
          key    TEXT NOT NULL,
          local  TEXT,
          remote TEXT,
          PRIMARY KEY (scope, key)
        ) WITHOUT ROWID;
        CREATE TABLE IF NOT EXISTS sync_roots (
          scope TEXT PRIMARY KEY,
          root  TEXT NOT NULL
        ) WITHOUT ROWID;
        CREATE TABLE IF NOT EXISTS sync_images (
          doc_id TEXT NOT NULL,
          name   TEXT NOT NULL,
          own    INTEGER NOT NULL,
          PRIMARY KEY (doc_id, name)
        ) WITHOUT ROWID;
        CREATE TABLE IF NOT EXISTS sync_mounts (
          doc_id    TEXT PRIMARY KEY,
          uid       TEXT NOT NULL,
          file_id   TEXT NOT NULL DEFAULT '',
          read_only INTEGER,
          joined    INTEGER NOT NULL DEFAULT 0,
          fresh     INTEGER NOT NULL DEFAULT 1
        ) WITHOUT ROWID;
        CREATE TABLE IF NOT EXISTS sync_homes (
          uid    TEXT PRIMARY KEY,
          folder TEXT NOT NULL
        ) WITHOUT ROWID;
        CREATE TABLE IF NOT EXISTS sync_owners (
          kind   TEXT NOT NULL,
          uid    TEXT NOT NULL,
          doc_id TEXT NOT NULL,
          PRIMARY KEY (kind, uid)
        ) WITHOUT ROWID;
        CREATE TABLE IF NOT EXISTS sync_released (
          doc_id TEXT NOT NULL,
          space  TEXT NOT NULL,
          name   TEXT NOT NULL DEFAULT '',
          PRIMARY KEY (doc_id, space)
        ) WITHOUT ROWID;
        CREATE TABLE IF NOT EXISTS sync_names (
          uid   TEXT PRIMARY KEY,
          here  TEXT NOT NULL,
          there TEXT NOT NULL
        ) WITHOUT ROWID;
        ${triggers('decks', [['deck', 'parent_id, name, config, icon, cover, description, dashboard, created_at']])}
        ${triggers('cards', [
          ['card', 'deck_id, front, back, tags, variants, created_at'],
          ['progress', 'state, due, reps, last_review, suspended, bookmarked, reset_after_review_id, reset_at']
        ])}
        ${triggers('revlog', [['review', 'card_id, rating, reviewed_at, state_before, state_after, due']])}
      `)
      // the unsent mark got the log entry it belongs to, to keep it when a send covers only earlier entries
      if (missing('sync_files', 'sent_to')) this.db.exec(`ALTER TABLE sync_files ADD COLUMN sent_to TEXT;`)
      if (missing('sync_files', 'version')) this.db.exec(`ALTER TABLE sync_files ADD COLUMN version TEXT NOT NULL DEFAULT '{}';`)
      if (missing('sync_files', 'base')) this.db.exec(`ALTER TABLE sync_files ADD COLUMN base TEXT;`)
      if (missing('sync_state', 'files_root')) this.db.exec(`ALTER TABLE sync_state ADD COLUMN files_root TEXT;`)
      if (missing('sync_files', 'scope')) {
        this.db.exec(`
          ALTER TABLE sync_files RENAME TO sync_files_before;
          CREATE TABLE sync_files (
            scope TEXT NOT NULL DEFAULT 'user', uid TEXT NOT NULL, path TEXT NOT NULL, kind TEXT NOT NULL, file_id TEXT NOT NULL, modified REAL NOT NULL, size INTEGER NOT NULL,
            text TEXT, hash TEXT, kept INTEGER NOT NULL DEFAULT 0, sent_to TEXT, version TEXT NOT NULL DEFAULT '{}', base TEXT, PRIMARY KEY (scope, uid)
          ) WITHOUT ROWID;
          INSERT INTO sync_files (uid, path, kind, file_id, modified, size, text, hash, kept, sent_to, version, base)
            SELECT uid, path, kind, file_id, modified, size, text, hash, kept, sent_to, version, base FROM sync_files_before;
          DROP TABLE sync_files_before;
          ALTER TABLE sync_values RENAME TO sync_values_before;
          CREATE TABLE sync_values (scope TEXT NOT NULL DEFAULT 'user', key TEXT NOT NULL, local TEXT, remote TEXT, PRIMARY KEY (scope, key)) WITHOUT ROWID;
          INSERT INTO sync_values (key, local, remote) SELECT key, local, remote FROM sync_values_before;
          DROP TABLE sync_values_before;
          INSERT OR REPLACE INTO sync_roots (scope, root) SELECT 'user', files_root FROM sync_state WHERE files_root IS NOT NULL;
        `)
      }
      if (missing('sync_unsent', 'log_id')) this.db.exec(`ALTER TABLE sync_unsent ADD COLUMN log_id INTEGER NOT NULL DEFAULT 0;`)
      // From when there was one target only, with its cursor and a `pending` mark in these tables: it becomes the
      // target LEGACY_SYNC_TARGET, which the app then names (main/sync.ts).
      if (missing('sync_log', 'source')) {
        this.db.exec(`
          ALTER TABLE sync_log ADD COLUMN source TEXT;
          UPDATE sync_log SET source = '${LEGACY_SYNC_TARGET}' WHERE pending = 0;
          INSERT INTO sync_cursors (target, doc_id, cursor) SELECT '${LEGACY_SYNC_TARGET}', doc_id, cursor FROM sync_docs;
          INSERT INTO sync_sent (target, doc_id, last_id)
            SELECT '${LEGACY_SYNC_TARGET}', d.doc_id,
              IFNULL((SELECT MIN(l.id) - 1 FROM sync_log l WHERE l.doc_id = d.doc_id AND l.pending = 1), (SELECT IFNULL(MAX(id), 0) FROM sync_log))
            FROM sync_docs d;
          ALTER TABLE sync_log DROP COLUMN pending;
          ALTER TABLE sync_docs DROP COLUMN cursor;
        `)
      }
    })()
  }

  private renewUnsendableDecks(): void {
    const roots = this.db.prepare(`SELECT id, uid FROM decks WHERE parent_id IS NULL AND uid IS NOT NULL`).all() as { id: number; uid: string }[]
    const unsendableRoots = roots.filter((deck) => !isSendableDoc(`d-${deck.uid}`))
    const docs = this.db
      .prepare(SYNC_DOC_TABLES.map((table) => `SELECT doc_id AS docId FROM ${table}`).join(' UNION '))
      .all() as { docId: string }[]
    const unsendableDocs = docs.filter((doc) => !isSendableDoc(doc.docId))
    if (!unsendableRoots.length && !unsendableDocs.length) return
    this.db.transaction(() => {
      const renew = this.db.prepare(`UPDATE decks SET uid = ? WHERE id = ?`)
      const noteDecks = this.db.prepare(
        `INSERT OR IGNORE INTO sync_dirty (kind, uid) SELECT 'deck', uid FROM decks
         WHERE id IN (SELECT value FROM json_each(?)) AND (SELECT tracking FROM sync_state)`
      )
      const noteCards = this.db.prepare(
        `INSERT OR IGNORE INTO sync_dirty (kind, uid) SELECT 'card', uid FROM cards
         WHERE uid IS NOT NULL AND deck_id IN (SELECT value FROM json_each(?)) AND (SELECT tracking FROM sync_state)`
      )
      const changedDecks = this.db.prepare(`SELECT id FROM decks WHERE uid IN (SELECT uid FROM sync_dirty WHERE kind = 'deck')`).all() as { id: number }[]
      for (const { id } of unsendableRoots) renew.run(crypto.randomUUID(), id)
      for (const { id } of [...unsendableRoots, ...changedDecks]) {
        const subtree = this.scope(id)
        noteDecks.run(subtree)
        noteCards.run(subtree)
      }
      for (const table of SYNC_DOC_TABLES) {
        const drop = this.db.prepare(`DELETE FROM ${table} WHERE doc_id = ?`)
        for (const { docId } of unsendableDocs) drop.run(docId)
      }
    })()
  }

  /** The connection, for src/sync/rows.ts, which keeps the sync's SQL out of this file. */
  connection(): SqliteDatabase {
    return this.db
  }

  /** JSON array of the deck's id and all its subdecks' ids, for `IN_SCOPE`. */
  private scope(deckId: number): string {
    return JSON.stringify(this.subtree(deckId))
  }

  /** The deck and all of its subdecks. */
  subtree(deckId: number): number[] {
    const rows = this.db
      .prepare(
        `WITH RECURSIVE sub (id) AS (SELECT ? UNION ALL SELECT d.id FROM decks d JOIN sub ON d.parent_id = sub.id)
         SELECT id FROM sub`
      )
      .all(deckId) as { id: number }[]
    return rows.map((r) => r.id)
  }

  private findDeck(parentId: number | null, name: string): { id: number } | undefined {
    return this.db
      .prepare(`SELECT id FROM decks WHERE IFNULL(parent_id, 0) = ? AND name = ?`)
      .get(parentId ?? 0, name) as { id: number } | undefined
  }

  /** Finds or creates each level of `parts` below `parentId`. */
  private ensurePath(parts: string[], parentId: number | null, now: number): { deck: { id: number }; created: number } {
    let deck: { id: number } | undefined
    let created = 0
    for (const name of parts) {
      const parent: number | null = deck ? deck.id : parentId
      deck = this.findDeck(parent, name)
      if (!deck) {
        deck = this.createDeck(name, parent, now)
        created++
      }
    }
    if (!deck) throw new Error('Name cannot be empty')
    return { deck, created }
  }

  // --- decks ---

  listDecks(): DeckRow[] {
    return this.db.prepare(`SELECT ${DECK_COLUMNS} FROM decks`).all() as DeckRow[]
  }

  /** How many cards each deck holds itself, not counting its subdecks; decks without cards are left out. */
  ownCardCounts(): Map<number, number> {
    const rows = this.db.prepare(`SELECT deck_id AS id, COUNT(*) AS n FROM cards GROUP BY deck_id`).all() as { id: number; n: number }[]
    return new Map(rows.map((r) => [r.id, r.n]))
  }

  /** Sets the deck's icon and dashboard background; null removes them. */
  setDeckDashboard(id: number, layout: string | null): void {
    this.db.prepare(`UPDATE decks SET dashboard = ? WHERE id = ?`).run(layout, id)
  }

  setDeckLook(id: number, icon: string | null, cover: string | null, description: string): void {
    this.db.prepare(`UPDATE decks SET icon = ?, cover = ?, description = ? WHERE id = ?`).run(icon, cover, description, id)
  }

  configuredDecks(): (DeckRow & { config: DeckConfig })[] {
    const rows = this.db.prepare(`SELECT ${DECK_COLUMNS}, config FROM decks`).all() as (DeckRow & { config: string })[]
    return rows.map((row) => ({ ...row, config: deckConfig(row.config) }))
  }

  progressByDeck(now: number): Map<number, { total: number; progress: CardProgress; due: Counts }> {
    const rows = this.db
      .prepare(
        `SELECT deck_id AS id, COUNT(*) AS total,
           IFNULL(SUM(suspended = 0 AND kind = 'new'), 0) AS new,
           IFNULL(SUM(suspended = 0 AND kind IN ${LEARNING}), 0) AS learning,
           IFNULL(SUM(suspended = 0 AND kind = 'review' AND IFNULL(json_extract(state, '$.scheduledDays'), 0) < ${MATURE_DAYS}), 0) AS young,
           IFNULL(SUM(suspended = 0 AND kind = 'review' AND json_extract(state, '$.scheduledDays') >= ${MATURE_DAYS}), 0) AS mature,
           IFNULL(SUM(suspended), 0) AS suspended,
           SUM(suspended = 0 AND kind = 'review' AND due <= ?) AS reviewDue,
           SUM(suspended = 0 AND kind IN ${LEARNING} AND due <= ?) AS learningDue
         FROM cards GROUP BY deck_id`
      )
      .all(now, now + LEARN_AHEAD_MS) as (CardProgress & { id: number; total: number; reviewDue: number; learningDue: number })[]
    return new Map(rows.map(({ id, total, reviewDue, learningDue, ...progress }) => [
      id, { total, progress, due: { new: progress.new, review: reviewDue, learning: learningDue } }
    ]))
  }

  deckProgress(deckId: number): CardProgress {
    const row = this.db
      .prepare(
        `SELECT
           IFNULL(SUM(suspended = 0 AND kind = 'new'), 0) AS new,
           IFNULL(SUM(suspended = 0 AND kind IN ${LEARNING}), 0) AS learning,
           IFNULL(SUM(suspended = 0 AND kind = 'review' AND IFNULL(json_extract(state, '$.scheduledDays'), 0) < ${MATURE_DAYS}), 0) AS young,
           IFNULL(SUM(suspended = 0 AND kind = 'review' AND json_extract(state, '$.scheduledDays') >= ${MATURE_DAYS}), 0) AS mature,
           IFNULL(SUM(suspended), 0) AS suspended
         FROM cards WHERE deck_id ${IN_SCOPE}`
      )
      .get(this.scope(deckId)) as CardProgress
    return row
  }

  createDeck(name: string, parentId: number | null, now: number): DeckRow {
    const { lastInsertRowid } = this.db
      .prepare(`INSERT INTO decks (parent_id, name, created_at) VALUES (?, ?, ?)`)
      .run(parentId, name, now)
    return { id: Number(lastInsertRowid), name, parentId, icon: null, cover: null, description: '', dashboard: null }
  }

  /** Finds or creates the deck at an Anki-style path like `Semester 1::Math`. */
  getOrCreatePath(path: string, now: number): { deck: { id: number }; created: number } {
    return this.db.transaction(() => this.ensurePath(splitPath(path), null, now))()
  }

  /** Creates a deck below `parentId`; a `::` in the name creates the levels in between. */
  createPath(path: string, parentId: number | null, now: number): DeckRow {
    return this.db.transaction(() => {
      const parts = splitPath(path)
      const leaf = parts.pop()
      if (!leaf) throw new Error('Name cannot be empty')
      const parent = parts.length ? this.ensurePath(parts, parentId, now).deck.id : parentId
      return this.createDeck(leaf, parent, now)
    })()
  }

  renameDeck(id: number, name: string): void {
    this.db.prepare(`UPDATE decks SET name = ? WHERE id = ?`).run(name, id)
  }

  /** Whether any deck is below another (cheap: asked after every request). */
  hasSubdecks(): boolean {
    return this.db.prepare(`SELECT 1 FROM decks WHERE parent_id IS NOT NULL LIMIT 1`).get() !== undefined
  }

  /** Moves the deck, with its subdecks and cards, below `parentId` (null: top level). */
  moveDeck(id: number, parentId: number | null): void {
    if (parentId !== null && this.subtree(id).includes(parentId))
      throw new Error('A deck cannot be moved into itself or one of its subdecks')
    this.db.prepare(`UPDATE decks SET parent_id = ? WHERE id = ?`).run(parentId, id)
  }

  /** The deck with its subdecks (parents first) and all their cards, to restore them after deleting. */
  deckSnapshot(id: number): { decks: DeckSnapshot[]; cards: CardsSnapshot } {
    const ids = this.subtree(id)
    const rows = this.db
      .prepare(`SELECT ${DECK_SNAPSHOT_COLUMNS} FROM decks WHERE id IN (SELECT value FROM json_each(?))`)
      .all(JSON.stringify(ids)) as DeckSnapshot[]
    const cardIds = (
      this.db.prepare(`SELECT id FROM cards WHERE deck_id ${IN_SCOPE}`).all(JSON.stringify(ids)) as { id: number }[]
    ).map((r) => r.id)
    return { decks: ids.map((i) => rows.find((r) => r.id === i)!), cards: this.snapshot(cardIds) }
  }

  /** Puts deleted decks and their cards back. A deck whose parent is gone since goes to the top level. */
  restoreDecks(decks: readonly DeckSnapshot[], cards: CardsSnapshot): void {
    const exists = this.db.prepare(`SELECT 1 FROM decks WHERE id = ?`)
    const insert = this.db.prepare(
      `INSERT INTO decks (${DECK_SNAPSHOT_COLUMNS}) VALUES (${DECK_SNAPSHOT_COLUMNS.split(',').map(() => '?').join(', ')})`
    )
    this.db.transaction(() => {
      for (const d of decks) {
        const parent = d.parent_id !== null && exists.get(d.parent_id) ? d.parent_id : null
        insert.run(d.id, parent, d.name, d.config, d.created_at, d.icon, d.cover, d.description ?? '', d.dashboard ?? null, d.uid ?? null, d.origin ?? null, d.base ?? null)
      }
      this.restoreCards(cards)
    })()
  }

  /** Deletes the deck, its subdecks and their cards. The last deck cannot be deleted. */
  deleteDeck(id: number): void {
    this.db.transaction(() => {
      const ids = this.scope(id)
      const { n } = this.db.prepare(`SELECT COUNT(*) AS n FROM decks WHERE id NOT ${IN_SCOPE}`).get(ids) as {
        n: number
      }
      if (n === 0) throw new Error('Cannot delete the last deck')
      this.db.prepare(`DELETE FROM cards WHERE deck_id ${IN_SCOPE}`).run(ids)
      this.db.prepare(`DELETE FROM decks WHERE id ${IN_SCOPE}`).run(ids)
    })()
  }

  deckConfig(id: number): DeckConfig {
    const row = this.db.prepare(`SELECT config FROM decks WHERE id = ?`).get(id) as
      | { config: string }
      | undefined
    if (!row) throw new Error(`deck ${id} not found`)
    return deckConfig(row.config)
  }

  setDeckConfig(id: number, overrides: Partial<DeckConfig>): void {
    const merged = { ...storedConfig(this.rawConfig(id)), ...overrides }
    this.db.prepare(`UPDATE decks SET config = ? WHERE id = ?`).run(JSON.stringify(merged), id)
  }

  private rawConfig(id: number): string {
    return (this.db.prepare(`SELECT config FROM decks WHERE id = ?`).get(id) as { config: string }).config
  }

  // --- cards ---

  addCard(fields: CardFields, now: number): StoredCard {
    const { n } = this.db.prepare(`SELECT COUNT(*) AS n FROM cards`).get() as { n: number }
    const state: CardState = { kind: 'new', position: n }
    const { lastInsertRowid } = this.db
      .prepare(
        `INSERT INTO cards (deck_id, front, back, tags, state, due, created_at, variants) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(fields.deckId, fields.front, fields.back, fields.tags, JSON.stringify(state), now, now, variantsColumn(fields.variants ?? []))
    return this.getCard(Number(lastInsertRowid))!
  }

  getCard(id: number): StoredCard | null {
    const row = this.db.prepare(`${CARD_SELECT} WHERE c.id = ?`).get(id) as CardRow | undefined
    return row ? toCard(row) : null
  }

  /** The uid a card has on every device, by its id here. */
  cardUid(id: number): string | null {
    const row = this.db.prepare('SELECT uid FROM cards WHERE id = ?').get(id) as { uid: string | null } | undefined
    return row?.uid ?? null
  }

  /** The id a card has here, by the uid it has on every device; null when there is none. */
  cardIdByUid(uid: string): number | null {
    const row = this.db.prepare('SELECT id FROM cards WHERE uid = ?').get(uid) as { id: number } | undefined
    return row?.id ?? null
  }

  /** The id a deck has here, by the uid it has on every device; null when there is none. */
  deckIdByUid(uid: string): number | null {
    const row = this.db.prepare('SELECT id FROM decks WHERE uid = ?').get(uid) as { id: number } | undefined
    return row?.id ?? null
  }

  /**
   * Replaces a card's variants. Entries of a type this version does not know stay, after the new ones: they are
   * another device's or a newer version's. Nothing is written when the readable variants did not change and no
   * damaged entry is left to drop.
   */
  private setVariants(id: number, variants: Variant[]): void {
    const row = this.db.prepare(`SELECT variants FROM cards WHERE id = ?`).get(id) as { variants: string | null } | undefined
    const { known, unread, size } = storedVariants(row?.variants ?? null)
    const damaged = size - known.length - unread.length
    if (damaged === 0 && JSON.stringify(known) === JSON.stringify(variants)) return
    if (variants.length + unread.length > MAX_VARIANTS) {
      throw new Error(`A card can have at most ${MAX_VARIANTS} variants, and ${unread.length} stored on it that this version cannot show count too`)
    }
    this.db.prepare(`UPDATE cards SET variants = ? WHERE id = ?`).run(variantsColumn([...variants, ...unread]), id)
  }

  updateCard(id: number, fields: CardFields): void {
    // first, as it refuses too many variants before anything is written
    if (fields.variants) this.setVariants(id, fields.variants)
    this.db
      .prepare(`UPDATE cards SET deck_id = ?, front = ?, back = ?, tags = ? WHERE id = ?`)
      .run(fields.deckId, fields.front, fields.back, fields.tags, id)
  }

  /** Rewrites the fronts and backs of the cards (or only of those in `only`) that hold a PDF reference. */
  rewritePdfRefFields(rewrite: (html: string) => string, only?: ReadonlySet<number>): void {
    const rows = this.db
      .prepare(`SELECT id, front, back FROM cards WHERE front LIKE '%data-pdf-ref%' OR back LIKE '%data-pdf-ref%'`)
      .all() as { id: number; front: string; back: string }[]
    const update = this.db.prepare(`UPDATE cards SET front = ?, back = ? WHERE id = ?`)
    this.transaction(() => {
      for (const row of rows) {
        if (only && !only.has(row.id)) continue
        const front = rewrite(row.front)
        const back = rewrite(row.back)
        if (front !== row.front || back !== row.back) update.run(front, back, row.id)
      }
    })
  }

  /**
   * The stored rows of these cards and of their reviews, to undo a change with `restoreCards`.
   * The reviews are needed because deleting a card deletes them too (ON DELETE CASCADE).
   */
  snapshot(ids: readonly number[]): CardsSnapshot {
    const json = JSON.stringify(ids)
    return {
      cards: this.db
        .prepare(`SELECT ${SNAPSHOT_COLUMNS} FROM cards WHERE id IN (SELECT value FROM json_each(?))`)
        .all(json) as CardSnapshot[],
      reviews: this.db
        .prepare(`SELECT * FROM revlog WHERE card_id IN (SELECT value FROM json_each(?))`)
        .all(json) as Record<string, unknown>[]
    }
  }

  /**
   * Puts cards and their reviews back as they were, whether the cards were changed or deleted since. A card whose
   * old deck is gone is not written into it, as it would drop out of every list: it stays in the deck it is in now,
   * or, if it was deleted, goes to the first deck (a new Default deck when none is left). Returns how many cards could
   * not go back to their deck.
   */
  restoreCards(snapshot: CardsSnapshot): number {
    const columns = SNAPSHOT_COLUMNS.split(',').map((c) => c.trim() as keyof CardSnapshot)
    // an update, not INSERT OR REPLACE: replacing deletes the row first, which would delete its reviews
    const upsert = this.db.prepare(
      `INSERT INTO cards (${SNAPSHOT_COLUMNS}) VALUES (${columns.map(() => '?').join(', ')})
       ON CONFLICT (id) DO UPDATE SET ${columns.filter((c) => c !== 'id').map((c) => `${c} = excluded.${c}`).join(', ')}`
    )
    let relocated = 0
    this.db.transaction(() => {
      const deckExists = this.db.prepare(`SELECT 1 FROM decks WHERE id = ?`)
      const currentDeck = this.db.prepare(`SELECT deck_id FROM cards WHERE id = ?`)
      const firstDeck = this.db.prepare(`SELECT id FROM decks ORDER BY id LIMIT 1`)
      const fallbackDeck = (): number =>
        (firstDeck.get() as { id: number } | undefined)?.id ?? this.createDeck('Default', null, Date.now()).id
      for (const row of snapshot.cards) {
        let deckId = row.deck_id
        if (!deckExists.get(deckId)) {
          relocated++
          const now = currentDeck.get(row.id) as { deck_id: number } | undefined
          deckId = now && deckExists.get(now.deck_id) ? now.deck_id : fallbackDeck()
        }
        // snapshots taken before a column existed lack it
        upsert.run(...columns.map((c) => (c === 'deck_id' ? deckId : (row[c] ?? null))))
      }
      const holder = this.db.prepare(`SELECT card_id, reviewed_at FROM revlog WHERE id = ?`)
      for (const review of snapshot.reviews) {
        const taken = holder.get(review.id) as { card_id: number; reviewed_at: number } | undefined
        // the same review is already there: nothing to do. Another review has its id (databases from before the
        // ids were never reused): the restored one gets a new id instead of being dropped.
        if (taken && taken.card_id === review.card_id && taken.reviewed_at === review.reviewed_at) continue
        const keys = Object.keys(review).filter((k) => !(taken && k === 'id'))
        this.db
          .prepare(`INSERT INTO revlog (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`)
          .run(...keys.map((k) => review[k]))
      }
    })()
    return relocated
  }

  /** Deletes the cards, and with them their reviews. */
  deleteCards(ids: readonly number[]): void {
    this.db.prepare(`DELETE FROM cards WHERE id IN (SELECT value FROM json_each(?))`).run(JSON.stringify(ids))
  }

  moveCards(ids: readonly number[], deckId: number): void {
    this.db.prepare(`UPDATE cards SET deck_id = ? WHERE id IN (SELECT value FROM json_each(?))`).run(deckId, JSON.stringify(ids))
  }

  /** The ids of all cards in the deck and its subdecks. */
  cardIds(deckId: number): number[] {
    const rows = this.db.prepare(`SELECT id FROM cards WHERE deck_id ${IN_SCOPE}`).all(this.scope(deckId)) as { id: number }[]
    return rows.map((r) => r.id)
  }

  /** Adds a tag to the card, unless it has it already. Returns whether it was added. */
  addTag(id: number, tag: string): boolean {
    const row = this.db.prepare(`SELECT tags FROM cards WHERE id = ?`).get(id) as { tags: string } | undefined
    if (!row || row.tags.split(/\s+/).includes(tag)) return false
    this.db.prepare(`UPDATE cards SET tags = ? WHERE id = ?`).run(`${row.tags} ${tag}`.trim(), id)
    return true
  }

  removeTag(id: number, tag: string): void {
    const row = this.db.prepare(`SELECT tags FROM cards WHERE id = ?`).get(id) as { tags: string } | undefined
    if (!row) return
    const tags = row.tags.split(/\s+/).filter((t) => t && t !== tag).join(' ')
    this.db.prepare(`UPDATE cards SET tags = ? WHERE id = ?`).run(tags, id)
  }

  /** Whether a deck with this id exists. */
  deckExists(id: number): boolean {
    return this.db.prepare(`SELECT 1 FROM decks WHERE id = ?`).get(id) !== undefined
  }

  setSuspended(ids: readonly number[], suspended: boolean): void {
    this.db
      .prepare(`UPDATE cards SET suspended = ? WHERE id IN (SELECT value FROM json_each(?))`)
      .run(suspended ? 1 : 0, JSON.stringify(ids))
  }

  setBookmarked(ids: readonly number[], bookmarked: boolean): void {
    this.db
      .prepare(`UPDATE cards SET bookmarked = ? WHERE id IN (SELECT value FROM json_each(?))`)
      .run(bookmarked ? 1 : 0, JSON.stringify(ids))
  }

  /** Make the card new again, at the end of the new queue. Its revlog is kept. */
  resetCard(id: number, now: number): void {
    const { n } = this.db.prepare(`SELECT COUNT(*) AS n FROM cards`).get() as { n: number }
    const state: CardState = { kind: 'new', position: n }
    this.db
      .prepare(`UPDATE cards SET state = ?, due = ?, reps = 0, last_review = NULL, reset_at = ?,
        reset_after_review_id = IFNULL((SELECT id FROM revlog WHERE card_id = cards.id ORDER BY reviewed_at DESC, id DESC LIMIT 1), 0) WHERE id = ?`)
      .run(JSON.stringify(state), now, now, id)
  }

  /** Matching cards, newest first (or oldest first, e.g. to go through a deck page by page). */
  search(query: string, deckId: number | readonly number[] | null, limit: number, offset = 0, oldestFirst = false): StoredCard[] {
    const { text, bookmarkedOnly } = parseSearch(query)
    const like = `%${escapeLike(text)}%`
    const scope = this.scopeOfDecks(deckId)
    const rows = this.db
      .prepare(
        `${CARD_SELECT}
         WHERE (? IS NULL OR c.deck_id ${IN_SCOPE})
           AND (? = 0 OR c.bookmarked = 1)
           AND (c.front LIKE ? ESCAPE '\\' OR c.back LIKE ? ESCAPE '\\' OR c.tags LIKE ? ESCAPE '\\')
         ORDER BY c.id ${oldestFirst ? 'ASC' : 'DESC'} LIMIT ? OFFSET ?`
      )
      .all(scope, scope, bookmarkedOnly ? 1 : 0, like, like, like, limit, offset) as CardRow[]
    return rows.map(toCard)
  }

  /** Every card of a deck and its subdecks, or of all decks, in creation order. */
  cardsForExport(deckId: number | readonly number[] | null): StoredCard[] {
    const scope = this.scopeOfDecks(deckId)
    const rows = this.db
      .prepare(`${CARD_SELECT} WHERE (? IS NULL OR c.deck_id ${IN_SCOPE}) ORDER BY c.id`)
      .all(scope, scope) as CardRow[]
    return rows.map(toCard)
  }

  /**
   * Imports into `deckId`, or into the deck named by each row (an Anki-style path). Exact duplicates
   * are skipped, except that a duplicate never studied here takes over the row's learning progress.
   */
  importCards(
    rows: readonly ImportRow[],
    deckId: number,
    now: number
  ): { added: number; updated: number; duplicates: number; decksCreated: number } {
    const existing = this.db.prepare(
      `SELECT id, reps, (SELECT COUNT(*) FROM revlog WHERE card_id = cards.id) AS answers
       FROM cards WHERE deck_id = ? AND front = ? AND back = ? LIMIT 1`
    )
    let added = 0
    let updated = 0
    let duplicates = 0
    let decksCreated = 0
    this.db.transaction(() => {
      for (const row of rows) {
        let target = deckId
        if (row.deck) {
          const { deck, created } = this.getOrCreatePath(row.deck, now)
          target = deck.id
          decksCreated += created
        }
        const found = existing.get(target, row.front, row.back) as { id: number; reps: number; answers: number } | undefined
        if (found) {
          if (row.progress && found.reps === 0 && found.answers === 0) {
            this.applyProgress(found.id, row.progress)
            updated++
          } else duplicates++
          continue
        }
        const card = this.addCard({ deckId: target, front: row.front, back: row.back, tags: row.tags, variants: row.variants }, now)
        if (row.progress) this.applyProgress(card.id, row.progress)
        added++
      }
    })()
    return { added, updated, duplicates, decksCreated }
  }

  /** Sets a card's schedule and adds its answers, as taken over from another app. */
  private applyProgress(cardId: number, p: ImportedProgress): void {
    if (p.state.kind !== 'new' || p.reps > 0) {
      this.db
        .prepare(`UPDATE cards SET state = ?, due = COALESCE(?, due), reps = ?, last_review = ? WHERE id = ?`)
        .run(JSON.stringify(p.state), p.due, p.reps, p.lastReview, cardId)
    }
    if (p.suspended) this.db.prepare(`UPDATE cards SET suspended = 1 WHERE id = ?`).run(cardId)
    const insert = this.db.prepare(
      `INSERT INTO revlog (card_id, rating, reviewed_at, state_before, state_after, due, taken_ms, imported)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1)`
    )
    for (const r of p.reviews) {
      // only the kind is known for imported answers; it is all the statistics use
      insert.run(cardId, r.rating, r.reviewedAt, JSON.stringify({ kind: r.kindBefore }), JSON.stringify({ kind: p.state.kind }), r.due, r.takenMs)
    }
  }

  /** Cards in the deck and its subdecks. */
  /** The decks of the latest answers made here (not imported), newest first, with the time of the last one. */
  recentlyReviewedDecks(limit: number): { deckId: number; at: number }[] {
    return this.db
      .prepare(
        `SELECT c.deck_id AS deckId, MAX(r.reviewed_at) AS at FROM revlog r JOIN cards c ON c.id = r.card_id
         WHERE r.imported = 0 GROUP BY c.deck_id ORDER BY at DESC LIMIT ?`
      )
      .all(limit) as { deckId: number; at: number }[]
  }

  cardCount(deckId: number): number {
    const { n } = this.db.prepare(`SELECT COUNT(*) AS n FROM cards WHERE deck_id ${IN_SCOPE}`).get(this.scope(deckId)) as {
      n: number
    }
    return n
  }

  private scopeOrNull(deckId: number | null): string | null {
    return deckId === null ? null : this.scope(deckId)
  }

  // --- studying ---
  // A deck is studied together with its subdecks. As in Anki's v3 scheduler, cards are gathered in order and a
  // card is only taken while its own deck and every deck above it, up to the one studied, have room left in
  // their daily limits; the review limit also caps new cards. Learning cards have no limit.

  /** The decks' hierarchy and options, read once for many `studyQueue` calls (e.g. one per deck in the list). */
  deckTree(): {
    parentOf: Map<number, number | null>
    /** The deck and its subdecks, in tree order (siblings by name). */
    subtree: (id: number) => number[]
    config: (id: number) => DeckConfig
  } {
    const decks = [...this.listDecks()].sort((a, b) => byDeckName.compare(a.name, b.name))
    const parentOf = new Map(decks.map((d) => [d.id, d.parentId]))
    const children = new Map<number, number[]>()
    for (const d of decks) if (d.parentId !== null) children.set(d.parentId, [...(children.get(d.parentId) ?? []), d.id])
    const subtree = (id: number): number[] => [id, ...(children.get(id) ?? []).flatMap(subtree)]
    const configs = new Map<number, DeckConfig>()
    const config = (id: number): DeckConfig => {
      if (!configs.has(id)) configs.set(id, this.deckConfig(id))
      return configs.get(id)!
    }
    return { parentOf, subtree, config }
  }

  /**
   * What a study queue is built from, for the decks in `scope` (a JSON list of deck ids) or all decks: the due
   * reviews (by due day, in random order within a day), the new cards (in the order they were added), the
   * learning cards due within the learn ahead limit per deck, and today's answers per deck and card kind.
   */
  queueData(scope: string | null, now: number, todayStart: number): QueueData {
    const where = `(? IS NULL OR deck_id ${IN_SCOPE}) AND suspended = 0`
    const reviews = this.db
      .prepare(
        `SELECT id, deck_id AS deckId FROM cards WHERE ${where} AND kind = 'review' AND due <= ?
         ORDER BY due / 86400000, ((id % 1000003) * 7919 + ?) % 1000003`
      )
      .all(scope, scope, now, Math.floor(todayStart / 86_400_000)) as QueueRow[]
    const fresh = this.db
      .prepare(`SELECT id, deck_id AS deckId FROM cards WHERE ${where} AND kind = 'new' ORDER BY id`)
      .all(scope, scope) as QueueRow[]
    const learning = this.db
      .prepare(`SELECT deck_id AS deckId, COUNT(*) AS n FROM cards WHERE ${where} AND kind IN ${LEARNING} AND due <= ? GROUP BY deck_id`)
      .all(scope, scope, now + LEARN_AHEAD_MS) as { deckId: number; n: number }[]
    const learningByDeck = new Map(learning.map((row) => [row.deckId, row.n]))
    const answered = this.answeredToday(scope, todayStart)
    return { reviews, fresh, learning: learningByDeck, answered, countLeaf: leafCounter(reviews, fresh, learningByDeck, answered) }
  }

  /** What was answered since `todayStart` in the decks of `scope` (a JSON list of deck ids) or all decks, per deck and card kind. */
  answeredToday(scope: string | null, todayStart: number): QueueData['answered'] {
    return this.db
      .prepare(
        `SELECT deckId, kind, COUNT(*) AS n FROM (
           SELECT c.deck_id AS deckId, json_extract(r.state_before, '$.kind') AS kind
           FROM revlog r JOIN cards c ON c.id = r.card_id
           WHERE (? IS NULL OR c.deck_id ${IN_SCOPE}) AND r.reviewed_at >= ? AND r.imported = 0
             AND ${SINCE_RESET}
           UNION ALL
           SELECT deck_id, kind FROM answers_of_deleted_cards
           WHERE (? IS NULL OR deck_id ${IN_SCOPE}) AND reviewed_at >= ? AND since_reset = 1
             AND deck_id IN (SELECT id FROM decks)
         ) GROUP BY deckId, kind`
      )
      .all(scope, scope, todayStart, scope, scope, todayStart) as QueueData['answered']
  }

  /**
   * What is left to study in a deck today, and the next card. As in Anki's v3 scheduler, reviews and then new
   * cards are taken in order while the card's deck and every deck above it have room in their daily limits;
   * the review limit also caps new cards, and new cards are taken deck by deck in tree order. New cards are
   * spread evenly between the reviews. A learning card due within the learn ahead limit is shown when nothing
   * else is left. Pass `tree` and `data` to count many decks with one read (see `queueData`). With `allow`, the
   * next card is looked for as if the deck had no reviews, or no new cards, left (the counts then differ).
   */
  studyQueue(
    deckId: number,
    now: number,
    todayStart: number,
    tree = this.deckTree(),
    data?: QueueData,
    allow = { review: true, new: true }
  ): { counts: Counts; card: StoredCard | null } {
    const ids = tree.subtree(deckId)
    if (data && ids.length === 1) return { counts: data.countLeaf(deckId, tree.config(deckId), allow), card: null }
    const inScope = new Set(ids)
    const own = data === undefined
    data ??= this.queueData(JSON.stringify(ids), now, todayStart)
    const { parentOf } = tree
    /** The deck and the decks above it, up to the studied one. */
    const pathOf = (id: number): number[] => {
      const path: number[] = []
      for (let d: number | null | undefined = id; d != null && inScope.has(d); d = d === deckId ? null : parentOf.get(d)) path.push(d)
      return path
    }

    const newLeft = new Map<number, number>()
    const reviewLeft = new Map<number, number>()
    for (const id of ids) {
      const config = tree.config(id)
      newLeft.set(id, config.newPerDay)
      reviewLeft.set(id, config.reviewsPerDay)
    }
    let newDone = 0
    let reviewDone = 0
    for (const { deckId: id, kind, n } of data.answered) {
      if (!inScope.has(id) || (kind !== 'new' && kind !== 'review')) continue
      if (kind === 'new') newDone += n
      else reviewDone += n
      for (const d of pathOf(id)) {
        if (kind === 'new') newLeft.set(d, newLeft.get(d)! - n)
        // new cards studied count against the review limit too
        reviewLeft.set(d, reviewLeft.get(d)! - n)
      }
    }
    const fits = (path: number[], limits: Map<number, number>[]): boolean => path.every((d) => limits.every((l) => l.get(d)! > 0))
    const take = (path: number[], limits: Map<number, number>[]): void => {
      for (const d of path) for (const l of limits) l.set(d, l.get(d)! - 1)
    }

    const reviews: QueueRow[] = []
    for (const row of allow.review ? data.reviews : []) {
      if (reviewLeft.get(deckId)! <= 0) break
      if (!inScope.has(row.deckId)) continue
      const path = pathOf(row.deckId)
      if (!fits(path, [reviewLeft])) continue
      take(path, [reviewLeft])
      reviews.push(row)
    }
    // new cards deck by deck in tree order, each deck's in the order they were added
    const position = new Map(ids.map((id, i) => [id, i]))
    const candidates = (allow.new ? data.fresh : []).filter((r) => inScope.has(r.deckId)).sort((a, b) => position.get(a.deckId)! - position.get(b.deckId)!)
    const fresh: QueueRow[] = []
    for (const row of candidates) {
      if (newLeft.get(deckId)! <= 0 || reviewLeft.get(deckId)! <= 0) break
      const path = pathOf(row.deckId)
      if (!fits(path, [newLeft, reviewLeft])) continue
      take(path, [newLeft, reviewLeft])
      fresh.push(row)
    }

    const counts: Counts = {
      new: fresh.length,
      learning: ids.reduce((n, id) => n + (data.learning.get(id) ?? 0), 0),
      review: reviews.length
    }
    if (!own) return { counts, card: null }

    const scope = JSON.stringify(ids)
    const learning = (until: number): StoredCard | null => {
      const row = this.db
        .prepare(`SELECT id FROM cards WHERE deck_id ${IN_SCOPE} AND suspended = 0 AND kind IN ${LEARNING} AND due <= ? ORDER BY due, id LIMIT 1`)
        .get(scope, until) as { id: number } | undefined
      return row ? this.getCard(row.id) : null
    }
    // the next new card comes when as large a share of today's new cards as of its reviews is done, so new
    // cards are spread over the reviews (Anki's "mix with reviews")
    const newTotal = newDone + fresh.length
    const reviewTotal = reviewDone + reviews.length
    const newTurn = fresh.length > 0 && (reviews.length === 0 || (newDone + 1) * reviewTotal < (reviewDone + 1) * newTotal)
    const pick = newTurn ? fresh[0] : (reviews[0] ?? fresh[0])
    const card = learning(now) ?? (pick ? this.getCard(pick.id) : null) ?? learning(now + LEARN_AHEAD_MS)
    return { counts, card }
  }

  private count(scope: string, where: string, ...params: number[]): number {
    const { n } = this.db
      .prepare(`SELECT COUNT(*) AS n FROM cards WHERE deck_id ${IN_SCOPE} AND suspended = 0 AND ${where}`)
      .get(scope, ...params) as { n: number }
    return n
  }

  /** When the next learning card beyond the learn ahead limit becomes due, to wait for it. */
  /** The soonest learning card that is not due yet in any of the decks (and the decks below them), in one query. */
  nextLearningAtIn(deckIds: readonly number[], now: number): number | null {
    const row = this.db
      .prepare(
        `SELECT MIN(due) AS due FROM cards
         WHERE deck_id ${IN_SCOPE} AND suspended = 0 AND kind IN ${LEARNING} AND due > ?`
      )
      .get(JSON.stringify(deckIds), now + LEARN_AHEAD_MS) as { due: number | null }
    return row.due
  }

  nextLearningAt(deckId: number, now: number): number | null {
    const row = this.db
      .prepare(
        `SELECT MIN(due) AS due FROM cards
         WHERE deck_id ${IN_SCOPE} AND suspended = 0 AND kind IN ${LEARNING} AND due > ?`
      )
      .get(this.scope(deckId), now + LEARN_AHEAD_MS) as { due: number | null }
    return row.due
  }

  /**
   * Saves an answer: the card's new state and a review. For a leech (`leech` says what to do with it) the tag and the
   * suspension are part of the same change, and the review records them, so undoing takes back exactly those. Returns the review's id.
   */
  saveAnswer(
    card: StoredCard,
    rating: Rating,
    next: CardState,
    due: number,
    now: number,
    takenMs: number,
    leech: 'tag' | 'suspend' | null = null
  ): number {
    return this.db.transaction(() => {
      this.db
        .prepare(`UPDATE cards SET state = ?, due = ?, reps = reps + 1, last_review = ? WHERE id = ?`)
        .run(JSON.stringify(next), due, now, card.id)
      const tagged = leech !== null && this.addTag(card.id, 'leech')
      const suspended = leech === 'suspend' && !card.suspended
      if (suspended) this.setSuspended([card.id], true)
      const { lastInsertRowid } = this.db
        .prepare(
          `INSERT INTO revlog (card_id, rating, reviewed_at, state_before, state_after, due, prev_due, prev_last_review, taken_ms, leech_tagged, leech_suspended, made_here)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
        )
        .run(
          card.id,
          rating,
          now,
          JSON.stringify(card.state),
          JSON.stringify(next),
          due,
          card.due,
          card.lastReview,
          takenMs,
          tagged ? 1 : 0,
          suspended ? 1 : 0
        )
      return Number(lastInsertRowid)
    })()
  }

  /**
   * The answers of each card since it was last reset, oldest first, by card id: of one card, or of every card.
   */
  reviewHistories(cardId: number | null = null): Map<number, PastAnswer[]> {
    const rows = this.db
      .prepare(
        `SELECT r.card_id AS cardId, r.rating, r.reviewed_at AS at, json_extract(r.state_before, '$.kind') AS kindBefore
         FROM revlog r JOIN cards c ON c.id = r.card_id
         WHERE ${SINCE_RESET} AND r.rating BETWEEN 1 AND 4 AND (? IS NULL OR r.card_id = ?)
         ORDER BY r.card_id, r.reviewed_at, r.id`
      )
      .all(cardId, cardId) as (PastAnswer & { cardId: number })[]
    const histories = new Map<number, PastAnswer[]>()
    for (const { cardId: id, ...answer } of rows) {
      const history = histories.get(id)
      if (history) history.push(answer)
      else histories.set(id, [answer])
    }
    return histories
  }

  /** How many answers there are since each card was last reset: at least as many as `reviewHistories` holds. */
  answerCount(): number {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS n FROM revlog r JOIN cards c ON c.id = r.card_id
         WHERE ${SINCE_RESET} AND r.rating BETWEEN 1 AND 4`
      )
      .get() as { n: number }
    return row.n
  }

  /**
   * The deck of every card that was answered, by card id: also of a card that is new again but keeps its answers, e.g.
   * one imported from Anki with its review history after it was reset there.
   */
  studiedCardDecks(): Map<number, number> {
    const rows = this.db.prepare(`SELECT id, deck_id AS deckId FROM cards WHERE id IN (SELECT card_id FROM revlog)`).all() as {
      id: number
      deckId: number
    }[]
    return new Map(rows.map((r) => [r.id, r.deckId]))
  }

  /** The scheduling state of every card that was studied. */
  studiedCardStates(): { id: number; deckId: number; state: CardState }[] {
    const rows = this.db.prepare(`SELECT id, deck_id AS deckId, state FROM cards WHERE kind != 'new'`).all() as {
      id: number
      deckId: number
      state: string
    }[]
    return rows.map((r) => ({ ...r, state: JSON.parse(r.state) as CardState }))
  }

  /** Replaces the scheduling state of cards, without touching when they are due. */
  setCardStates(cards: readonly { id: number; state: CardState }[]): void {
    const update = this.db.prepare(`UPDATE cards SET state = ? WHERE id = ?`)
    this.db.transaction(() => {
      for (const { id, state } of cards) update.run(JSON.stringify(state), id)
    })()
  }

  /** Moves a card's due date, and the one its latest answer recorded, e.g. when a plug-in adjusts the outcome. */
  adjustDue(cardId: number, due: number): void {
    this.db.transaction(() => {
      this.db.prepare(`UPDATE cards SET due = ? WHERE id = ?`).run(due, cardId)
      this.db
        .prepare(`UPDATE revlog SET due = ? WHERE id = (SELECT id FROM revlog WHERE card_id = ? AND imported = 0 ORDER BY reviewed_at DESC, id DESC LIMIT 1)`)
        .run(due, cardId)
    })()
  }

  /** SQLite's own check of the database file: "ok", or what is wrong. */
  integrity(): string {
    const result = this.db.pragma('integrity_check', { simple: true })
    const broken = this.db.pragma('foreign_key_check') as unknown[]
    return result === 'ok' && broken.length === 0 ? 'ok' : `${String(result)}${broken.length ? `; ${broken.length} broken references` : ''}`
  }

  undoAnswer(reviewId: number): boolean {
    return this.db.transaction(() => {
      const review = this.db.prepare(`${UNDOABLE_REVIEWS} AND r.id = ?`).get(reviewId) as UndoableReview | undefined
      return review !== undefined && this.takeBack(review)
    })()
  }

  undoLast(): boolean {
    return this.db.transaction(() => {
      const review = this.db.prepare(`${UNDOABLE_REVIEWS} ORDER BY r.reviewed_at DESC, r.id DESC LIMIT 1`).get() as UndoableReview | undefined
      return review !== undefined && this.takeBack(review)
    })()
  }

  private takeBack(review: UndoableReview): boolean {
    if (this.changedSince(review)) return false
    this.db
      .prepare(`UPDATE cards SET state = ?, due = ?, reps = MAX(reps - 1, 0), last_review = ? WHERE id = ?`)
      .run(review.state_before, review.prev_due ?? review.reviewed_at, review.prev_last_review, review.card_id)
    if (review.leech_tagged) this.removeTag(review.card_id, 'leech')
    if (review.leech_suspended) this.setSuspended([review.card_id], false)
    this.db.prepare(`DELETE FROM revlog WHERE id = ?`).run(review.id)
    return true
  }

  private changedSince(review: UndoableReview): boolean {
    if (review.card_last_review !== review.reviewed_at || review.card_due !== review.due) return true
    const newest = this.db.prepare(`SELECT id FROM revlog WHERE card_id = ? ORDER BY reviewed_at DESC, id DESC LIMIT 1`).get(review.card_id) as { id: number }
    return newest.id !== review.id
  }

  // --- stats ---

  /** The ids of a deck and its subdecks, of several decks each with its subdecks, as JSON; null for all decks. */
  private scopeOfDecks(deckId: number | readonly number[] | null): string | null {
    return Array.isArray(deckId) ? JSON.stringify((deckId as readonly number[]).flatMap((id) => JSON.parse(this.scope(id)) as number[])) : this.scopeOrNull(deckId as number | null)
  }

  cardStatRows(deckId: number | readonly number[] | null): CardStatRow[] {
    const scope = this.scopeOfDecks(deckId)
    const rows = this.db
      .prepare(
        `SELECT kind, json_extract(state, '$.scheduledDays') AS scheduledDays, suspended, due
         FROM cards WHERE (? IS NULL OR deck_id ${IN_SCOPE})`
      )
      .all(scope, scope) as (Omit<CardStatRow, 'suspended'> & { suspended: number })[]
    return rows.map((r) => ({ ...r, suspended: r.suspended === 1 }))
  }

  reviewStatRows(deckId: number | readonly number[] | null, since: number): ReviewStatRow[] {
    const scope = this.scopeOfDecks(deckId)
    const rows = this.db
      .prepare(
        `SELECT r.reviewed_at AS reviewedAt, r.rating, json_extract(r.state_before, '$.kind') AS kind
         FROM revlog r JOIN cards c ON c.id = r.card_id
         WHERE (? IS NULL OR c.deck_id ${IN_SCOPE}) AND r.reviewed_at >= ?
         UNION ALL
         SELECT reviewed_at, rating, kind FROM answers_of_deleted_cards
         WHERE (? IS NULL OR deck_id ${IN_SCOPE}) AND reviewed_at >= ?`
      )
      .all(scope, scope, since, scope, scope, since) as ReviewStatRow[]
    return rows
  }

  /** Every answer ever given in the deck and its subdecks, or in all decks. */
  heatmapRows(deckId: number | readonly number[] | null): HeatmapRow[] {
    const scope = this.scopeOfDecks(deckId)
    return this.db
      .prepare(
        `SELECT r.reviewed_at AS reviewedAt, r.taken_ms AS takenMs
         FROM revlog r JOIN cards c ON c.id = r.card_id
         WHERE (? IS NULL OR c.deck_id ${IN_SCOPE})
         UNION ALL
         SELECT reviewed_at, taken_ms FROM answers_of_deleted_cards
         WHERE (? IS NULL OR deck_id ${IN_SCOPE})`
      )
      .all(scope, scope, scope, scope) as HeatmapRow[]
  }

  // --- the card graph's memory ---

  graphMemory(key: string): GraphMemory | null {
    const row = this.db.prepare(`SELECT data FROM graph_memory WHERE key = ?`).get(key) as { data: string } | undefined
    // as it is used now, also when an earlier version stored it
    return row ? readMemory(JSON.parse(row.data)) : null
  }

  /** Forgets what the card graph remembers of decks that are gone (keys start with the deck id, or "all"). */
  pruneGraphMemory(): number {
    const { changes } = this.db
      .prepare(`DELETE FROM graph_memory WHERE key NOT LIKE 'decks %' AND substr(key, 1, instr(key, ':') - 1) NOT IN (SELECT CAST(id AS TEXT) FROM decks UNION SELECT 'all')`)
      .run()
    return Number(changes)
  }

  /** The ids of all cards. */
  allCardIds(): number[] {
    return (this.db.prepare(`SELECT id FROM cards`).all() as { id: number }[]).map((r) => r.id)
  }

  setGraphMemory(key: string, memory: GraphMemory): void {
    this.db
      .prepare(`INSERT INTO graph_memory (key, data) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET data = excluded.data`)
      .run(key, JSON.stringify(memory))
  }

  // --- settings ---

  settings(): Record<string, unknown> {
    const rows = this.db.prepare(`SELECT key, value FROM settings`).all() as { key: string; value: string }[]
    return Object.fromEntries(rows.map((r) => [r.key, JSON.parse(r.value) as unknown]))
  }

  setting(key: string): unknown {
    const row = this.db.prepare(`SELECT value FROM settings WHERE key = ?`).get(key) as { value: string } | undefined
    return row && (JSON.parse(row.value) as unknown)
  }

  setSetting(key: string, value: unknown): void {
    this.db
      .prepare(`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`)
      .run(key, JSON.stringify(value))
  }

  // --- data ---

  /** Copy the whole database to `file` (consistent even while the app is running). */
  // --- deck files (see deckFile.ts) ---

  /** Runs `fn` in one transaction. */
  transaction<R>(fn: () => R): R {
    return this.db.transaction(fn)()
  }

  /** Gives the decks and their cards an id for deck files where they have none yet. */
  ensureUids(deckIds: readonly number[]): void {
    const json = JSON.stringify(deckIds)
    this.db.transaction(() => {
      const decks = this.db.prepare(`SELECT id FROM decks WHERE uid IS NULL AND id IN (SELECT value FROM json_each(?))`).all(json) as { id: number }[]
      const setDeck = this.db.prepare(`UPDATE decks SET uid = ? WHERE id = ?`)
      for (const { id } of decks) setDeck.run(crypto.randomUUID(), id)
      const cards = this.db.prepare(`SELECT id FROM cards WHERE uid IS NULL AND deck_id IN (SELECT value FROM json_each(?))`).all(json) as { id: number }[]
      const setCard = this.db.prepare(`UPDATE cards SET uid = ? WHERE id = ?`)
      for (const { id } of cards) setCard.run(crypto.randomUUID(), id)
    })()
  }

  ensureCardUids(cardIds: readonly number[]): void {
    const rows = this.db.prepare(`SELECT id FROM cards WHERE uid IS NULL AND id IN (SELECT value FROM json_each(?))`).all(JSON.stringify(cardIds)) as { id: number }[]
    const set = this.db.prepare(`UPDATE cards SET uid = ? WHERE id = ?`)
    this.db.transaction(() => {
      for (const { id } of rows) set.run(crypto.randomUUID(), id)
    })()
  }

  /** The stored rows of these decks, in the order given. */
  deckRows(ids: readonly number[]): DeckSnapshot[] {
    const rows = this.db
      .prepare(`SELECT ${DECK_SNAPSHOT_COLUMNS} FROM decks WHERE id IN (SELECT value FROM json_each(?))`)
      .all(JSON.stringify(ids)) as DeckSnapshot[]
    return ids.map((id) => rows.find((r) => r.id === id)).filter((r): r is DeckSnapshot => !!r)
  }

  /** The stored rows of the cards in these decks, in creation order. */
  cardRows(deckIds: readonly number[]): CardSnapshot[] {
    return this.db
      .prepare(`SELECT ${SNAPSHOT_COLUMNS} FROM cards WHERE deck_id IN (SELECT value FROM json_each(?)) ORDER BY id`)
      .all(JSON.stringify(deckIds)) as CardSnapshot[]
  }

  /** The reviews of these cards, oldest first. */
  reviewRows(cardIds: readonly number[]): Record<string, unknown>[] {
    return this.db
      .prepare(`SELECT * FROM revlog WHERE card_id IN (SELECT value FROM json_each(?)) ORDER BY reviewed_at, id`)
      .all(JSON.stringify(cardIds)) as Record<string, unknown>[]
  }

  decksByUid(uids: readonly string[]): Map<string, DeckSnapshot> {
    const rows = this.db
      .prepare(`SELECT ${DECK_SNAPSHOT_COLUMNS} FROM decks WHERE uid IN (SELECT value FROM json_each(?))`)
      .all(JSON.stringify(uids)) as DeckSnapshot[]
    return new Map(rows.map((r) => [r.uid!, r]))
  }

  /** The cards with these ids, and whether they have been answered. */
  cardsByUid(uids: readonly string[]): Map<string, CardSnapshot & { answers: number }> {
    const rows = this.db
      .prepare(
        `SELECT ${SNAPSHOT_COLUMNS}, (SELECT COUNT(*) FROM revlog WHERE card_id = cards.id) AS answers
         FROM cards WHERE uid IN (SELECT value FROM json_each(?))`
      )
      .all(JSON.stringify(uids)) as (CardSnapshot & { answers: number })[]
    return new Map(rows.map((r) => [r.uid!, r]))
  }

  /** Whether a deck of that name is below `parentId` (null: at the top level). */
  hasDeckNamed(parentId: number | null, name: string): boolean {
    return this.findDeck(parentId, name) !== undefined
  }

  insertDeck(row: Omit<DeckSnapshot, 'id'>): number {
    const { lastInsertRowid } = this.db
      .prepare(
        `INSERT INTO decks (parent_id, name, config, created_at, icon, cover, description, dashboard, uid, origin, base)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(row.parent_id, row.name, row.config, row.created_at, row.icon, row.cover, row.description, row.dashboard, row.uid, row.origin, row.base)
    return Number(lastInsertRowid)
  }

  /** Changes a deck's content (not its place in the tree). */
  updateDeckContent(id: number, d: Pick<DeckSnapshot, 'name' | 'config' | 'icon' | 'cover' | 'description' | 'dashboard' | 'origin' | 'base'>): void {
    this.db
      .prepare(`UPDATE decks SET name = ?, config = ?, icon = ?, cover = ?, description = ?, dashboard = ?, origin = ?, base = ? WHERE id = ?`)
      .run(d.name, d.config, d.icon, d.cover, d.description, d.dashboard, d.origin, d.base, id)
  }

  /** Adds a new card with its id from a deck file. */
  insertCard(fields: CardFields, uid: string, origin: string, now: number): number {
    const card = this.addCard(fields, now)
    this.db.prepare(`UPDATE cards SET uid = ?, origin = ? WHERE id = ?`).run(uid, origin, card.id)
    return card.id
  }

  /** Changes a card's content and deck; its schedule stays. */
  updateCardContent(id: number, fields: CardFields, origin: string): void {
    if (fields.variants) this.setVariants(id, fields.variants)
    this.db
      .prepare(`UPDATE cards SET deck_id = ?, front = ?, back = ?, tags = ?, origin = ? WHERE id = ?`)
      .run(fields.deckId, fields.front, fields.back, fields.tags, origin, id)
  }

  setCardOrigin(id: number, origin: string): void {
    this.db.prepare(`UPDATE cards SET origin = ? WHERE id = ?`).run(origin, id)
  }

  /** Sets a card's schedule and adds its answers, from a deck file. */
  setProgress(cardId: number, p: StoredProgress): void {
    this.db
      .prepare(`UPDATE cards SET state = ?, due = ?, reps = ?, last_review = ?, suspended = ? WHERE id = ?`)
      .run(JSON.stringify(p.state), p.due, p.reps, p.lastReview, p.suspended ? 1 : 0, cardId)
    const insert = this.db.prepare(
      `INSERT INTO revlog (card_id, rating, reviewed_at, state_before, state_after, due, prev_due, prev_last_review, taken_ms, imported)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
    )
    for (const r of p.reviews) {
      insert.run(cardId, r.rating, r.reviewedAt, JSON.stringify(r.stateBefore), JSON.stringify(r.stateAfter), r.due, r.prevDue, r.prevLastReview, r.takenMs)
    }
  }

  /**
   * Takes back an import: deletes the cards and decks it added and puts the changed cards (with their reviews) and
   * decks back. Added decks the user has put other cards or decks into since stay.
   */
  undoImport(undo: { cards: CardsSnapshot; decks: readonly DeckSnapshot[]; addedCards: readonly number[]; addedDecks: readonly number[] }): void {
    this.db.transaction(() => {
      this.deleteCards(undo.addedCards)
      // the reviews an import added to existing cards; the snapshot brings back the ones from before
      this.db.prepare(`DELETE FROM revlog WHERE card_id IN (SELECT value FROM json_each(?))`).run(JSON.stringify(undo.cards.cards.map((c) => c.id)))
      this.restoreCards(undo.cards)
      const columns = DECK_SNAPSHOT_COLUMNS.split(',').map((c) => c.trim() as keyof DeckSnapshot)
      const put = this.db.prepare(
        `UPDATE decks SET ${columns.filter((c) => c !== 'id' && c !== 'parent_id').map((c) => `${c} = ?`).join(', ')} WHERE id = ?`
      )
      for (const d of undo.decks) put.run(...columns.filter((c) => c !== 'id' && c !== 'parent_id').map((c) => d[c]), d.id)
      const drop = this.db.prepare(
        `DELETE FROM decks WHERE id = ? AND NOT EXISTS (SELECT 1 FROM cards WHERE deck_id = ?) AND NOT EXISTS (SELECT 1 FROM decks WHERE parent_id = ?)`
      )
      // subdecks first
      for (const id of [...undo.addedDecks].reverse()) drop.run(id, id, id)
    })()
  }

  backup(file: string): Promise<void> {
    // a backup first removes its target, which must not be the database itself
    if (this.file !== null && canonical(file) === canonical(this.file)) return Promise.reject(new Error('A backup cannot replace the database it copies'))
    return this.db.backup(file)
  }

  /** A number that changes when another connection wrote to the database: another program, or another BrainSpace. */
  dataVersion(): number {
    return Number(this.db.pragma('data_version', { simple: true }))
  }

  close(): void {
    this.db.close()
  }
}
