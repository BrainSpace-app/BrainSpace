import type { CardProgress, ConfirmQuestion, Counts, DeckInfo } from '../../shared/api'
import { plural } from './util'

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

/**
 * The wording of a confirmation. `detail` is one text in parts: the window's own dialog shows every second part
 * (the odd indexes) in bold.
 */
export interface DeckQuestion {
  title: string
  detail: string[]
  confirmLabel: string
}

/** The question as a system alert, which shows plain text. */
export const alertQuestion = (q: DeckQuestion): ConfirmQuestion => ({ message: q.title, detail: q.detail.join(''), confirmLabel: q.confirmLabel })

/** Asks before deleting a deck, saying what goes with it. The toast afterwards can undo it. */
export function deleteDeckQuestion(deck: DeckInfo, decks: DeckInfo[]): DeckQuestion {
  const subdecks = subtreeIds(decks, deck.id).size - 1
  const parts = [subdecks > 0 && plural(subdecks, 'subdeck'), deck.total > 0 && plural(deck.total, 'card')].filter(Boolean)
  const undo = ' You can undo this right afterwards.'
  return {
    title: `Delete “${deck.name}”?`,
    detail: parts.length > 0 ? ['This also deletes ', parts.join(' and '), `, with their review history.${undo}`] : [`The deck is empty.${undo}`],
    confirmLabel: 'Delete'
  }
}

/** Asks before "forget": all cards of the deck and its subdecks start again as new cards. */
export function forgetDeckQuestion(deck: DeckInfo): DeckQuestion {
  const studied = deck.total - deck.progress.new
  return {
    title: `Forget “${deck.name}” and relearn it?`,
    detail: [
      'All ',
      plural(deck.total, 'card'),
      ` of this deck and its subdecks start again as new cards${studied > 0 ? ` (${studied} of them have been studied)` : ''}. ` +
        'Their review history stays for the statistics. You can undo this right afterwards.'
    ],
    confirmLabel: 'Forget and relearn'
  }
}

export const dueOf = (d: DeckInfo): number => d.counts.new + d.counts.learning + d.counts.review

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
