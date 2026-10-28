import Database from 'better-sqlite3'
import type { CardKind, Counts } from '../shared/api'
import type { ImportRow } from '../shared/csv'
import { reviewStateOf, type CardState, type Rating } from '../shared/scheduler'
import type { CardStatRow, ReviewStatRow } from './stats'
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
}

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

const CARD_SELECT = `SELECT c.*, d.name AS deck_name FROM cards c JOIN decks d ON d.id = c.deck_id`
const LEARNING = `('learning', 'relearning')`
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
  }

  // --- decks ---

  listDecks(): DeckRow[] {
    return this.db.prepare(`SELECT id, name FROM decks ORDER BY name`).all() as DeckRow[]
  }

  createDeck(name: string, now: number): DeckRow {
    const { lastInsertRowid } = this.db
      .prepare(`INSERT INTO decks (name, created_at) VALUES (?, ?)`)
      .run(name, now)
    return { id: Number(lastInsertRowid), name }
  }

  getOrCreateDeck(name: string, now: number): { deck: DeckRow; created: boolean } {
    const found = this.db.prepare(`SELECT id, name FROM decks WHERE name = ?`).get(name) as
      | DeckRow
      | undefined
    return found ? { deck: found, created: false } : { deck: this.createDeck(name, now), created: true }
  }

  renameDeck(id: number, name: string): void {
    this.db.prepare(`UPDATE decks SET name = ? WHERE id = ?`).run(name, id)
  }

  /** Deletes the deck and its cards. The last deck cannot be deleted. */
  deleteDeck(id: number): void {
    this.db.transaction(() => {
      const { n } = this.db.prepare(`SELECT COUNT(*) AS n FROM decks`).get() as { n: number }
      if (n <= 1) throw new Error('Cannot delete the last deck')
      this.db.prepare(`DELETE FROM cards WHERE deck_id = ?`).run(id)
      this.db.prepare(`DELETE FROM decks WHERE id = ?`).run(id)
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

  deleteCard(id: number): void {
    this.db.prepare(`DELETE FROM cards WHERE id = ?`).run(id)
  }

  setSuspended(id: number, suspended: boolean): void {
    this.db.prepare(`UPDATE cards SET suspended = ? WHERE id = ?`).run(suspended ? 1 : 0, id)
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
         WHERE (? IS NULL OR c.deck_id = ?)
           AND (c.front LIKE ? ESCAPE '\\' OR c.back LIKE ? ESCAPE '\\' OR c.tags LIKE ? ESCAPE '\\')
         ORDER BY c.id DESC LIMIT ?`
      )
      .all(deckId, deckId, like, like, like, limit) as CardRow[]
    return rows.map(toCard)
  }

  /** Every card of a deck, or of all decks, in creation order. */
  cardsForExport(deckId: number | null): StoredCard[] {
    const rows = this.db
      .prepare(`${CARD_SELECT} WHERE (? IS NULL OR c.deck_id = ?) ORDER BY c.id`)
      .all(deckId, deckId) as CardRow[]
    return rows.map(toCard)
  }

  /** Imports into `deckId`, or into the deck named by each row. Exact duplicates are skipped. */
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
          const { deck, created } = this.getOrCreateDeck(row.deck, now)
          target = deck.id
          if (created) decksCreated++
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

  cardCount(deckId: number): number {
    const { n } = this.db.prepare(`SELECT COUNT(*) AS n FROM cards WHERE deck_id = ?`).get(deckId) as {
      n: number
    }
    return n
  }

  // --- studying ---

  private countToday(deckId: number, since: number, kind: CardKind): number {
    const { n } = this.db
      .prepare(
        `SELECT COUNT(*) AS n FROM revlog r JOIN cards c ON c.id = r.card_id
         WHERE c.deck_id = ? AND r.reviewed_at >= ? AND json_extract(r.state_before, '$.kind') = ?`
      )
      .get(deckId, since, kind) as { n: number }
    return n
  }

  private count(deckId: number, where: string, ...params: number[]): number {
    const { n } = this.db
      .prepare(`SELECT COUNT(*) AS n FROM cards WHERE deck_id = ? AND suspended = 0 AND ${where}`)
      .get(deckId, ...params) as { n: number }
    return n
  }

  /** What is left to study today, after the deck's daily limits. */
  deckCounts(deckId: number, now: number, todayStart: number, config: DeckConfig): Counts {
    const newLeft = Math.max(config.newPerDay - this.countToday(deckId, todayStart, 'new'), 0)
    const reviewsLeft = Math.max(config.reviewsPerDay - this.countToday(deckId, todayStart, 'review'), 0)
    return {
      new: Math.min(this.count(deckId, `kind = 'new'`), newLeft),
      learning: this.count(deckId, `kind IN ${LEARNING} AND due <= ?`, now),
      review: Math.min(this.count(deckId, `kind = 'review' AND due <= ?`, now), reviewsLeft)
    }
  }

  /** Next card to study: learning cards first, then reviews, then new cards. */
  nextCard(deckId: number, now: number, todayStart: number, config: DeckConfig): StoredCard | null {
    const first = (where: string, order: string, ...params: number[]): StoredCard | null => {
      const row = this.db
        .prepare(
          `${CARD_SELECT} WHERE c.deck_id = ? AND c.suspended = 0 AND ${where} ORDER BY ${order} LIMIT 1`
        )
        .get(deckId, ...params) as CardRow | undefined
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
         WHERE deck_id = ? AND suspended = 0 AND kind IN ${LEARNING} AND due > ?`
      )
      .get(deckId, now) as { due: number | null }
    return row.due
  }

  saveAnswer(card: StoredCard, rating: Rating, next: CardState, due: number, now: number): void {
    this.db.transaction(() => {
      this.db
        .prepare(`UPDATE cards SET state = ?, due = ?, reps = reps + 1, last_review = ? WHERE id = ?`)
        .run(JSON.stringify(next), due, now, card.id)
      this.db
        .prepare(
          `INSERT INTO revlog (card_id, rating, reviewed_at, state_before, state_after, due, prev_due, prev_last_review)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          card.id,
          rating,
          now,
          JSON.stringify(card.state),
          JSON.stringify(next),
          due,
          card.due,
          card.lastReview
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
         FROM cards WHERE (? IS NULL OR deck_id = ?)`
      )
      .all(deckId, deckId) as (Omit<CardStatRow, 'suspended'> & { suspended: number })[]
    return rows.map((r) => ({ ...r, suspended: r.suspended === 1 }))
  }

  reviewStatRows(deckId: number | null, since: number): ReviewStatRow[] {
    const rows = this.db
      .prepare(
        `SELECT r.reviewed_at AS reviewedAt, r.rating, json_extract(r.state_before, '$.kind') AS kind
         FROM revlog r JOIN cards c ON c.id = r.card_id
         WHERE (? IS NULL OR c.deck_id = ?) AND r.reviewed_at >= ?`
      )
      .all(deckId, deckId, since) as ReviewStatRow[]
    return rows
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
