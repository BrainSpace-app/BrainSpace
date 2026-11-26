// Cards that say alike, by their words: TF-IDF vectors compared by cosine, through an index from words to cards so
// only cards that share a word are compared. For the MCP tools similar_cards and find_duplicates (mcp.ts), and for
// any texts in `similarTexts` (search, materialSearch.ts). Pure: no database, no Electrobun.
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

/**
 * The texts (each as its words) as weighted word vectors, and a way to turn other words into one with the same
 * weights. With `unknown`, words no text has count towards that vector's length, as words only one text has: a query
 * that shares one word of four with a text is less like it than one that shares its only word.
 */
function vectorize(docs: readonly (readonly string[])[]): { vectors: Vector[]; of: (words: readonly string[], unknown?: boolean) => Vector } {
  const ids = new Map<string, number>()
  const df: number[] = []
  for (const words of docs)
    for (const word of new Set(words)) {
      let id = ids.get(word)
      if (id === undefined) ids.set(word, (id = ids.size))
      df[id] = (df[id] ?? 0) + 1
    }
  const n = docs.length
  const weigh = (words: readonly string[], unknown = false): Vector => {
    const counts = new Map<number, number>()
    const missing = new Map<string, number>()
    for (const word of words) {
      const id = ids.get(word)
      if (id !== undefined) counts.set(id, (counts.get(id) ?? 0) + 1)
      else if (unknown) missing.set(word, (missing.get(word) ?? 0) + 1)
    }
    const terms = [...counts.keys()]
    const raw = terms.map((t) => (1 + Math.log(counts.get(t)!)) * Math.log(1 + n / df[t]))
    const absent = [...missing.values()].map((c) => (1 + Math.log(c)) * Math.log(1 + n))
    const length = Math.hypot(...raw, ...absent) || 1
    return { terms, weights: raw.map((w) => w / length) }
  }
  return { vectors: docs.map((words) => weigh(words)), of: weigh }
}

const cardTerms = (cards: readonly TextCard[]): string[][] => cards.map((c) => terms(`${c.front} ${c.back}`))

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
  const { vectors, of } = vectorize(cardTerms(cards))
  return [...scores(of(terms(text)), postings(vectors))]
    .filter(([doc, s]) => cards[doc].id !== exclude && s >= minSimilarity)
    .sort((a, b) => b[1] - a[1] || cards[a[0]].id - cards[b[0]].id)
    .slice(0, limit)
    .map(([doc, s]) => ({ id: cards[doc].id, similarity: round(s) }))
}

export interface TextQuery {
  limit?: number
  minSimilarity?: number
}

/** Texts made ready once to be searched by their words many times (see `similarTexts`). */
export type TextIndex = (query: readonly string[], options?: TextQuery) => { index: number; similarity: number }[]

/**
 * The texts, each given as its words, ready to be searched by the words of a query: the caller chooses which words
 * count. A search gives the texts most like the query, most similar first and at least `minSimilarity`, by position
 * in `docs`. Query words no text has make the query less like every text.
 */
export function textIndex(docs: readonly (readonly string[])[]): TextIndex {
  const { vectors, of } = vectorize(docs)
  const index = postings(vectors)
  return (query, { limit = Infinity, minSimilarity = 0.1 } = {}) =>
    [...scores(of(query, true), index)]
      .filter(([, s]) => s >= minSimilarity)
      .sort((a, b) => b[1] - a[1] || a[0] - b[0])
      .slice(0, limit)
      .map(([index, s]) => ({ index, similarity: round(s) }))
}

/** The texts most like a query by their words, once (see `textIndex`). */
export function similarTexts(docs: readonly (readonly string[])[], query: readonly string[], options: TextQuery = {}): { index: number; similarity: number }[] {
  return textIndex(docs)(query, options)
}

export interface DuplicatePair {
  a: number
  b: number
  similarity: number
}

/** Whether a pair ranks after another: less similar, or as similar and later by its ids. */
const ranksAfter = (x: DuplicatePair, y: DuplicatePair): boolean =>
  x.similarity < y.similarity || (x.similarity === y.similarity && (x.a > y.a || (x.a === y.a && x.b > y.b)))

