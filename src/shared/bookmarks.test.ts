import { describe, expect, it } from 'vitest'
import { parseSearch, withBookmarkTerm } from './bookmarks'

describe('parseSearch', () => {
  it('takes the term out wherever it stands, in any case', () => {
    expect(parseSearch('is:bookmarked')).toEqual({ text: '', bookmarkedOnly: true })
    expect(parseSearch('IS:Bookmarked  cell wall')).toEqual({ text: 'cell wall', bookmarkedOnly: true })
    expect(parseSearch('cell is:bookmarked wall')).toEqual({ text: 'cell wall', bookmarkedOnly: true })
  })

  it('leaves other text alone, also a longer word that starts with the term', () => {
    expect(parseSearch('  cell  wall ')).toEqual({ text: 'cell  wall', bookmarkedOnly: false })
    expect(parseSearch('is:bookmarkedish')).toEqual({ text: 'is:bookmarkedish', bookmarkedOnly: false })
    expect(parseSearch('xis:bookmarked')).toEqual({ text: 'xis:bookmarked', bookmarkedOnly: false })
  })
})

describe('withBookmarkTerm', () => {
  it('adds the term in front once, and takes it out again', () => {
    expect(withBookmarkTerm('cell', true)).toBe('is:bookmarked cell')
    expect(withBookmarkTerm('is:bookmarked cell', true)).toBe('is:bookmarked cell')
    expect(withBookmarkTerm('', true)).toBe('is:bookmarked')
    expect(withBookmarkTerm('is:bookmarked cell', false)).toBe('cell')
    expect(withBookmarkTerm('cell', false)).toBe('cell')
  })
})
