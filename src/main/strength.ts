import type { FSRS } from '../shared/scheduler/fsrs'
import type { CardState } from '../shared/scheduler/types'

// How well a card is remembered now, for the card graph's brain view, where cards glow by it. Pure, and no
// Electrobun import: the tests use it in Node.

const DAY = 86_400_000

/**
 * The probability (0 to 1) that the card would be recalled now: FSRS's forgetting curve from the card's memory state
 * and the time since its last answer. Without a memory state (studied before FSRS, or with FSRS off) a card in
 * review gets one from its interval and ease, as Anki does. Null for a card that is new or says nothing about its
 * memory yet.
 */
export function cardStrength(state: CardState, lastReview: number | null, now: number, fsrs: FSRS): number | null {
  if (state.kind === 'new' || lastReview === null) return null
  // a lapsed card's memory after the lapse is with its learning steps
  const known = state.kind === 'relearning' ? (state.learning.memoryState ?? state.review.memoryState) : state.memoryState
  const review = state.kind === 'review' ? state : state.kind === 'relearning' ? state.review : null
  const memory = known ?? (review ? fsrs.memoryStateFromSm2(review.easeFactor, review.scheduledDays) : null)
  if (!memory) return null
  const recall = fsrs.retrievability(memory, Math.max(0, now - lastReview) / DAY)
  return Math.round(Math.min(1, Math.max(0, recall)) * 1000) / 1000
}
