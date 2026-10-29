import type { Stats } from '../main/stats'
import type { Rating } from './scheduler'

export type { Stats }
/** Card images are served from the media folder at `${MEDIA_SCHEME}://media/<file name>`. */
export const MEDIA_SCHEME = 'bsmedia'
export const mediaUrl = (name: string): string => `${MEDIA_SCHEME}://media/${encodeURIComponent(name)}`

export type CardKind = 'new' | 'learning' | 'review' | 'relearning'

export interface Counts {
  new: number
  learning: number
  review: number
}

export interface DeckInfo {
  id: number
  name: string
  /** What is left to study today, after the daily limits. */
  counts: Counts
  total: number
}

export interface DeckOptions {
  newPerDay: number
  reviewsPerDay: number
  desiredRetention: number
  /** Learning steps in minutes. */
  learnSteps: number[]
  relearnSteps: number[]
  /** FSRS when true, the classic SM-2 ease-factor algorithm when false. */
  fsrs: boolean
}

export interface CardView {
  id: number
  front: string
  back: string
}

export interface CardRecord extends CardView {
  deckId: number
  deckName: string
  tags: string
  suspended: boolean
  kind: CardKind
  /** Epoch ms. */
  due: number
  reps: number
  lapses: number
}

export interface CardInput {
  deckId: number
  front: string
  back: string
  tags: string
}

export interface StudyItem {
  card: CardView
  /** Next interval for each button, e.g. "10m", "1d". Order: Again, Hard, Good, Easy. */
  intervals: [string, string, string, string]
}

export interface StudySession {
  item: StudyItem | null
  counts: Counts
  /** Epoch ms when the next learning card becomes due, if any. */
  nextLearningAt: number | null
}

export interface ImportResult {
  added: number
  duplicates: number
  skipped: number
  decksCreated: number
}

export interface ExportResult {
  count: number
  path: string
}

/** What a click in the application menu asks the UI to do. */
export type MenuCommand =
  | 'decks'
  | 'study'
  | 'add'
  | 'browse'
  | 'stats'
  | 'newDeck'
  | 'importApkg'
  | 'importCsv'
  | 'exportDeck'
  | 'exportAll'
  | 'backup'

/** API the preload script exposes to the renderer as `window.api`. */
export interface BrainSpaceApi {
  decks(): Promise<DeckInfo[]>
  createDeck(name: string): Promise<DeckInfo>
  renameDeck(id: number, name: string): Promise<void>
  deleteDeck(id: number): Promise<void>
  getDeckOptions(id: number): Promise<DeckOptions>
  setDeckOptions(id: number, options: DeckOptions): Promise<void>

  addCard(input: CardInput): Promise<CardView>
  updateCard(id: number, input: CardInput): Promise<void>
  deleteCard(id: number): Promise<void>
  setSuspended(id: number, suspended: boolean): Promise<void>
  /** Make a card new again; its review history is kept. */
  resetCard(id: number): Promise<void>
  searchCards(query: string, deckId: number | null): Promise<CardRecord[]>
  /** Store an image in the media folder. Returns the file name to use in `<img src="...">`. */
  saveImage(name: string, data: Uint8Array): Promise<string>
  /** Convert a HEIC/HEIF photo to JPEG (macOS only). */
  convertHeic(name: string, data: Uint8Array): Promise<{ name: string; data: Uint8Array }>

  study(deckId: number): Promise<StudySession>
  answer(cardId: number, rating: Rating): Promise<void>
  /** Undo the most recent answer. Returns false when there is nothing to undo. */
  undo(): Promise<boolean>

  stats(deckId: number | null): Promise<Stats>

  /** Each of these opens a native file dialog and resolves to null when cancelled. */
  importApkg(): Promise<ImportResult | null>
  importCsv(deckId: number): Promise<ImportResult | null>
  exportCsv(deckId: number | null): Promise<ExportResult | null>
  backup(): Promise<string | null>

  /** Subscribe to application menu clicks. Returns the unsubscribe function. */
  onMenu(handler: (command: MenuCommand) => void): () => void
}
