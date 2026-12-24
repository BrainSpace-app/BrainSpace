import { parseSearch } from './bookmarks'

export interface CardFaces {
  front: string
  back: string
}

export const typedField = (text: string): string =>
  text.trim().replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\u00a0/g, '&nbsp;')

const lowerAscii = (text: string): string => text.replace(/[A-Z]/g, (letter) => letter.toLowerCase())

export function searchHidesNewCard(query: string, card: CardFaces): boolean {
  const { text, bookmarkedOnly } = parseSearch(query)
  const wanted = lowerAscii(text)
  return bookmarkedOnly || ![card.front, card.back].some((field) => lowerAscii(field).includes(wanted))
}
