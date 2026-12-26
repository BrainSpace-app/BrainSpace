import { describe, expect, it } from 'vitest'
import { duplicatePairsAsync, similarCards, terms } from '../similar'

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

  it('finds pairs that say almost the same', async () => {
    expect(await duplicatePairsAsync(cards)).toEqual([{ a: 1, b: 5, similarity: 1 }])
    expect((await duplicatePairsAsync(cards, { minSimilarity: 0.3 })).map((p) => [p.a, p.b])).toContainEqual([1, 2])
  })

  it('keeps only the best pairs it was asked for, also among thousands of equal cards', async () => {
    const same = Array.from({ length: 3000 }, (_, i) => ({ id: i + 1, front: '<p>What makes ATP?</p>', back: '<p>Mitochondria</p>' }))
    const before = process.memoryUsage().heapUsed
    const pairs = await duplicatePairsAsync(same, { limit: 1 })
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
