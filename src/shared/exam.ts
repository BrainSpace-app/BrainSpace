import type { Counts, FolderOptions } from './api'
import { daysBetween, type LocalDate } from './calendar'
import { allocateFolderLimits, folderRooms, type DeckDemand, type FolderRoom } from './folderLimits'

export type ExamCountdown =
  | { state: 'ahead'; daysLeft: number; newPerDay: number }
  | { state: 'today' }
  | { state: 'past'; daysAgo: number }

export function examCountdown(today: LocalDate, date: LocalDate, newCards: number): ExamCountdown {
  const daysLeft = daysBetween(today, date)
  if (daysLeft === 0) return { state: 'today' }
  if (daysLeft < 0) return { state: 'past', daysAgo: -daysLeft }
  return { state: 'ahead', daysLeft, newPerDay: Math.ceil(newCards / daysLeft) }
}

export interface ExamDeck {
  id: number
  folder: string | null
  newCards: number
  counts: Counts
  newPerDay: number
  reviewsPerDay: number
}

export interface LimitShortfall {
  startable: number
  perDay: number
  decks: number[]
  folders: string[]
}

export function limitShortfall(
  decks: readonly ExamDeck[],
  limits: Readonly<Record<string, FolderOptions>>,
  roomsToday: Readonly<Record<string, FolderRoom>>,
  daysLeft: number
): LimitShortfall | null {
  if (daysLeft < 1) return null
  const laterDays = daysLeft - 1
  const laterOf = (deck: ExamDeck): number => Math.min(deck.newPerDay, deck.reviewsPerDay) * laterDays
  const today = allocateFolderLimits(
    decks.map((d): DeckDemand => ({ id: d.id, folder: d.folder, review: d.counts.review, new: d.counts.new })),
    roomsToday
  )
  const later = allocateFolderLimits(
    decks.map((d): DeckDemand => ({ id: d.id, folder: d.folder, review: 0, new: Math.min(d.newCards - today.allowed.get(d.id)!.new, laterOf(d)) })),
    folderRooms(overDays(limits, laterDays), [])
  )
  const total = decks.reduce((sum, d) => sum + d.newCards, 0)
  const startable = decks.reduce((sum, d) => sum + today.allowed.get(d.id)!.new + later.allowed.get(d.id)!.new, 0)
  if (startable >= total) return null
  const short = decks.filter((d) => d.counts.new + laterOf(d) < d.newCards).map((d) => d.id)
  const folders = short.length || later.limitedBy.length ? later.limitedBy : today.limitedBy
  return { startable, perDay: Math.floor(startable / daysLeft), decks: short, folders }
}

const overDays = (limits: Readonly<Record<string, FolderOptions>>, days: number): Record<string, FolderOptions> =>
  Object.fromEntries(
    Object.entries(limits).map(([folder, { newPerDay, reviewsPerDay }]) => [
      folder,
      { newPerDay: newPerDay === null ? null : newPerDay * days, reviewsPerDay: reviewsPerDay === null ? null : reviewsPerDay * days }
    ])
  )

export const foldersAround = (folders: readonly (string | null | undefined)[]): string[] => [
  ...new Set(folders.flatMap((folder) => (folder ? folder.split('/').map((_, i, parts) => parts.slice(0, i + 1).join('/')) : [])))
]
