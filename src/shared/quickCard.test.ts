import { describe, expect, it } from 'vitest'
import { searchHidesNewCard, typedField } from './quickCard'

describe('typedField', () => {
  it('keeps typed tags and signs as text', () => {
    expect(typedField('<b>')).toBe('&lt;b&gt;')
    expect(typedField(' a < b && c ')).toBe('a &lt; b &amp;&amp; c')
    expect(typedField('&lt;')).toBe('&amp;lt;')
  })

  it('is empty for spaces only', () => {
    expect(typedField('  \u00a0 ')).toBe('')
  })
})

describe('searchHidesNewCard', () => {
  const card = { front: 'Essere', back: 'to be' }

  it('shows the card without a search or when either side matches', () => {
    expect(searchHidesNewCard('', card)).toBe(false)
    expect(searchHidesNewCard('  ', card)).toBe(false)
    expect(searchHidesNewCard('ESS', card)).toBe(false)
    expect(searchHidesNewCard('to b', card)).toBe(false)
  })

  it('hides the card when neither side matches', () => {
    expect(searchHidesNewCard('avere', card)).toBe(true)
  })

  it('hides every new card behind the bookmark filter', () => {
    expect(searchHidesNewCard('is:bookmarked', card)).toBe(true)
    expect(searchHidesNewCard('is:bookmarked ess', card)).toBe(true)
  })

  it('ignores the case of plain letters only, like the card search', () => {
    expect(searchHidesNewCard('über', { front: 'Über', back: 'over' })).toBe(true)
  })
})
