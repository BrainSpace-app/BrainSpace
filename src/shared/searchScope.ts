import type { DeckInfo } from './api'
import { isWithin, noteName } from './notes'

type FiledDeck = Pick<DeckInfo, 'id' | 'parentId' | 'folderPath'>

export const folderName = (path: string): string => noteName(path.split('/').at(-1) ?? path)

export function decksInFolder<D extends FiledDeck>(decks: readonly D[], folder: string): D[] {
  const byId = new Map(decks.map((deck) => [deck.id, deck]))
  const folderOf = (deck: D): string | null | undefined => {
    let top = deck
    for (let parent = byId.get(top.parentId ?? NaN); parent; parent = byId.get(top.parentId ?? NaN)) top = parent
    return top.folderPath
  }
  return decks.filter((deck) => {
    const filedIn = folderOf(deck)
    return !!filedIn && isWithin(filedIn, folder)
  })
}

export const cardScopeOf = (decks: readonly FiledDeck[], folder: string): number[] =>
  decksInFolder(decks, folder).flatMap((deck) => (deck.parentId === null ? [deck.id] : []))

export const isBelow = (path: string, folder: string): boolean => path !== folder && isWithin(path, folder)
