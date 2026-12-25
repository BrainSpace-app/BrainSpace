import type { Counts, DeckInfo, FolderOptions } from './api'
import { isWithin } from './notes'

/** What a deck has left to study today by its own options, and the folder it is filed in. */
export interface DeckDemand {
  id: number
  folder: string | null
  review: number
  new: number
}

/** What a deck (with its subdecks) was answered today, in the folder it is filed in. */
export interface FolderAnswers {
  folder: string
  review: number
  new: number
}

export interface Allowance {
  review: number
  new: number
}

/** What a folder's daily limits leave for the rest of today; null: no limit of that kind. */
export interface FolderRoom {
  new: number | null
  review: number | null
}

const room = (limit: number | null, done: number): number | null => (limit === null ? null : Math.max(limit - done, 0))

/**
 * The room left today in every folder that has limits. A folder counts everything answered in it today, in its
 * subfolders too; new cards also use up the review limit, as everywhere.
 */
export function folderRooms(limits: Readonly<Record<string, FolderOptions>>, answered: readonly FolderAnswers[]): Record<string, FolderRoom> {
  const rooms: Record<string, FolderRoom> = {}
  for (const [folder, options] of Object.entries(limits)) {
    if (options.newPerDay === null && options.reviewsPerDay === null) continue
    const done = answered.filter((a) => isWithin(a.folder, folder))
    const newDone = done.reduce((sum, a) => sum + a.new, 0)
    const reviewDone = done.reduce((sum, a) => sum + a.new + a.review, 0)
    rooms[folder] = { new: room(options.newPerDay, newDone), review: room(options.reviewsPerDay, reviewDone) }
  }
  return rooms
}

/**
 * Cuts what the decks offer to the room of the folders around them, as a parent deck's limits cut its subdecks.
 * Reviews are taken first, deck by deck in the order given, then new cards. `limitedBy` lists the folders whose
 * limit took cards away.
 */
export function allocateFolderLimits(
  decks: readonly DeckDemand[],
  rooms: Readonly<Record<string, FolderRoom>>
): { allowed: Map<number, Allowance>; limitedBy: string[] } {
  const left = new Map(Object.entries(rooms).map(([folder, r]) => [folder, { new: r.new ?? Infinity, review: r.review ?? Infinity }]))
  const names = new Map([...left].map(([folder, a]) => [a, folder]))
  const chain = (deck: DeckDemand): Allowance[] => [...left].filter(([folder]) => deck.folder !== null && isWithin(deck.folder, folder)).map(([, a]) => a)
  const allowed = new Map<number, Allowance>(decks.map((d) => [d.id, { review: 0, new: 0 }]))
  const limitedBy = new Set<string>()

  const take = (deck: DeckDemand, kind: 'review' | 'new'): void => {
    const around = chain(deck)
    const caps = around.map((a) => (kind === 'review' ? a.review : Math.min(a.new, a.review)))
    const n = Math.min(deck[kind], ...caps)
    if (n < deck[kind]) around.forEach((a, i) => caps[i] <= n && limitedBy.add(names.get(a)!))
    for (const a of around) {
      if (kind === 'new') a.new -= n
      a.review -= n
    }
    allowed.get(deck.id)![kind] = n
  }
  for (const deck of decks) take(deck, 'review')
  for (const deck of decks) take(deck, 'new')
  return { allowed, limitedBy: [...limitedBy] }
}

/** How many cards are due in all in `counts`. */
export const dueIn = (counts: Counts): number => counts.new + counts.learning + counts.review

/** What is left to study in the decks together, within the room of the folders they are filed in. */
export function cappedCounts(decks: readonly { id: number; folderPath?: string | null; counts: Counts }[], rooms: Readonly<Record<string, FolderRoom>>): Counts {
  const demands = decks.map((d) => ({ id: d.id, folder: d.folderPath ?? null, review: d.counts.review, new: d.counts.new }))
  const { allowed } = allocateFolderLimits(demands, rooms)
  return decks.reduce(
    (sum, d) => ({ new: sum.new + allowed.get(d.id)!.new, learning: sum.learning + d.counts.learning, review: sum.review + allowed.get(d.id)!.review }),
    { new: 0, learning: 0, review: 0 }
  )
}

export const newCardsWithin = (decks: readonly Pick<DeckInfo, 'folderPath' | 'progress'>[], folder: string): number =>
  decks.reduce((sum, d) => (d.folderPath && isWithin(d.folderPath, folder) ? sum + d.progress.new : sum), 0)
