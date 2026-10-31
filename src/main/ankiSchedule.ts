import type { ImportedProgress, ImportedReview } from '../shared/csv'
import { INITIAL_EASE_FACTOR, learnState, relearnState, reviewState, type CardState } from '../shared/scheduler'

const DAY_MS = 86_400_000
/** Anki counts at most a minute per answer, as BrainSpace does. */
const MAX_ANSWER_MS = 60_000

/** A row of Anki's `cards` table, as far as scheduling goes. */
export interface AnkiCard {
  /** 0 new, 1 learning, 2 review, 3 relearning */
  type: number
  /** -1 suspended, -2/-3 buried, otherwise like `type` (3: learning, due on a day) */
  queue: number
  /** new: position; learning: epoch seconds (queue 3: day number); review: day number */
  due: number
  /** review interval in days */
  ivl: number
  /** ease in permille, e.g. 2500 */
  factor: number
  reps: number
  lapses: number
  /** learning steps left today * 1000 + learning steps left */
  left: number
  /** in a filtered deck: the original due and deck */
  odue: number
  odid: number
}

/** A row of Anki's `revlog` table. */
export interface AnkiReview {
  /** epoch ms of the answer */
  id: number
  /** 1-4, or 0 for a manual change (rescheduling) */
  ease: number
  /** interval after the answer: days, or negative seconds while learning */
  ivl: number
  /** interval before the answer, same units */
  lastIvl: number
  /** time spent answering, ms */
  time: number
  /** 0 learning, 1 review, 2 relearning, 3 filtered deck, 4 manual, 5 rescheduled */
  type: number
}

/**
 * Converts an Anki card's schedule and review history into BrainSpace's. `crt` is the Anki
 * collection's creation time in epoch seconds; review due dates count days from it.
 * Returns null for a card that was never studied (it stays new).
 */
export function progressFromAnki(card: AnkiCard, reviews: readonly AnkiReview[], crt: number): ImportedProgress | null {
  const answers = reviews.filter((r) => r.ease >= 1 && r.ease <= 4).sort((a, b) => a.id - b.id)
  const history = answers.map(reviewFromAnki)
  const suspended = card.queue === -1
  if (card.type === 0 || (card.type !== 1 && card.type !== 2 && card.type !== 3)) {
    return history.length || suspended
      ? { state: { kind: 'new', position: Math.max(card.due, 0) }, due: null, reps: 0, lastReview: null, suspended, reviews: history }
      : null
  }

  const due = card.odid ? card.odue || card.due : card.due
  const onDay = (day: number): number => crt * 1000 + day * DAY_MS
  const last = answers.at(-1)
  const easeFactor = card.factor > 0 ? card.factor / 1000 : INITIAL_EASE_FACTOR
  const review = reviewState({ scheduledDays: Math.max(card.ivl, 1), easeFactor, lapses: card.lapses })
  const learning = learnState({
    remainingSteps: Math.max(card.left % 1000, 1),
    // the last answer set the current step's length
    scheduledSecs: last && last.ivl < 0 ? -last.ivl : 60,
    elapsedSecs: 0,
    memoryState: null
  })

  let state: CardState
  let dueMs: number
  if (card.type === 2) {
    state = review
    dueMs = onDay(due)
  } else {
    state = card.type === 1 ? learning : relearnState(learning, review)
    dueMs = card.queue === 3 ? onDay(due) : due * 1000
  }
  return {
    state,
    due: dueMs,
    reps: card.reps,
    lastReview: last?.id ?? (card.type === 2 ? dueMs - card.ivl * DAY_MS : null),
    suspended,
    reviews: history
  }
}

function reviewFromAnki(r: AnkiReview): ImportedReview {
  // a new card's first answer is a learning answer coming from interval 0
  const kindBefore =
    r.type === 0 ? (r.lastIvl === 0 ? 'new' : 'learning') : r.type === 2 ? 'relearning' : 'review'
  return {
    reviewedAt: r.id,
    rating: r.ease as 1 | 2 | 3 | 4,
    takenMs: Math.min(Math.max(r.time, 0), MAX_ANSWER_MS),
    kindBefore,
    due: r.ivl > 0 ? r.id + r.ivl * DAY_MS : r.id - r.ivl * 1000
  }
}
