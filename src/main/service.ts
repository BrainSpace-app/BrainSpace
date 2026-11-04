import type {
  CardInput,
  CardRecord,
  CardView,
  DeckFileChoices,
  DeckFileOptions,
  DeckFileResult,
  DeckInfo,
  DeckLook,
  DeckOptions,
  ExportResult,
  ImportProgress,
  ImportResult,
  StudySession
} from '../shared/api'
import { cardsFromRows, normalizeTags, parseCsv, toCsv } from '../shared/csv'
import type { Rating } from '../shared/scheduler'
import { PATH_SEPARATOR, Store, kindOf, lapsesOf, type CardsSnapshot, type DeckRow, type DeckSnapshot, type StoredCard } from './db'
import { applyImport, packDeck, type DeckFile, type ImportUndo } from './deckFile'
import type { MediaStore } from './media'
import { computeHeatmap, computeStats, type Heatmap, type Stats } from './stats'
import {
  DEFAULT_CONFIG,
  RATING_KEYS,
  dayStart,
  describeInterval,
  dueAt,
  schedulingStates
} from './study'

/** Cards per search; the list asks for more as it scrolls. */
/** The decks studying was started in, newest first. */
const RECENT_SETTING = 'recentDecks'
const SEARCH_LIMIT = 200
const SEARCH_MAX = 20_000
const MAX_ANSWER_MS = 60_000
const UNDO_LIMIT = 50

const cleanName = (name: string): string => {
  const trimmed = name.trim()
  if (!trimmed) throw new Error('Name cannot be empty')
  return trimmed
}

function cleanCard(input: CardInput): CardInput {
  const front = input.front.trim()
  const back = input.back.trim()
  if (!front || !back) throw new Error('Front and back cannot be empty')
  return { deckId: input.deckId, front, back, tags: normalizeTags(input.tags) }
}

function cleanSteps(steps: number[]): number[] {
  const clean = steps.filter((s) => Number.isFinite(s) && s > 0)
  if (clean.length !== steps.length) throw new Error('Steps must be positive numbers of minutes')
  return clean
}

const view = ({ id, front, back }: StoredCard): CardView => ({ id, front, back })

const record = (card: StoredCard): CardRecord => ({
  ...view(card),
  deckId: card.deckId,
  deckName: card.deckName,
  tags: card.tags,
  suspended: card.suspended,
  kind: kindOf(card),
  due: card.due,
  reps: card.reps,
  lapses: lapsesOf(card)
})

/** What an undo puts back: cards, and for a deleted deck also the deck and its subdecks; or what an import did. */
type Snapshot = { cards: CardsSnapshot; decks?: DeckSnapshot[] } | { imported: ImportUndo }

/** The app's operations, independent of Electrobun so they can be tested. */
export class Service {
  private readonly undoStack = new Map<number, Snapshot>()
  private lastToken = 0

  constructor(
    private readonly store: Store,
    private readonly clock: () => number = Date.now
  ) {}

  // --- decks ---

  /** Every deck in tree order: each deck is followed by its subdecks, siblings sorted by name. */
  decks(): DeckInfo[] {
    const now = this.clock()
    const children = new Map<number | null, DeckRow[]>()
    for (const deck of this.store.listDecks()) {
      children.set(deck.parentId, [...(children.get(deck.parentId) ?? []), deck])
    }
    const out: DeckInfo[] = []
    // one read for all decks' counts
    const tree = this.store.deckTree()
    const queues = this.store.queueData(null, now, dayStart(now, DEFAULT_CONFIG.rolloverHour))
    const visit = (parentId: number | null, parentPath: string, depth: number): void => {
      const siblings = (children.get(parentId) ?? []).sort((a, b) =>
        a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
      )
      for (const { id, name, icon, cover, description, dashboard } of siblings) {
        const config = tree.config(id)
        const path = parentPath ? parentPath + PATH_SEPARATOR + name : name
        out.push({
          id,
          name,
          parentId,
          path,
          depth,
          showQuestionWithAnswer: config.showQuestionWithAnswer,
          icon,
          cover,
          description,
          dashboard: dashboard ? (JSON.parse(dashboard) as unknown) : null,
          progress: this.store.deckProgress(id),
          counts: this.store.studyQueue(id, now, dayStart(now, config.rolloverHour), tree, queues).counts,
          total: this.store.cardCount(id)
        })
        visit(id, path, depth + 1)
      }
    }
    visit(null, '', 0)
    return out
  }

  /** Creates a deck, below `parentId` if given. `Semester 1::Math` creates both levels, like in Anki. */
  createDeck(name: string, parentId: number | null = null): DeckInfo {
    const deck = this.guardDuplicate(() => this.store.createPath(cleanName(name), parentId, this.clock()))
    return this.decks().find((d) => d.id === deck.id)!
  }

