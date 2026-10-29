import Database from 'better-sqlite3'
import type { CardKind, CardProgress, Counts } from '../shared/api'
import type { ImportRow } from '../shared/csv'
import { reviewStateOf, type CardState, type Rating } from '../shared/scheduler'
import { MATURE_DAYS, type CardStatRow, type HeatmapRow, type ReviewStatRow } from './stats'
import { DEFAULT_CONFIG, type DeckConfig, type ScheduledCard } from './study'

interface CardRow {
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
  deck_name?: string
}

export interface StoredCard extends ScheduledCard {
  deckId: number
  deckName: string
  front: string
  back: string
  tags: string
  suspended: boolean
  due: number
}

export interface DeckRow {
  id: number
  name: string
  parentId: number | null
  icon: string | null
  cover: string | null
}

/** Anki's separator between deck levels, e.g. `Semester 1::Math::Analysis`. */
export const PATH_SEPARATOR = '::'

export const splitPath = (path: string): string[] =>
  path
    .split(PATH_SEPARATOR)
    .map((part) => part.trim())
    .filter(Boolean)

export interface CardFields {
  deckId: number
  front: string
  back: string
  tags: string
}

const toCard = (row: CardRow): StoredCard => ({
  id: row.id,
  deckId: row.deck_id,
  deckName: row.deck_name ?? '',
  front: row.front,
  back: row.back,
  tags: row.tags,
  suspended: row.suspended === 1,
  state: JSON.parse(row.state) as CardState,
  due: row.due,
  reps: row.reps,
  lastReview: row.last_review
})

export const lapsesOf = (card: StoredCard): number => reviewStateOf(card.state)?.lapses ?? 0
export const kindOf = (card: StoredCard): CardKind => card.state.kind

const CARD_SELECT = `SELECT c.*, p.path AS deck_name FROM cards c JOIN deck_paths p ON p.id = c.deck_id`
/** Matches a deck and its subdecks; the parameter is a JSON array of deck ids (see `scope`). */
const IN_SCOPE = `IN (SELECT value FROM json_each(?))`
const LEARNING = `('learning', 'relearning')`
const DECK_COLUMNS = `id, name, parent_id AS parentId, icon, cover`
/** Every stored column of a card (`kind` is computed from `state`). */
const SNAPSHOT_COLUMNS = `id, deck_id, front, back, tags, suspended, state, due, reps, last_review, created_at`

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
}
const escapeLike = (s: string): string => s.replace(/[\\%_]/g, (m) => `\\${m}`)

export class Store {
  private readonly db: Database.Database

  constructor(file: string) {
    this.db = new Database(file)
    this.db.pragma('journal_mode = WAL')
    this.migrate()
  }

