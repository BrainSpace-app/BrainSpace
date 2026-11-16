import { describe, expect, it } from 'vitest'
import { cardsFromRows, detectDelimiter, normalizeTags, parseCsv, toCsv, variantsCell } from './csv'

describe('parseCsv', () => {
  it('parses quoted fields, escaped quotes, embedded newlines and CRLF', () => {
    const text = 'front,back\r\n"Hello, world","say ""hi"""\r\n"two\nlines",x\r\n'
    expect(parseCsv(text)).toEqual([
      ['front', 'back'],
      ['Hello, world', 'say "hi"'],
      ['two\nlines', 'x']
    ])
  })

  it('handles BOM, blank lines and a missing trailing newline', () => {
    expect(parseCsv('﻿a,b\n\nc,d')).toEqual([
      ['a', 'b'],
      ['c', 'd']
    ])
  })

  it('detects tab and semicolon delimiters and skips Anki comment lines', () => {
    expect(detectDelimiter('a\tb')).toBe('\t')
    expect(detectDelimiter('a;b;c')).toBe(';')
    expect(parseCsv('#separator:tab\n#html:false\nHund\tdog\ttag1')).toEqual([['Hund', 'dog', 'tag1']])
  })
})

describe('toCsv', () => {
  it('round-trips awkward values', () => {
    const rows = [
      ['front', 'back'],
      ['a, b', 'say "x"'],
      ['multi\nline', 'ümlaut ß']
    ]
    expect(parseCsv(toCsv(rows))).toEqual(rows)
  })
})

describe('cardsFromRows', () => {
  it('matches columns by header name', () => {
    const { cards, skipped } = cardsFromRows([
      ['Deck', 'Back', 'Front', 'Tags'],
      ['German', 'dog', 'Hund', 'animals, nouns'],
      ['German', '', 'Katze', '']
    ])
    expect(cards).toEqual([{ front: 'Hund', back: 'dog', tags: 'animals nouns', deck: 'German' }])
    expect(skipped).toBe(1)
  })

  it('is positional without a header', () => {
    expect(cardsFromRows([['Baum', 'tree', 'plants']]).cards).toEqual([
      { front: 'Baum', back: 'tree', tags: 'plants', deck: null }
    ])
  })

  it('normalizes tags', () => {
    expect(normalizeTags(' a,b  a;c ')).toBe('a b c')
  })
})

describe('card types in CSV', () => {
  const quiz = { type: 'trueFalse' as const, statement: 'Ribosomes make ATP', correct: false }

  it('reads a types column and survives a round trip', () => {
    const text = toCsv([
      ['front', 'back', 'types'],
      ['What makes ATP?', 'Mitochondria', variantsCell([quiz])],
      ['Q', 'A', '']
    ])
    const { cards } = cardsFromRows(parseCsv(text))
    expect(cards[0].variants).toEqual([quiz])
    expect(cards[1].variants).toBeUndefined()
  })

  it('imports a card without types it cannot read', () => {
    const { cards } = cardsFromRows([
      ['front', 'back', 'types'],
      ['Q', 'A', '{not json'],
      ['Q2', 'A2', '[{"type":"cloze","text":"no gap"}]']
    ])
    expect(cards.map((c) => c.variants)).toEqual([undefined, undefined])
  })
})