  renameDeck(id: number, name: string): void {
    if (name.includes(PATH_SEPARATOR)) throw new Error(`Deck names cannot contain "${PATH_SEPARATOR}"`)
    this.guardDuplicate(() => this.store.renameDeck(id, cleanName(name)))
  }

  setDeckLook(id: number, look: DeckLook): void {
    const icon = look.icon?.trim() || null
    if (icon && [...new Intl.Segmenter().segment(icon)].length > 2) throw new Error('Choose a single emoji as icon')
    const description = (look.description ?? '').trim()
    if (description.length > 5000) throw new Error('The description is too long (5000 characters at most)')
    this.store.setDeckLook(id, icon, look.cover || null, description)
  }

  /** The deck's own dashboard layout; null goes back to the default one. */
  setDeckDashboard(id: number, layout: unknown): void {
    const json = layout === null || layout === undefined ? null : JSON.stringify(layout)
    if (json && json.length > 1_000_000) throw new Error('The dashboard layout is too large')
    this.store.setDeckDashboard(id, json)
  }

  /** Moves a deck with everything in it below another deck, or to the top level. */
  moveDeck(id: number, parentId: number | null): void {
    this.guardDuplicate(() => this.store.moveDeck(id, parentId))
  }

  /** Deletes the deck with its subdecks and cards; returns a token for `undoChange`. */
  deleteDeck(id: number): number {
    const snapshot = this.store.deckSnapshot(id)
    this.store.deleteDeck(id)
    return this.remember(snapshot)
  }

  getDeckOptions(id: number): DeckOptions {
    const c = this.store.deckConfig(id)
    return {
      newPerDay: c.newPerDay,
      reviewsPerDay: c.reviewsPerDay,
      desiredRetention: c.desiredRetention,
      learnSteps: c.learnSteps,
      relearnSteps: c.relearnSteps,
      fsrs: c.fsrs,
      showQuestionWithAnswer: c.showQuestionWithAnswer,
      leechAction: c.leechAction
    }
  }

  setDeckOptions(id: number, o: DeckOptions): void {
    if (!Number.isInteger(o.newPerDay) || o.newPerDay < 0) throw new Error('New cards/day must be 0 or more')
    if (!Number.isInteger(o.reviewsPerDay) || o.reviewsPerDay < 0)
      throw new Error('Reviews/day must be 0 or more')
    if (!(o.desiredRetention >= 0.7 && o.desiredRetention <= 0.99))
      throw new Error('Desired retention must be between 70% and 99%')
    this.store.setDeckConfig(id, {
      newPerDay: o.newPerDay,
      reviewsPerDay: o.reviewsPerDay,
      desiredRetention: o.desiredRetention,
      learnSteps: cleanSteps(o.learnSteps),
      relearnSteps: cleanSteps(o.relearnSteps),
      fsrs: o.fsrs,
      showQuestionWithAnswer: o.showQuestionWithAnswer !== false,
      leechAction: o.leechAction === 'suspend' ? 'suspend' : 'tag'
    })
  }

  private guardDuplicate<T>(fn: () => T): T {
    try {
      return fn()
    } catch (e) {
      if (e instanceof Error && 'code' in e && e.code === 'SQLITE_CONSTRAINT_UNIQUE')
        throw new Error('A deck with that name already exists here', { cause: e })
      throw e
    }
  }

  // --- cards ---

  addCard(input: CardInput): CardView {
    return view(this.store.addCard(cleanCard(input), this.clock()))
  }

  updateCard(id: number, input: CardInput): void {
    // a card moved to a deck that does not exist would drop out of every list
    if (!this.store.deckExists(input.deckId)) throw new Error('That deck does not exist')
    this.store.updateCard(id, cleanCard(input))
  }

  // Deleting, suspending and resetting return a token that `undoChange` takes to put the cards back.

  deleteCards(ids: number[]): number {
    return this.undoable(ids, () => this.store.deleteCards(ids))
  }

  setSuspended(ids: number[], suspended: boolean): number {
    return this.undoable(ids, () => this.store.setSuspended(ids, suspended))
  }

  resetCards(ids: number[]): number {
    return this.undoable(ids, () => {
      for (const id of ids) this.store.resetCard(id, this.clock())
    })
  }

  /** Undoes a change to cards, or deleting a deck. */
  moveCards(ids: number[], deckId: number): number {
    if (!this.store.listDecks().some((d) => d.id === deckId)) throw new Error('That deck does not exist')
    return this.undoable(ids, () => this.store.moveCards(ids, deckId))
  }