  private migrate(): void {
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
        // restored, and its review history (which is kept) never ends up on another card.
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
          INSERT INTO cards_new (${SNAPSHOT_COLUMNS}) SELECT ${SNAPSHOT_COLUMNS} FROM cards;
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
    this.db.exec(`
      CREATE TEMP VIEW IF NOT EXISTS deck_paths AS
        WITH RECURSIVE paths (id, path) AS (
          SELECT id, name FROM decks WHERE parent_id IS NULL
          UNION ALL
          SELECT d.id, p.path || '${PATH_SEPARATOR}' || d.name FROM decks d JOIN paths p ON d.parent_id = p.id
        )
        SELECT id, path FROM paths
    `)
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

  /** Sets the deck's icon and dashboard background; null removes them. */
  setDeckLook(id: number, icon: string | null, cover: string | null): void {
    this.db.prepare(`UPDATE decks SET icon = ?, cover = ? WHERE id = ?`).run(icon, cover, id)
  }

  /** Cards of the deck and its subdecks by how well they are known. */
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
    return { id: Number(lastInsertRowid), name, parentId, icon: null, cover: null }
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

  /** Moves the deck, with its subdecks and cards, below `parentId` (null: top level). */
  moveDeck(id: number, parentId: number | null): void {
    if (parentId !== null && this.subtree(id).includes(parentId))
      throw new Error('A deck cannot be moved into itself or one of its subdecks')
    this.db.prepare(`UPDATE decks SET parent_id = ? WHERE id = ?`).run(parentId, id)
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
    return { ...DEFAULT_CONFIG, ...(JSON.parse(row.config) as Partial<DeckConfig>) }
  }

  setDeckConfig(id: number, overrides: Partial<DeckConfig>): void {
    const merged = { ...(JSON.parse(this.rawConfig(id)) as Partial<DeckConfig>), ...overrides }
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
        `INSERT INTO cards (deck_id, front, back, tags, state, due, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(fields.deckId, fields.front, fields.back, fields.tags, JSON.stringify(state), now, now)
    return this.getCard(Number(lastInsertRowid))!
  }

  getCard(id: number): StoredCard | null {
    const row = this.db.prepare(`${CARD_SELECT} WHERE c.id = ?`).get(id) as CardRow | undefined
    return row ? toCard(row) : null
  }

  updateCard(id: number, fields: CardFields): void {
    this.db
      .prepare(`UPDATE cards SET deck_id = ?, front = ?, back = ?, tags = ? WHERE id = ?`)
      .run(fields.deckId, fields.front, fields.back, fields.tags, id)
  }

  /** The stored rows of these cards, to undo a change by putting them back with `restoreCards`. */
  snapshot(ids: readonly number[]): CardSnapshot[] {
    return this.db
      .prepare(`SELECT ${SNAPSHOT_COLUMNS} FROM cards WHERE id IN (SELECT value FROM json_each(?))`)
      .all(JSON.stringify(ids)) as CardSnapshot[]
  }

  /** Puts cards back as they were in the snapshot, whether they were changed or deleted since. */
  restoreCards(rows: readonly CardSnapshot[]): void {
    const insert = this.db.prepare(
      `INSERT OR REPLACE INTO cards (${SNAPSHOT_COLUMNS}) VALUES (${SNAPSHOT_COLUMNS.split(',').map(() => '?').join(', ')})`
    )
    this.db.transaction(() => {
      for (const row of rows) insert.run(...SNAPSHOT_COLUMNS.split(',').map((c) => row[c.trim() as keyof CardSnapshot]))
    })()
  }

  /** Deletes the cards; their review history stays, so they can be restored. */
  deleteCards(ids: readonly number[]): void {
    this.db.prepare(`DELETE FROM cards WHERE id IN (SELECT value FROM json_each(?))`).run(JSON.stringify(ids))
  }

  setSuspended(ids: readonly number[], suspended: boolean): void {
    this.db
      .prepare(`UPDATE cards SET suspended = ? WHERE id IN (SELECT value FROM json_each(?))`)
      .run(suspended ? 1 : 0, JSON.stringify(ids))
  }

  /** Make the card new again, at the end of the new queue. Its revlog is kept. */
  resetCard(id: number, now: number): void {
    const { n } = this.db.prepare(`SELECT COUNT(*) AS n FROM cards`).get() as { n: number }
    const state: CardState = { kind: 'new', position: n }
    this.db
      .prepare(`UPDATE cards SET state = ?, due = ?, reps = 0, last_review = NULL WHERE id = ?`)
      .run(JSON.stringify(state), now, id)
  }

  search(query: string, deckId: number | null, limit: number): StoredCard[] {
    const like = `%${escapeLike(query.trim())}%`
    const rows = this.db
      .prepare(
        `${CARD_SELECT}
         WHERE (? IS NULL OR c.deck_id ${IN_SCOPE})
           AND (c.front LIKE ? ESCAPE '\\' OR c.back LIKE ? ESCAPE '\\' OR c.tags LIKE ? ESCAPE '\\')
         ORDER BY c.id DESC LIMIT ?`
      )
      .all(deckId, this.scopeOrNull(deckId), like, like, like, limit) as CardRow[]
    return rows.map(toCard)
  }

  /** Every card of a deck and its subdecks, or of all decks, in creation order. */
  cardsForExport(deckId: number | null): StoredCard[] {
    const rows = this.db
      .prepare(`${CARD_SELECT} WHERE (? IS NULL OR c.deck_id ${IN_SCOPE}) ORDER BY c.id`)
      .all(deckId, this.scopeOrNull(deckId)) as CardRow[]
    return rows.map(toCard)
  }

  /** Imports into `deckId`, or into the deck named by each row (an Anki-style path). Exact duplicates are skipped. */
  importCards(
    rows: readonly ImportRow[],
    deckId: number,
    now: number
  ): { added: number; duplicates: number; decksCreated: number } {
    const exists = this.db.prepare(
      `SELECT 1 FROM cards WHERE deck_id = ? AND front = ? AND back = ? LIMIT 1`
    )
    let added = 0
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
        if (exists.get(target, row.front, row.back)) {
          duplicates++
          continue
        }
        this.addCard({ deckId: target, front: row.front, back: row.back, tags: row.tags }, now)
        added++
      }
    })()
    return { added, duplicates, decksCreated }
  }

  /** Cards in the deck and its subdecks. */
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
  // A deck is studied together with its subdecks, within the deck's own daily limits.

  private countToday(scope: string, since: number, kind: CardKind): number {
    const { n } = this.db
      .prepare(
        `SELECT COUNT(*) AS n FROM revlog r JOIN cards c ON c.id = r.card_id
         WHERE c.deck_id ${IN_SCOPE} AND r.reviewed_at >= ? AND json_extract(r.state_before, '$.kind') = ?`
      )
      .get(scope, since, kind) as { n: number }
    return n
  }

  private count(scope: string, where: string, ...params: number[]): number {
    const { n } = this.db
      .prepare(`SELECT COUNT(*) AS n FROM cards WHERE deck_id ${IN_SCOPE} AND suspended = 0 AND ${where}`)
      .get(scope, ...params) as { n: number }
    return n
  }

  /** What is left to study today, after the deck's daily limits. */
  deckCounts(deckId: number, now: number, todayStart: number, config: DeckConfig): Counts {
    const scope = this.scope(deckId)
    const newLeft = Math.max(config.newPerDay - this.countToday(scope, todayStart, 'new'), 0)
    const reviewsLeft = Math.max(config.reviewsPerDay - this.countToday(scope, todayStart, 'review'), 0)
    return {
      new: Math.min(this.count(scope, `kind = 'new'`), newLeft),
      learning: this.count(scope, `kind IN ${LEARNING} AND due <= ?`, now),
      review: Math.min(this.count(scope, `kind = 'review' AND due <= ?`, now), reviewsLeft)
    }
  }

  /** Next card to study: learning cards first, then reviews, then new cards. */
  nextCard(deckId: number, now: number, todayStart: number, config: DeckConfig): StoredCard | null {
    const scope = this.scope(deckId)
    const first = (where: string, order: string, ...params: number[]): StoredCard | null => {
      const row = this.db
        .prepare(
          `${CARD_SELECT} WHERE c.deck_id ${IN_SCOPE} AND c.suspended = 0 AND ${where} ORDER BY ${order} LIMIT 1`
        )
        .get(scope, ...params) as CardRow | undefined
      return row ? toCard(row) : null
    }
    const counts = this.deckCounts(deckId, now, todayStart, config)
    return (
      first(`c.kind IN ${LEARNING} AND c.due <= ?`, 'c.due, c.id', now) ??
      (counts.review > 0 ? first(`c.kind = 'review' AND c.due <= ?`, 'c.due, c.id', now) : null) ??
      (counts.new > 0 ? first(`c.kind = 'new'`, 'c.id') : null)
    )
  }

  nextLearningAt(deckId: number, now: number): number | null {
    const row = this.db
      .prepare(
        `SELECT MIN(due) AS due FROM cards
         WHERE deck_id ${IN_SCOPE} AND suspended = 0 AND kind IN ${LEARNING} AND due > ?`
      )
      .get(this.scope(deckId), now) as { due: number | null }
    return row.due
  }

  saveAnswer(card: StoredCard, rating: Rating, next: CardState, due: number, now: number, takenMs: number): void {
    this.db.transaction(() => {
      this.db
        .prepare(`UPDATE cards SET state = ?, due = ?, reps = reps + 1, last_review = ? WHERE id = ?`)
        .run(JSON.stringify(next), due, now, card.id)
      this.db
        .prepare(
          `INSERT INTO revlog (card_id, rating, reviewed_at, state_before, state_after, due, prev_due, prev_last_review, taken_ms)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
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
          takenMs
        )
    })()
  }

  /** Revert the most recent answer. Returns the card it belonged to, or null if there is none. */
  undoLast(): { cardId: number; deckId: number } | null {
    return this.db.transaction(() => {
      const row = this.db.prepare(`SELECT * FROM revlog ORDER BY id DESC LIMIT 1`).get() as
        | {
            id: number
            card_id: number
            reviewed_at: number
            state_before: string
            prev_due: number | null
            prev_last_review: number | null
          }
        | undefined
      if (!row) return null
      this.db
        .prepare(
          `UPDATE cards SET state = ?, due = ?, reps = MAX(reps - 1, 0), last_review = ? WHERE id = ?`
        )
        .run(row.state_before, row.prev_due ?? row.reviewed_at, row.prev_last_review, row.card_id)
      this.db.prepare(`DELETE FROM revlog WHERE id = ?`).run(row.id)
      const card = this.getCard(row.card_id)!
      return { cardId: card.id, deckId: card.deckId }
    })()
  }

  // --- stats ---

  cardStatRows(deckId: number | null): CardStatRow[] {
    const rows = this.db
      .prepare(
        `SELECT kind, json_extract(state, '$.scheduledDays') AS scheduledDays, suspended, due
         FROM cards WHERE (? IS NULL OR deck_id ${IN_SCOPE})`
      )
      .all(deckId, this.scopeOrNull(deckId)) as (Omit<CardStatRow, 'suspended'> & { suspended: number })[]
    return rows.map((r) => ({ ...r, suspended: r.suspended === 1 }))
  }

  reviewStatRows(deckId: number | null, since: number): ReviewStatRow[] {
    const rows = this.db
      .prepare(
        `SELECT r.reviewed_at AS reviewedAt, r.rating, json_extract(r.state_before, '$.kind') AS kind
         FROM revlog r JOIN cards c ON c.id = r.card_id
         WHERE (? IS NULL OR c.deck_id ${IN_SCOPE}) AND r.reviewed_at >= ?`
      )
      .all(deckId, this.scopeOrNull(deckId), since) as ReviewStatRow[]
    return rows
  }

  /** Every answer ever given in the deck and its subdecks, or in all decks. */
  heatmapRows(deckId: number | null): HeatmapRow[] {
    return this.db
      .prepare(
        `SELECT r.reviewed_at AS reviewedAt, r.taken_ms AS takenMs
         FROM revlog r JOIN cards c ON c.id = r.card_id
         WHERE (? IS NULL OR c.deck_id ${IN_SCOPE})`
      )
      .all(deckId, this.scopeOrNull(deckId)) as HeatmapRow[]
  }

  // --- settings ---

  settings(): Record<string, unknown> {
    const rows = this.db.prepare(`SELECT key, value FROM settings`).all() as { key: string; value: string }[]
    return Object.fromEntries(rows.map((r) => [r.key, JSON.parse(r.value) as unknown]))
  }

  setSetting(key: string, value: unknown): void {
    this.db
      .prepare(`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`)
      .run(key, JSON.stringify(value))
  }

  // --- data ---

  /** Copy the whole database to `file` (consistent even while the app is running). */
  backup(file: string): Promise<unknown> {
    return this.db.backup(file)
  }

  close(): void {
    this.db.close()
  }
}
