import {
  FSRS,
  LearningSteps,
  intervalKind,
  maybeAsDays,
  nextStates,
  reviewStateOf,
  type CardState,
  type MemoryState,
  type Rating,
  type SchedulingStates,
  type StateContext
} from '../shared/scheduler'

export interface DeckConfig {
  learnSteps: number[]
  relearnSteps: number[]
  graduatingIntervalGood: number
  graduatingIntervalEasy: number
  initialEase: number
  hardMultiplier: number
  easyMultiplier: number
  intervalMultiplier: number
  maximumReviewInterval: number
  leechThreshold: number
  /** What happens to a leech (a card forgotten again and again): it gets the tag "leech", and may be suspended. */
  leechAction: 'tag' | 'suspend'
  lapseMultiplier: number
  minimumLapseInterval: number
  /** When false, the SM-2 (ease factor) algorithm is used. */
  fsrs: boolean
  /** FSRS parameters; empty means defaults. */
  fsrsParams: number[]
  desiredRetention: number
  /** Hour of the day (local time) when a new study day starts. */
  rolloverHour: number
  newPerDay: number
  reviewsPerDay: number
  /** When the answer is shown, the question stays above it (like Anki's {{FrontSide}}); else only the answer shows. */
  showQuestionWithAnswer: boolean
}

/** Anki's default deck options. */
export const DEFAULT_CONFIG: DeckConfig = {
  learnSteps: [1, 10],
  relearnSteps: [10],
  graduatingIntervalGood: 1,
  graduatingIntervalEasy: 4,
  initialEase: 2.5,
  hardMultiplier: 1.2,
  easyMultiplier: 1.3,
  intervalMultiplier: 1,
  maximumReviewInterval: 36500,
  leechThreshold: 8,
  leechAction: 'tag',
  lapseMultiplier: 0,
  minimumLapseInterval: 1,
  fsrs: true,
  fsrsParams: [],
  desiredRetention: 0.9,
  rolloverHour: 4,
  newPerDay: 20,
  reviewsPerDay: 200,
  showQuestionWithAnswer: true
}

const MAX_LAYOUT = 1_000_000
const MAX_CONFIG = 100_000

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const isSteps = (value: unknown): boolean => Array.isArray(value) && value.length <= 100 && value.every((n) => isNumber(n) && n >= 0)

const CHECKS: Record<keyof DeckConfig, (value: unknown) => boolean> = {
  learnSteps: isSteps,
  relearnSteps: isSteps,
  graduatingIntervalGood: isPositive,
  graduatingIntervalEasy: isPositive,
  initialEase: isPositive,
  hardMultiplier: isPositive,
  easyMultiplier: isPositive,
  intervalMultiplier: isPositive,
  maximumReviewInterval: isPositive,
  leechThreshold: isCount,
  leechAction: (value) => value === 'tag' || value === 'suspend',
  lapseMultiplier: isCount,
  minimumLapseInterval: isCount,
  fsrs: (value) => typeof value === 'boolean',
  fsrsParams: (value) => Array.isArray(value) && value.length <= 100 && value.every(isNumber),
  desiredRetention: (value) => isNumber(value) && value > 0 && value < 1,
  rolloverHour: (value) => isNumber(value) && value >= 0 && value < 24,
  newPerDay: isCount,
  reviewsPerDay: isCount,
  showQuestionWithAnswer: (value) => typeof value === 'boolean'
}

function isPositive(value: unknown): boolean {
  return isNumber(value) && value > 0
}

function isCount(value: unknown): boolean {
  return isNumber(value) && value >= 0
}

function parsed(raw: string): unknown {
  try {
    return JSON.parse(raw) as unknown
  } catch {
    return null
  }
}