  /**
   * "Forget": every card of the deck and its subdecks starts again as a new card, as in Anki.
   * The review history stays, for the statistics. Returns a token for `undoChange` (null without cards).
   */
  forgetDeck(deckId: number): number | null {
    const ids = this.store.cardIds(deckId)
    return ids.length ? this.resetCards(ids) : null
  }

  /** Returns how many cards could not go back to their deck, because it was deleted meanwhile. */
  undoChange(token: number): { relocated: number } {
    const snapshot = this.undoStack.get(token)
    if (!snapshot) throw new Error('This change can no longer be undone')
    let relocated = 0
    if ('imported' in snapshot) this.store.undoImport(snapshot.imported)
    else if (snapshot.decks) this.guardDuplicate(() => this.store.restoreDecks(snapshot.decks!, snapshot.cards))
    else relocated = this.store.restoreCards(snapshot.cards)
    this.undoStack.delete(token)
    return { relocated }
  }

  private undoable(ids: number[], change: () => void): number {
    const token = this.remember({ cards: this.store.snapshot(ids) })
    change()
    return token
  }

  private remember(snapshot: Snapshot): number {
    const token = ++this.lastToken
    this.undoStack.set(token, snapshot)
    // the last changes are enough to undo from a toast
    if (this.undoStack.size > UNDO_LIMIT) this.undoStack.delete(this.undoStack.keys().next().value!)
    return token
  }

  getCard(id: number): CardRecord {
    const card = this.store.getCard(id)
    if (!card) throw new Error(`There is no card ${id}`)
    return record(card)
  }

  /**
   * Adds cards to the deck at `deckPath` (e.g. "Semester 1::Math"), creating its levels if needed.
   * Cards that are there already (same deck, front and back) are skipped.
   */
  addCards(deckPath: string, cards: { front: string; back: string; tags?: string }[]): ImportResult {
    if (!deckPath.trim()) throw new Error('Name a deck')
    const rows = cards.map((c) => cleanCard({ deckId: 0, front: c.front, back: c.back, tags: c.tags ?? '' }))
    return { ...this.store.importCards(rows.map((r) => ({ ...r, deck: deckPath })), 0, this.clock()), skipped: 0 }
  }

  /** A page of the cards of a deck and its subdecks (or of all decks), oldest first, with the total. */
  listCards(deckId: number | null, offset: number, limit: number): { total: number; cards: CardRecord[] } {
    const total = deckId === null ? this.store.cardStatRows(null).length : this.store.cardCount(deckId)
    const n = Math.min(Math.max(Math.trunc(limit) || SEARCH_LIMIT, 1), SEARCH_MAX)
    const start = Math.max(Math.trunc(offset) || 0, 0)
    return { total, cards: this.store.search('', deckId, n, start, true).map(record) }
  }

  /** Every card of a deck and its subdecks, in creation order, for printing. */
  printCards(deckId: number): CardRecord[] {
    return this.store.cardsForExport(deckId).map(record)
  }

  /** The newest cards matching `query`, at most `limit`. */
  searchCards(query: string, deckId: number | null, limit = SEARCH_LIMIT): CardRecord[] {
    const n = Math.min(Math.max(Math.trunc(limit) || SEARCH_LIMIT, 1), SEARCH_MAX)
    return this.store.search(query, deckId, n).map(record)
  }

  // --- studying ---

  /**
   * The decks studied last, newest first: the decks studying was started in (a parent deck stands for its
   * subdecks), then, for answers from before that was recorded, the decks of the cards answered.
   */
  recentDecks(limit = 6): number[] {
    const decks = this.store.listDecks()
    const parentOf = new Map(decks.map((d) => [d.id, d.parentId]))
    const within = (id: number, ancestor: number): boolean => {
      for (let d: number | null | undefined = id; d != null; d = parentOf.get(d)) if (d === ancestor) return true
      return false
    }
    const started = ((this.settings()[RECENT_SETTING] as { id: number; at: number }[] | undefined) ?? []).filter((r) => parentOf.has(r.id))
    const answered = this.store.recentlyReviewedDecks(limit * 3).filter((r) => !started.some((s) => within(r.deckId, s.id)))
    return [...started, ...answered.map((r) => ({ id: r.deckId, at: r.at }))]
      .sort((a, b) => b.at - a.at)
      .map((r) => r.id)
      .filter((id, i, all) => all.indexOf(id) === i)
      .slice(0, limit)
  }

  /** Remembers that studying started in this deck, for `recentDecks`. */
  private noteStudied(deckId: number, now: number): void {
    const list = (this.settings()[RECENT_SETTING] as { id: number; at: number }[] | undefined) ?? []
    // once a minute is enough: study() runs for every card
    if (list[0]?.id === deckId && now - list[0].at < 60_000) return
    this.setSetting(RECENT_SETTING, [{ id: deckId, at: now }, ...list.filter((r) => r.id !== deckId)].slice(0, 20))
  }

