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
  { id: 'gentle', name: 'Gentle', description: 'A little every day, beside everything else.', options: { newPerDay: 5, reviewsPerDay: 50 } },
  { id: 'steady', name: 'Steady', description: 'A good pace for a whole semester.', options: { newPerDay: 10, reviewsPerDay: 100 } },
  { id: 'focused', name: 'Focused', description: 'For a subject that matters right now.', options: { newPerDay: 20, reviewsPerDay: 200 } },
  { id: 'sprint', name: 'Sprint', description: 'For the last weeks before an exam.', options: { newPerDay: 40, reviewsPerDay: 400 } },
  { id: 'repeat', name: 'Only repeat', description: 'No new cards, to catch up on reviews.', options: { newPerDay: 0, reviewsPerDay: null } },
  { id: 'free', name: 'No limit', description: 'Everything that is due, whenever you like.', options: NO_LIMITS }
]

export const sameLimits = (a: FolderOptions, b: FolderOptions): boolean => a.newPerDay === b.newPerDay && a.reviewsPerDay === b.reviewsPerDay

export const paceOf = (options: FolderOptions): StudyPace | null => STUDY_PACES.find((pace) => sameLimits(pace.options, options)) ?? null

const REVIEWS_PER_NEW_CARD = 8
const SECONDS_PER_NEW_CARD = 20
const SECONDS_PER_REVIEW = 8

export function minutesPerDay({ newPerDay, reviewsPerDay }: FolderOptions): number | null {
  if (!newPerDay) return null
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

export function effortOf({ newPerDay }: FolderOptions): number {
  if (newPerDay === null) return 1
  return Math.min(1, Math.sqrt(newPerDay / FASTEST))
}

export const parseLimit = (text: string): number | null => {
  const value = text.trim()
  return value === '' || !/^\d{1,5}$/.test(value) ? null : Number(value)
}
