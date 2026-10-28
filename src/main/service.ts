import type {
  CardInput,
  CardRecord,
  CardView,
  DeckInfo,
  DeckOptions,
  ExportResult,
  ImportResult,
  StudySession
} from '../shared/api'
import { cardsFromRows, normalizeTags, parseCsv, toCsv } from '../shared/csv'
import type { Rating } from '../shared/scheduler'
import { Store, kindOf, lapsesOf, type StoredCard } from './db'
import { computeStats, type Stats } from './stats'
import {
  DEFAULT_CONFIG,
  RATING_KEYS,
  dayStart,
  describeInterval,
  dueAt,
  schedulingStates
} from './study'

const SEARCH_LIMIT = 500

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

/** The app's operations, independent of Electron so they can be tested. */
export class Service {
  constructor(
    private readonly store: Store,
    private readonly clock: () => number = Date.now
  ) {}

  // --- decks ---

  decks(): DeckInfo[] {
    const now = this.clock()
    return this.store.listDecks().map(({ id, name }) => {
      const config = this.store.deckConfig(id)
      return {
        id,
        name,
        counts: this.store.deckCounts(id, now, dayStart(now, config.rolloverHour), config),
        total: this.store.cardCount(id)
      }
    })
  }

  createDeck(name: string): DeckInfo {
    const deck = this.guardDuplicate(() => this.store.createDeck(cleanName(name), this.clock()))
    return this.decks().find((d) => d.id === deck.id)!
  }

  renameDeck(id: number, name: string): void {
    this.guardDuplicate(() => this.store.renameDeck(id, cleanName(name)))
  }

  deleteDeck(id: number): void {
    this.store.deleteDeck(id)
  }

  getDeckOptions(id: number): DeckOptions {
    const c = this.store.deckConfig(id)
    return {
      newPerDay: c.newPerDay,
      reviewsPerDay: c.reviewsPerDay,
      desiredRetention: c.desiredRetention,
      learnSteps: c.learnSteps,
      relearnSteps: c.relearnSteps,
      fsrs: c.fsrs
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
      fsrs: o.fsrs
    })
  }

  private guardDuplicate<T>(fn: () => T): T {
    try {
      return fn()
    } catch (e) {
      if (e instanceof Error && 'code' in e && e.code === 'SQLITE_CONSTRAINT_UNIQUE')
        throw new Error('A deck with that name already exists')
      throw e
    }
  }

  // --- cards ---

  addCard(input: CardInput): CardView {
    return view(this.store.addCard(cleanCard(input), this.clock()))
  }

  updateCard(id: number, input: CardInput): void {
    this.store.updateCard(id, cleanCard(input))
  }

  deleteCard(id: number): void {
    this.store.deleteCard(id)
  }

  setSuspended(id: number, suspended: boolean): void {
    this.store.setSuspended(id, suspended)
  }

  resetCard(id: number): void {
    this.store.resetCard(id, this.clock())
  }

  searchCards(query: string, deckId: number | null): CardRecord[] {
    return this.store.search(query, deckId, SEARCH_LIMIT).map(record)
  }

  // --- studying ---

  study(deckId: number): StudySession {
    const now = this.clock()
    const config = this.store.deckConfig(deckId)
    const todayStart = dayStart(now, config.rolloverHour)
    const card = this.store.nextCard(deckId, now, todayStart, config)
    let item: StudySession['item'] = null
    if (card) {
      const states = schedulingStates(card, now, config)
      const label = (key: keyof typeof states): string => describeInterval(states[key], now, config)
      item = {
        card: view(card),
        intervals: [label('again'), label('hard'), label('good'), label('easy')]
      }
    }
    return {
      item,
      counts: this.store.deckCounts(deckId, now, todayStart, config),
      nextLearningAt: this.store.nextLearningAt(deckId, now)
    }
  }

  answer(cardId: number, rating: Rating): void {
    const now = this.clock()
    const card = this.store.getCard(cardId)
    if (!card) throw new Error(`card ${cardId} not found`)
    const config = this.store.deckConfig(card.deckId)
    const next = schedulingStates(card, now, config)[RATING_KEYS[rating]]
    this.store.saveAnswer(card, rating, next, dueAt(next, now, config), now)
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

  // --- import / export ---

  importText(text: string, deckId: number): ImportResult {
    const { cards, skipped } = cardsFromRows(parseCsv(text))
    return { ...this.store.importCards(cards, deckId, this.clock()), skipped }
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