  study(deckId: number): StudySession {
    const now = this.clock()
    this.noteStudied(deckId, now)
    const config = this.store.deckConfig(deckId)
    const todayStart = dayStart(now, config.rolloverHour)
    const { counts, card } = this.store.studyQueue(deckId, now, todayStart)
    let item: StudySession['item'] = null
    if (card) {
      // answer() schedules with the options of the card's own deck, which may be a subdeck of the one studied:
      // the intervals shown must come from the same options
      const own = card.deckId === deckId ? config : this.store.deckConfig(card.deckId)
      const states = schedulingStates(card, now, own)
      const label = (key: keyof typeof states): string => describeInterval(states[key], now, own)
      item = {
        card: view(card),
        intervals: [label('again'), label('hard'), label('good'), label('easy')],
        queue: card.state.kind === 'new' ? 'new' : card.state.kind === 'review' ? 'review' : 'learning'
      }
    }
    return {
      item,
      counts,
      nextLearningAt: this.store.nextLearningAt(deckId, now),
      showQuestionWithAnswer: config.showQuestionWithAnswer
    }
  }

  /**
   * `takenMs` is how long the answer took; like Anki, at most a minute counts. Returns whether the card just
   * became a leech: forgotten as often as the leech threshold (8, then every 4 more lapses), as in Anki.
   */
  answer(cardId: number, rating: Rating, takenMs = 0): { leech: boolean; suspended: boolean } {
    const now = this.clock()
    const card = this.store.getCard(cardId)
    if (!card) throw new Error(`card ${cardId} not found`)
    const config = this.store.deckConfig(card.deckId)
    const next = schedulingStates(card, now, config)[RATING_KEYS[rating]]
    const taken = Math.min(Math.max(Math.round(takenMs) || 0, 0), MAX_ANSWER_MS)
    const review = next.kind === 'relearning' ? next.review : next.kind === 'review' ? next : null
    const leech = rating === 1 && review !== null && review.leeched
    this.store.saveAnswer(card, rating, next, dueAt(next, now, config), now, taken, leech ? config.leechAction : null)
    return { leech, suspended: leech && config.leechAction === 'suspend' }
  }

  undo(): boolean {
    return this.store.undoLast() !== null
  }

  stats(deckId: number | null): Stats {
    const now = this.clock()
    const { rolloverHour } = DEFAULT_CONFIG
    const since = dayStart(now, rolloverHour) - 30 * 86_400_000
    return computeStats(
      this.store.cardStatRows(deckId),
      this.store.reviewStatRows(deckId, since),
      now,
      rolloverHour
    )
  }

  heatmap(deckId: number | null): Heatmap {
    return computeHeatmap(this.store.heatmapRows(deckId), this.clock(), DEFAULT_CONFIG.rolloverHour)
  }

  // --- settings ---

  settings(): Record<string, unknown> {
    return this.store.settings()
  }

  setSetting(key: string, value: unknown): void {
    if (!/^[a-z][a-zA-Z]*$/.test(key)) throw new Error(`invalid setting ${key}`)
    this.store.setSetting(key, value)
  }

  // --- import / export ---

  importText(text: string, deckId: number): ImportResult {
    const { cards, skipped } = cardsFromRows(parseCsv(text))
    return { ...this.store.importCards(cards, deckId, this.clock()), skipped }
  }

  /** The deck with its subdecks, or the chosen cards of it, as a deck file (see deckFile.ts). */
  packDeck(media: MediaStore, deckId: number, options: DeckFileOptions, app: string): DeckFile {
    return packDeck(this.store, media, deckId, options, app, this.clock())
  }

  /** Imports a deck file; the result's token takes the whole import back with `undoChange`. */
  async importDeckFile(
    media: MediaStore,
    file: DeckFile,
    choices: DeckFileChoices,
    onProgress?: (progress: ImportProgress) => void
  ): Promise<DeckFileResult> {
    if (choices.parentId != null && !this.decks().some((d) => d.id === choices.parentId)) throw new Error('That deck does not exist')
    const { result, undo } = await applyImport(this.store, media, file, choices, this.clock(), onProgress)
    return { ...result, undoToken: this.remember({ imported: undo }) }
  }

  exportText(deckId: number | null): { text: string; count: number } {
    const cards = this.store.cardsForExport(deckId)
    const rows = [
      ['front', 'back', 'tags', 'deck'],
      ...cards.map((c) => [c.front, c.back, c.tags, c.deckName])
    ]
    return { text: toCsv(rows), count: cards.length }
  }
}

export type { ExportResult }
