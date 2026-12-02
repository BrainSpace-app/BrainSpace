/** The search term that keeps only bookmarked cards, e.g. `is:bookmarked mitochondria`. */
export const BOOKMARKED_TERM = 'is:bookmarked'

const TERM = new RegExp(`(^|\\s)${BOOKMARKED_TERM}(?=\\s|$)`, 'gi')

/** Splits a card search into the text to find and whether only bookmarked cards are wanted. */
export function parseSearch(query: string): { text: string; bookmarkedOnly: boolean } {
  const text = query.replace(TERM, '').trim()
  return { text, bookmarkedOnly: text !== query.trim() }
}

/** The search with the bookmark term added or taken out, the rest of it left as it is. */
export function withBookmarkTerm(query: string, bookmarkedOnly: boolean): string {
  const { text } = parseSearch(query)
  return bookmarkedOnly ? `${BOOKMARKED_TERM} ${text}`.trim() : text
}
