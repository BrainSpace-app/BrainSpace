// Cards that say alike, by their words: TF-IDF vectors compared by cosine, through an index from words to cards so
// only cards that share a word are compared. For the MCP tools similar_cards and find_duplicates (mcp.ts). Pure: no
// database, no Electrobun.
import { plainText } from '../shared/cardTypes'

export interface TextCard {
  id: number
  front: string
  back: string
}

/** Words of two or more letters or digits, lower case, without accents. */
export function terms(html: string): string[] {
  return (
    plainText(html)
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      .match(/[\p{L}\p{N}]{2,}/gu) ?? []
  )
}

interface Vector {
  /** Word ids and their weights, the weights of length 1. */
  terms: number[]
  weights: number[]
}

/** The cards as weighted word vectors, and a way to turn another text into one with the same weights. */
function vectorize(cards: readonly TextCard[]): { vectors: Vector[]; of: (html: string) => Vector } {
  const ids = new Map<string, number>()
  const docs = cards.map((c) => terms(`${c.front} ${c.back}`))
  const df: number[] = []
  for (const words of docs)
    for (const word of new Set(words)) {
      let id = ids.get(word)
      if (id === undefined) ids.set(word, (id = ids.size))
      df[id] = (df[id] ?? 0) + 1
    }
  const n = cards.length
  const weigh = (words: string[]): Vector => {
    const counts = new Map<number, number>()
    for (const word of words) {
      const id = ids.get(word)
      if (id !== undefined) counts.set(id, (counts.get(id) ?? 0) + 1)
    }
    const terms = [...counts.keys()]
    const raw = terms.map((t) => (1 + Math.log(counts.get(t)!)) * Math.log(1 + n / df[t]))
    const length = Math.hypot(...raw) || 1
    return { terms, weights: raw.map((w) => w / length) }
  }
  return { vectors: docs.map(weigh), of: (html) => weigh(terms(html)) }
}

/** For each word, the cards that have it and its weight there. */
function postings(vectors: readonly Vector[]): Map<number, { doc: number; weight: number }[]> {
  const index = new Map<number, { doc: number; weight: number }[]>()
  vectors.forEach((v, doc) =>
    v.terms.forEach((t, i) => {
      const list = index.get(t)
      if (list) list.push({ doc, weight: v.weights[i] })
      else index.set(t, [{ doc, weight: v.weights[i] }])
    })
  )
  return index
}

/** The similarity (0–1) of `query` to each card that shares a word with it, by card position. */
function scores(query: Vector, index: Map<number, { doc: number; weight: number }[]>): Map<number, number> {
  const found = new Map<number, number>()
  query.terms.forEach((t, i) => {
    for (const p of index.get(t) ?? []) found.set(p.doc, (found.get(p.doc) ?? 0) + query.weights[i] * p.weight)
  })
  return found
}

const round = (x: number): number => Math.round(Math.min(1, x) * 1000) / 1000

/**
 * The cards most like a text (a card's front and back, or any text), most similar first, at least `minSimilarity`.
 * `exclude` leaves out a card, e.g. the one the text comes from.
 */
export function similarCards(
  cards: readonly TextCard[],
  text: string,
  { limit = 10, minSimilarity = 0.1, exclude }: { limit?: number; minSimilarity?: number; exclude?: number } = {}
): { id: number; similarity: number }[] {
  const { vectors, of } = vectorize(cards)
  return [...scores(of(text), postings(vectors))]
    .filter(([doc, s]) => cards[doc].id !== exclude && s >= minSimilarity)
    .sort((a, b) => b[1] - a[1] || cards[a[0]].id - cards[b[0]].id)
    .slice(0, limit)
    .map(([doc, s]) => ({ id: cards[doc].id, similarity: round(s) }))
}

/** Pairs of cards that say almost the same (at least `minSimilarity`), most alike first. */
export function duplicatePairs(
  cards: readonly TextCard[],
  { minSimilarity = 0.8, limit = 100 }: { minSimilarity?: number; limit?: number } = {}
): { a: number; b: number; similarity: number }[] {
  const { vectors } = vectorize(cards)
  const index = postings(vectors)
  const pairs: { a: number; b: number; similarity: number }[] = []
  vectors.forEach((v, doc) => {
    for (const [other, s] of scores(v, index))
      // each pair once, from its first card
      if (other > doc && s >= minSimilarity) pairs.push({ a: cards[doc].id, b: cards[other].id, similarity: round(s) })
  })
  return pairs.sort((x, y) => y.similarity - x.similarity || x.a - y.a || x.b - y.b).slice(0, limit)
}