export function storedConfig(raw: string): Record<string, unknown> {
  const config = raw.length <= MAX_CONFIG ? parsed(raw) : null
  if (typeof config !== 'object' || config === null || Array.isArray(config)) return {}
  return Object.fromEntries(Object.entries(config).filter(([key, value]) => !Object.hasOwn(CHECKS, key) || CHECKS[key as keyof DeckConfig](value)))
}

export const deckConfig = (raw: string): DeckConfig => ({ ...DEFAULT_CONFIG, ...storedConfig(raw) })

export function storedLayout(raw: string | null): unknown {
  return raw && raw.length <= MAX_LAYOUT ? parsed(raw) : null
}

export interface ScheduledCard {
  id: number
  state: CardState
  reps: number
  /** Epoch ms of the last answer, or null if never studied. */
  lastReview: number | null
}

/** An answer in a card's history. */
export interface PastAnswer {
  rating: Rating
  /** Epoch ms. */
  at: number
  /** The kind of card that was answered: a history that starts with a new card is complete. */
  kindBefore: string
}

const DAY_MS = 86_400_000

/** Epoch ms at which the study day containing `now` started. */
export function dayStart(now: number, rolloverHour: number): number {
  const date = new Date(now)
  const start = new Date(date.getFullYear(), date.getMonth(), date.getDate(), rolloverHour)
  if (start.getTime() > now) start.setDate(start.getDate() - 1)
  return start.getTime()
}

function daysBetween(fromMs: number, toMs: number, rolloverHour: number): number {
  return Math.max(Math.round((dayStart(toMs, rolloverHour) - dayStart(fromMs, rolloverHour)) / DAY_MS), 0)
}

/**
 * A card's answers (oldest first) as FSRS reads them, or null when the history does not start with the card's
 * first answer, e.g. for a card taken over from another app without its answers.
 */
export function reviewItems(history: readonly PastAnswer[], rolloverHour: number): { rating: Rating; deltaT: number }[] | null {
  if (history[0]?.kindBefore !== 'new') return null
  return history.map(({ rating, at }, i) => ({
    rating,
    deltaT: i === 0 ? 0 : daysBetween(history[i - 1].at, at, rolloverHour)
  }))
}

/**
 * What FSRS knows about the card's memory, worked out from its answers; without a complete history, from its
 * interval and ease, as Anki does. Null for a card that has neither.
 */
export function memoryStateFromHistory(state: CardState, history: readonly PastAnswer[], config: DeckConfig): MemoryState | null {
  const fsrs = new FSRS(config.fsrsParams)
  const items = reviewItems(history, config.rolloverHour)
  if (items) return fsrs.memoryState(items)
  const review = reviewStateOf(state)
  return review ? fsrs.memoryStateFromSm2(review.easeFactor, review.scheduledDays) : null
}

export function withMemoryState(state: CardState, memoryState: MemoryState | null): CardState {
  switch (state.kind) {
    case 'new':
      return state
    case 'learning':
    case 'review':
      return { ...state, memoryState }
    case 'relearning':
      return { ...state, learning: { ...state.learning, memoryState }, review: { ...state.review, memoryState } }
  }
}

/** Whether FSRS would schedule this card as if it had never been studied. */
export function lacksMemoryState(state: CardState, config: DeckConfig): boolean {
  return config.fsrs && state.kind !== 'new' && memoryStateOf(state) === null
}

