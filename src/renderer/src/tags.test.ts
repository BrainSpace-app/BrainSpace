import { describe, expect, it } from 'vitest'
import { formatTags, parseTags, tagEntry, tagTone, typeTags } from './tags'

describe('tags', () => {
  it('reads the stored string without blanks or repeats', () => {
    expect(parseTags('  bio  neuro bio ')).toEqual(['bio', 'neuro'])
    expect(parseTags('')).toEqual([])
    expect(formatTags(['bio', 'neuro', 'bio'])).toBe('bio neuro')
  })

  it('gives a tag the same tone every time, and leech its own', () => {
    expect(tagTone('neuro')).toBe(tagTone('neuro'))
    expect(tagTone('leech')).toBe('leech')
    expect(Number(tagTone('neuro'))).toBeLessThan(6)
  })

  it('stores the word being typed, so saving mid-word keeps it', () => {
    expect(typeTags(['bio'], 'neu')).toEqual({ value: 'bio neu', draft: 'neu', added: true })
    expect(tagEntry('bio neu', 'neu', true).chips).toEqual(['bio'])
  })

  it('finishes tags on spaces and commas, also when pasted', () => {
    expect(typeTags(['bio'], 'neuro ')).toEqual({ value: 'bio neuro', draft: '', added: false })
    expect(typeTags([], 'a, b,c d')).toEqual({ value: 'a b c d', draft: 'd', added: true })
  })

  it('does not lose an existing tag when its name is typed and erased', () => {
    const typed = typeTags(['bio', 'neuro'], 'neuro')
    expect(typed).toEqual({ value: 'bio neuro', draft: 'neuro', added: false })
    expect(tagEntry(typed.value, typed.draft, typed.added).chips).toEqual(['bio', 'neuro'])
    expect(typeTags(['bio', 'neuro'], '').value).toBe('bio neuro')
  })
})
