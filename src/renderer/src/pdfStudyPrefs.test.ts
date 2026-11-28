import { describe, expect, it } from 'vitest'
import { patchStudyPref } from './pdfStudyPrefs'

describe('patchStudyPref', () => {
  const prefs = { 'a.pdf': { page: 3, deckId: 1 }, 'b.pdf': { page: 9 } }

  it('keeps the same prefs when the patch changes nothing', () => {
    expect(patchStudyPref(prefs, 'a.pdf', { page: 3 })).toBe(prefs)
  })

  it('changes only the patched PDF', () => {
    const next = patchStudyPref(prefs, 'a.pdf', { page: 4 })
    expect(next).toEqual({ 'a.pdf': { page: 4, deckId: 1 }, 'b.pdf': { page: 9 } })
    expect(next['b.pdf']).toBe(prefs['b.pdf'])
  })

  it('adds a PDF that had no prefs', () => {
    expect(patchStudyPref(prefs, 'c.pdf', { page: 1 })['c.pdf']).toEqual({ page: 1 })
  })
})
