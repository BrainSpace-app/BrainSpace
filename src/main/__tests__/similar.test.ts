import { describe, expect, it } from 'vitest'
import { duplicatePairs, duplicatePairsAsync, similarCards, similarTexts, terms } from '../similar'

const cards = [
  { id: 1, front: '<p>What makes <b>ATP</b> in the cell?</p>', back: '<p>The mitochondria</p>' },
  { id: 2, front: '<p>Which organelle makes ATP?</p>', back: '<p>Mitochondria</p>' },
  { id: 3, front: '<p>What does the ribosome make?</p>', back: '<p>Proteins</p>' },
  { id: 4, front: '<p>Capital of Italy?</p>', back: '<p>Rome</p>' },
  { id: 5, front: '<p>What makes ATP in the cell?</p>', back: '<p>The mitochondria</p>' }
]

describe('similar cards', () => {
  it('reads the words of the HTML, without case and accents', () => {
    expect(terms('<p>Qu<b>é</b> es ATP? A</p>')).toEqual(['que', 'es', 'atp'])
  })

  it('finds the cards most like a card, leaving the card out', () => {
    const found = similarCards(cards, `${cards[0].front} ${cards[0].back}`, { exclude: 1 })
    // the same card first, then the one about the same thing; one sharing only "what" and "the" comes last
    expect(found.map((f) => f.id).slice(0, 2)).toEqual([5, 2])
    expect(found[0].similarity).toBe(1)
    expect(found.find((f) => f.id === 3)?.similarity ?? 0).toBeLessThan(found[1].similarity)
    expect(similarCards(cards, 'Rome Italy')[0].id).toBe(4)
    expect(similarCards(cards, 'nothing alike')).toEqual([])
  })

  it('finds pairs that say almost the same', () => {
    expect(duplicatePairs(cards)).toEqual([{ a: 1, b: 5, similarity: 1 }])
    expect(duplicatePairs(cards, { minSimilarity: 0.3 }).map((p) => [p.a, p.b])).toContainEqual([1, 2])
  })

  it('keeps only the best pairs it was asked for, also among thousands of equal cards', async () => {
    const same = Array.from({ length: 3000 }, (_, i) => ({ id: i + 1, front: '<p>What makes ATP?</p>', back: '<p>Mitochondria</p>' }))
    const before = process.memoryUsage().heapUsed
    const pairs = duplicatePairs(same, { limit: 1 })
    expect(pairs).toEqual([{ a: 1, b: 2, similarity: 1 }])
    // 4.5 million pairs as objects would take hundreds of MB
    expect(process.memoryUsage().heapUsed - before).toBeLessThan(64 * 1024 * 1024)
    expect(await duplicatePairsAsync(same, { limit: 3 })).toEqual([
      { a: 1, b: 2, similarity: 1 },
      { a: 1, b: 3, similarity: 1 },
      { a: 1, b: 4, similarity: 1 }
    ])
  })
})

describe('similar texts', () => {
  const docs = [['backpropagation', 'error', 'gradient'], ['paris', 'capital'], ['gradient', 'descent'], []]

  it('ranks texts given as their words by the query, most similar first, by position', () => {
    const found = similarTexts(docs, ['gradient', 'descent'])
    expect(found.map((f) => f.index)).toEqual([2, 0])
    expect(found[0].similarity).toBeGreaterThan(found[1].similarity)
  })

  it('finds a text less like a query that has words no text has', () => {
    const alone = similarTexts(docs, ['paris'])[0].similarity
    const withOthers = similarTexts(docs, ['paris', 'football', 'world'])[0].similarity
    expect(withOthers).toBeLessThan(alone)
  })

  it('finds nothing for words no text has, or for no words', () => {
    expect(similarTexts(docs, ['ribosome'])).toEqual([])
    expect(similarTexts(docs, [])).toEqual([])
  })

  it('keeps texts above the least similarity, up to the limit, ties by position', () => {
    expect(similarTexts([['a1'], ['a1']], ['a1'])).toEqual([
      { index: 0, similarity: 1 },
      { index: 1, similarity: 1 }
    ])
    expect(similarTexts([['a1'], ['a1']], ['a1'], { limit: 1 })).toHaveLength(1)
    expect(similarTexts(docs, ['backpropagation'], { minSimilarity: 0.9 })).toEqual([])
  })
})
