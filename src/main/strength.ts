import type { FSRS } from '../shared/scheduler/fsrs'
import type { CardState } from '../shared/scheduler/types'


const DAY = 86_400_000

/** Without a memory state (studied before FSRS, or with FSRS off), one comes from the interval and ease, as in Anki. */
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