/** The best `limit` pairs seen, in a heap whose root is the one that would go first. */
class BestPairs {
  private heap: DuplicatePair[] = []
  constructor(private readonly limit: number) {}

  add(pair: DuplicatePair): void {
    const heap = this.heap
    if (heap.length < this.limit) {
      heap.push(pair)
      for (let i = heap.length - 1; i > 0; ) {
        const parent = (i - 1) >> 1
        if (!ranksAfter(heap[i], heap[parent])) break
        ;[heap[i], heap[parent]] = [heap[parent], heap[i]]
        i = parent
      }
    } else if (heap.length && ranksAfter(heap[0], pair)) {
      heap[0] = pair
      for (let i = 0; ; ) {
        const left = 2 * i + 1
        const right = left + 1
        let worst = i
        if (left < heap.length && ranksAfter(heap[left], heap[worst])) worst = left
        if (right < heap.length && ranksAfter(heap[right], heap[worst])) worst = right
        if (worst === i) break
        ;[heap[i], heap[worst]] = [heap[worst], heap[i]]
        i = worst
      }
    }
  }

  /** Whether a pair this similar, with these ids, would be kept: checked before one is made. */
  keeps(similarity: number, a: number, b: number): boolean {
    return this.heap.length < this.limit || ranksAfter(this.heap[0], { a, b, similarity })
  }

  sorted(): DuplicatePair[] {
    return [...this.heap].sort((x, y) => (ranksAfter(x, y) ? 1 : ranksAfter(y, x) ? -1 : 0))
  }
}

/**
 * The pairs of cards that say almost the same, a card at a time: only the best `limit` are kept, so thousands of
 * equal cards (millions of pairs) take little memory. Yields after each card, for `duplicatePairsAsync` to pause.
 */
function* duplicateSteps(cards: readonly TextCard[], minSimilarity: number, limit: number): Generator<void, DuplicatePair[]> {
  const { vectors } = vectorize(cardTerms(cards))
  const index = postings(vectors)
  const scores = new Float64Array(cards.length)
  const best = new BestPairs(limit)
  for (let doc = 0; doc < vectors.length; doc++) {
    const v = vectors[doc]
    const touched: number[] = []
    v.terms.forEach((t, i) => {
      for (const p of index.get(t) ?? []) {
        // each pair once, from its first card
        if (p.doc <= doc) continue
        if (scores[p.doc] === 0) touched.push(p.doc)
        scores[p.doc] += v.weights[i] * p.weight
      }
    })
    for (const other of touched) {
      const similarity = round(scores[other])
      scores[other] = 0
      if (similarity >= minSimilarity && best.keeps(similarity, cards[doc].id, cards[other].id))
        best.add({ a: cards[doc].id, b: cards[other].id, similarity })
    }
    yield
  }
  return best.sorted()
}

interface DuplicateOptions {
  minSimilarity?: number
  limit?: number
}

/** Pairs of cards that say almost the same (at least `minSimilarity`), most alike first. */
export function duplicatePairs(cards: readonly TextCard[], { minSimilarity = 0.8, limit = 100 }: DuplicateOptions = {}): DuplicatePair[] {
  const steps = duplicateSteps(cards, minSimilarity, limit)
  for (;;) {
    const step = steps.next()
    if (step.done) return step.value
  }
}

/** Pauses at most this often (ms), so that the main process keeps answering the window. */
const PAUSE_EVERY = 25

/** The same as `duplicatePairs`, pausing now and then: a whole collection can take seconds. */
export async function duplicatePairsAsync(cards: readonly TextCard[], { minSimilarity = 0.8, limit = 100 }: DuplicateOptions = {}): Promise<DuplicatePair[]> {
  const steps = duplicateSteps(cards, minSimilarity, limit)
  let since = performance.now()
  for (;;) {
    const step = steps.next()
    if (step.done) return step.value
    if (performance.now() - since > PAUSE_EVERY) {
      await new Promise((resolve) => setImmediate(resolve))
      since = performance.now()
    }
  }
}
