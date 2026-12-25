import type { FolderOptions } from './api'

export type StudyPaceId = 'gentle' | 'steady' | 'focused' | 'sprint' | 'repeat' | 'free'

export interface StudyPace {
  id: StudyPaceId
  name: string
  description: string
  options: FolderOptions
}

export const NO_LIMITS: FolderOptions = { newPerDay: null, reviewsPerDay: null }

export const STUDY_PACES: readonly StudyPace[] = [
  { id: 'gentle', name: 'Gentle', description: 'Good for a subject you keep up beside others.', options: { newPerDay: 5, reviewsPerDay: 50 } },
  { id: 'steady', name: 'Steady', description: 'Good for a whole semester.', options: { newPerDay: 10, reviewsPerDay: 100 } },
  { id: 'focused', name: 'Focused', description: 'Good for the last weeks before an exam.', options: { newPerDay: 20, reviewsPerDay: 200 } },
  { id: 'sprint', name: 'Sprint', description: 'Good for the last days before an exam.', options: { newPerDay: 40, reviewsPerDay: 400 } },
  { id: 'repeat', name: 'Only repeat', description: 'Good for catching up when reviews have piled up.', options: { newPerDay: 0, reviewsPerDay: null } },
  { id: 'free', name: 'No limit', description: 'Good for a few cards, or a day with plenty of time.', options: NO_LIMITS }
]

export const sameLimits = (a: FolderOptions, b: FolderOptions): boolean => a.newPerDay === b.newPerDay && a.reviewsPerDay === b.reviewsPerDay

export const paceOf = (options: FolderOptions): StudyPace | null => STUDY_PACES.find((pace) => sameLimits(pace.options, options)) ?? null

const REVIEWS_PER_NEW_CARD = 8
const SECONDS_PER_NEW_CARD = 20
const SECONDS_PER_REVIEW = 8

export function minutesPerDay({ newPerDay, reviewsPerDay }: FolderOptions): number | null {
  if (!newPerDay || reviewsPerDay === 0) return null
  const started = Math.min(newPerDay, reviewsPerDay ?? Infinity)
  const reviews = Math.min(started * REVIEWS_PER_NEW_CARD, (reviewsPerDay ?? Infinity) - started)
  const minutes = (started * SECONDS_PER_NEW_CARD + reviews * SECONDS_PER_REVIEW) / 60
  return Math.max(5, Math.round(minutes / 5) * 5)
}

export function daysToStart({ newPerDay, reviewsPerDay }: FolderOptions, newCards: number): number | null {
  const started = Math.min(newPerDay ?? Infinity, reviewsPerDay ?? Infinity)
  return newCards > 0 && started > 0 && Number.isFinite(started) ? Math.ceil(newCards / started) : null
}

const FASTEST = 40

export function effortOf({ newPerDay, reviewsPerDay }: FolderOptions): number {
  return Math.min(1, Math.sqrt(Math.min(newPerDay ?? Infinity, reviewsPerDay ?? Infinity) / FASTEST))
}

export const parseLimit = (text: string): number | null => {
  const value = text.trim()
  return value === '' || !/^\d{1,5}$/.test(value) ? null : Number(value)
}

const upTo = (count: number, what: string): string => `at most ${count} ${what}${count === 1 ? '' : 's'} a day`

function openWorkload({ newPerDay, reviewsPerDay }: FolderOptions): string {
  if (reviewsPerDay === 0) return 'No cards at all: new cards count as reviews too.'
  if (newPerDay === 0) return reviewsPerDay === null ? 'No new cards, only the reviews that are due.' : `No new cards, and ${upTo(reviewsPerDay, 'review')}.`
  return reviewsPerDay === null ? 'Everything that is due, however long it takes.' : `Reviews first, then new cards, ${upTo(reviewsPerDay, 'card')}.`
}

export function workload(options: FolderOptions, newCards: number): string {
  const minutes = minutesPerDay(options)
  const days = daysToStart(options, newCards)
  if (minutes === null) return openWorkload(options)
  if (days === null) return `About ${minutes} min a day.`
  return `About ${minutes} min a day. ${newCards === 1 ? 'The new card is' : `All ${newCards} new cards are`} started in ${days === 1 ? '1 day' : `${days} days`}.`
}