/** Deterministic fuzz factor in [0, 1) per card and repetition (Anki seeds by card id + reps). */
function fuzzFactor(cardId: number, reps: number): number {
  let t = (Math.imul(cardId, 0x9e3779b1) ^ Math.imul(reps + 1, 0x85ebca6b)) >>> 0
  t = Math.imul(t ^ (t >>> 15), t | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
}

function memoryStateOf(state: CardState): MemoryState | null {
  if (state.kind === 'new') return null
  if (state.kind === 'learning') return state.memoryState
  return reviewStateOf(state)!.memoryState
}

/** Fill in time elapsed since the last review, as Anki does when loading a card. */
function withElapsed(card: ScheduledCard, now: number, config: DeckConfig): CardState {
  const { state, lastReview } = card
  if (lastReview === null) return state
  const elapsedSecs = Math.max(Math.trunc((now - lastReview) / 1000), 0)
  const elapsedDays = daysBetween(lastReview, now, config.rolloverHour)
  switch (state.kind) {
    case 'new':
      return state
    case 'learning':
      return { ...state, elapsedSecs }
    case 'review':
      return { ...state, elapsedDays }
    case 'relearning':
      return {
        ...state,
        learning: { ...state.learning, elapsedSecs },
        review: { ...state.review, elapsedDays }
      }
  }
}

function stateContext(card: ScheduledCard, current: CardState, now: number, config: DeckConfig): StateContext {
  const fsrs = config.fsrs ? new FSRS(config.fsrsParams) : null
  const daysElapsed = card.lastReview === null ? 0 : daysBetween(card.lastReview, now, config.rolloverHour)
  const params = config.fsrsParams
  return {
    fuzzFactor: fuzzFactor(card.id, card.reps),
    fsrsNextStates: fsrs?.nextStates(memoryStateOf(current), config.desiredRetention, daysElapsed) ?? null,
    fsrsShortTermWithStepsEnabled: false,
    // Anki allows same-day FSRS intervals for default params, or when w17 and w18 are non-zero
    fsrsAllowShortTerm:
      config.fsrs && (params.length === 0 || (params.length >= 19 && params[17] > 0 && params[18] > 0)),
    steps: new LearningSteps(config.learnSteps),
    graduatingIntervalGood: config.graduatingIntervalGood,
    graduatingIntervalEasy: config.graduatingIntervalEasy,
    initialEaseFactor: config.initialEase,
    hardMultiplier: config.hardMultiplier,
    easyMultiplier: config.easyMultiplier,
    intervalMultiplier: config.intervalMultiplier,
    maximumReviewInterval: config.maximumReviewInterval,
    leechThreshold: config.leechThreshold,
    relearnSteps: new LearningSteps(config.relearnSteps),
    lapseMultiplier: config.lapseMultiplier,
    minimumLapseInterval: config.minimumLapseInterval
  }
}

export function schedulingStates(card: ScheduledCard, now: number, config: DeckConfig): SchedulingStates {
  const current = withElapsed(card, now, config)
  return nextStates(current, stateContext(card, current, now, config))
}

/** Epoch ms when a card in `state`, answered at `now`, becomes due. */
export function dueAt(state: CardState, now: number, config: DeckConfig): number {
  const todayStart = dayStart(now, config.rolloverHour)
  const secsUntilRollover = Math.trunc((todayStart + DAY_MS - now) / 1000)
  const kind = maybeAsDays(intervalKind(state), secsUntilRollover)
  if ('inSecs' in kind) return now + kind.inSecs * 1000
  const due = new Date(todayStart)
  due.setDate(due.getDate() + kind.inDays)
  return due.getTime()
}

/** Short label for an answer button, e.g. "10m" or "3d". */
export function describeInterval(state: CardState, _now: number, _config: DeckConfig): string {
  const kind = intervalKind(state)
  if ('inSecs' in kind) {
    const secs = kind.inSecs
    if (secs < 60) return '<1m'
    if (secs < 3600) return `${Math.round(secs / 60)}m`
    if (secs < 86_400) return `${Math.round(secs / 3600)}h`
    return `${Math.round(secs / 86_400)}d`
  }
  const days = kind.inDays
  if (days < 30) return `${Math.round(days)}d`
  if (days < 365) return `${(days / 30).toFixed(1)}mo`
  return `${(days / 365).toFixed(1)}y`
}

export const RATING_KEYS = { 1: 'again', 2: 'hard', 3: 'good', 4: 'easy' } as const satisfies Record<
  Rating,
  keyof SchedulingStates
>
