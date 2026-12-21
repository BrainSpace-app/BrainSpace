import type { CardProgress, Counts, DeckInfo } from '../../shared/api'

// `window.api.decks()` lists decks in tree order: each deck is followed by its subdecks.

/** "Semester 1::Math" as "Semester 1 › Math". */
export const displayPath = (path: string): string => path.split('::').join(' › ')

/** The deck's id and its subdecks' ids. */
export function subtreeIds(decks: DeckInfo[], id: number): Set<number> {
  const start = decks.findIndex((d) => d.id === id)
  const ids = new Set<number>()
  if (start < 0) return ids
  ids.add(id)
  for (let i = start + 1; i < decks.length && decks[i].depth > decks[start].depth; i++) ids.add(decks[i].id)
  return ids
}

export const hasChildren = (decks: DeckInfo[], id: number): boolean => decks.some((d) => d.parentId === id)

export const dueOf = (d: DeckInfo): number => d.counts.new + d.counts.learning + d.counts.review

/**
 * Whether there is no deck but the Default one every library starts with, and nothing was put into or set on it yet.
 * A library always has a deck, so an empty list is one that has not loaded.
 */
export const isNewLibrary = (decks: DeckInfo[]): boolean =>
  decks.length > 0 &&
  decks.every((d) => d.path === 'Default' && d.total === 0 && !d.folderPath && !d.icon && !d.cover && !d.description && !d.dashboard)

export interface Summary {
  counts: Counts
  progress: CardProgress
  due: number
  total: number
}

export const summaryOf = (d: DeckInfo): Summary => ({ counts: d.counts, progress: d.progress, due: dueOf(d), total: d.total })

/** Counts and progress of all decks together; the top-level decks already include their subdecks. */
export function totals(decks: DeckInfo[]): Summary {
  const counts: Counts = { new: 0, learning: 0, review: 0 }
  const progress: CardProgress = { new: 0, learning: 0, young: 0, mature: 0, suspended: 0 }
  let total = 0
  for (const d of decks) {
    if (d.parentId !== null) continue
    for (const k of Object.keys(counts) as (keyof Counts)[]) counts[k] += d.counts[k]
    for (const k of Object.keys(progress) as (keyof CardProgress)[]) progress[k] += d.progress[k]
    total += d.total
  }
  return { counts, progress, due: counts.new + counts.learning + counts.review, total }
}
