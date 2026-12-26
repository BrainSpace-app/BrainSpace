import { isWithin } from '../../shared/notes'
import type { DeckInfo } from '../../shared/api'
import type { CarriedItem } from './dragItem'

export type Chosen = Exclude<CarriedItem, { kind: 'image' }>

export function toggled(chosen: ReadonlySet<string>, key: string): ReadonlySet<string> {
  const next = new Set(chosen)
  if (!next.delete(key)) next.add(key)
  return next
}

export function between(keys: readonly string[], from: string | null, to: string): ReadonlySet<string> {
  const start = from === null ? -1 : keys.indexOf(from)
  const end = keys.indexOf(to)
  if (start < 0) return new Set([to])
  return new Set(keys.slice(Math.min(start, end), Math.max(start, end) + 1))
}

function isInsideOf(item: Chosen, other: Chosen, decks: readonly DeckInfo[]): boolean {
  if (item.kind !== 'deck') return other.kind === 'folder' && item.path !== other.path && isWithin(item.path, other.path)
  for (let deck = decks.find((one) => one.id === item.id); deck; ) {
    const { parentId, folderPath } = deck
    if (parentId === null) return other.kind === 'folder' && !!folderPath && isWithin(folderPath, other.path)
    if (other.kind === 'deck' && other.id === parentId) return true
    deck = decks.find((one) => one.id === parentId)
  }
  return false
}

export const outermost = (items: readonly Chosen[], decks: readonly DeckInfo[]): Chosen[] =>
  items.filter((item) => !items.some((other) => other !== item && isInsideOf(item, other, decks)))
