import type { NoteEntry } from '../shared/notes'
import { fieldText, stem, words } from './cardGraph'
import { embeddingText, hashOf, normalized, passageHash, type EmbeddingCache } from './embeddings'
import type { SearchEmbedder } from './graphMethods'
import { passageText, passagesOf, type Passage } from './passages'
import { similarTexts } from './similar'

// Finding the learner's cards and note passages on a topic for an AI assistant (specs/semantic-search.md): by
// meaning with an embedding plug-in, and by words, the two rankings merged. The embeddings are brought up to date in
// the background; a search never waits for that, nor longer than `QUERY_BUDGET_MS` for the plug-in. No Electrobun
// import: the tests use it with fake embedders.

/** How long embedding the query may take, starting the plug-in and loading its model included. */
export const QUERY_BUDGET_MS = 5000
/** The least cosine similarity of meaning for a result: below it, the multilingual model finds unrelated texts alike. */
export const MEANING_THRESHOLD = 0.45
/** The least word similarity for a result, as `similar_cards` has. */
export const WORD_THRESHOLD = 0.1
/** Reciprocal rank fusion: a result's score is the sum of 1 / (k + rank) over the rankings it is in. */
const FUSION_K = 60
/** Texts per request to the plug-in in the background: it answers one request at a time, and a query waits behind one. */
const BATCH = 16
export const MAX_RESULTS = 30
/** At most this much of a card's front and of its back is returned. */
const SIDE_CHARS = 1000

export interface SearchCard {
  id: number
  deckId: number
  front: string
  back: string
}

/** The notes folder as search reads it. */
export interface NotesReader {
  tree(): NoteEntry[]
  read(path: string): string
}

/** Where the material comes from, and the plug-in methods to embed it with. */
export interface MaterialSource {
  /** The cards of a deck and its subdecks, or of all decks. */
  cards(deckId: number | null): SearchCard[]
  notes(): NotesReader
  embedder(): Promise<SearchEmbedder | { reason: string }>
  /** The cache's names of the installed plug-ins' methods; null while that is not known for sure. */
  installedMethods(): string[] | null
}

export type FoundCard = { kind: 'card'; id: number; deckId: number; front: string; back: string; score: number }
export type FoundPassage = { kind: 'passage'; path: string; note: string; heading: string; firstLine: number; lastLine: number; text: string; score: number }
export type Found = FoundCard | FoundPassage

export interface FindResult {
  method: 'meaning' | 'words'
  notice: string | null
  results: Found[]
}

interface Item {
  found: Omit<FoundCard, 'score'> | Omit<FoundPassage, 'score'>
  /** What is compared: the text that is embedded, and whose words count. */
  text: string
  /** The cache's hash of the embedding made from `text`. */
  hash: (method: string) => string
}

/** A note's passages with what search needs of each. */
interface NotePassage extends Passage {
  path: string
  note: string
  embedded: string
}

/** The words that say what a text is about, as the card graph counts them: no stop words, each as its stem. */
const topicWords = (text: string): string[] => words(text).map(stem)

const cardSide = (html: string): string => {
  const text = fieldText(html).replace(/\s+/g, ' ').trim()
  return text.length > SIDE_CHARS ? `${text.slice(0, SIDE_CHARS)}…` : text
}

const plural = (n: number, word: string): string => `${n.toLocaleString('en-US')} ${word}${n === 1 ? '' : 's'}`

/** The promise's value, or the signal's reason once it is aborted (the work goes on, unheard). */
function untilStopped<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  promise.catch(() => {})
  return new Promise<T>((resolve, reject) => {
    const stop = (): void => reject(new Error('search stopped'))
    if (signal.aborted) return stop()
    signal.addEventListener('abort', stop, { once: true })
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop))
  })
}

/** The promise's value, or null when it takes longer than `ms` (it goes on, unheard). */
function within<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), ms)))
  promise.catch(() => {})
  return Promise.race([promise, late]).finally(() => clearTimeout(timer))
}

export class MaterialSearch {
  private indexing: Promise<void> | null = null
  private again = false
  private stopped = new AbortController()

  constructor(
    private readonly source: MaterialSource,
    private readonly cache: EmbeddingCache,
    private readonly budgetMs = QUERY_BUDGET_MS
  ) {}

  /** The best cards and note passages for a query, best first; with `deckId`, cards of that deck and its subdecks. */
  async find(query: string, { deckId = null, limit = 10 }: { deckId?: number | null; limit?: number } = {}): Promise<FindResult> {
    this.refresh()
    const items = [...this.cardItems(deckId), ...this.passageItems().items]
    const wordRanking = similarTexts(
      items.map((item) => topicWords(item.text)),
      topicWords(query),
      { minSimilarity: WORD_THRESHOLD }
    ).map((r) => r.index)

    const meaning = await this.byMeaning(query, items)
    const rankings = 'ranking' in meaning ? [meaning.ranking, wordRanking] : [wordRanking]
    const fused = new Map<number, number>()
    for (const ranking of rankings) ranking.forEach((index, rank) => fused.set(index, (fused.get(index) ?? 0) + 1 / (FUSION_K + rank + 1)))
    // the best a result can score, first in every ranking, is 1
    const best = rankings.length / (FUSION_K + 1)
    const results = [...fused]
      .sort((a, b) => b[1] - a[1] || a[0] - b[0])
      .slice(0, Math.min(Math.max(1, limit), MAX_RESULTS))
      .map(([index, score]) => ({ ...items[index].found, score: Math.round((score / best) * 1000) / 1000 }))
    return { method: 'ranking' in meaning ? 'meaning' : 'words', notice: meaning.notice, results }
  }

  /** Brings the embeddings up to date in the background, once at a time: asked while it runs, it runs once more. */
  refresh(): void {
    if (this.stopped.signal.aborted) return
    if (this.indexing) {
      this.again = true
      return
    }
    this.indexing = (async () => {
      do {
        this.again = false
        try {
          await this.index()
        } catch (e) {
          if (!this.stopped.signal.aborted) console.error('Search: embedding cards and notes failed:', e)
        }
      } while (this.again && !this.stopped.signal.aborted)
    })().finally(() => (this.indexing = null))
  }

  /** Waits for the background embedding, e.g. in tests. */
  async settled(): Promise<void> {
    while (this.indexing) await this.indexing
  }

  /** Stops the background embedding, e.g. when the app quits. */
  stop(): void {
    this.stopped.abort()
  }

  private async byMeaning(query: string, items: readonly Item[]): Promise<{ ranking: number[]; notice: string | null } | { notice: string }> {
    const embedded = await within(
      this.source.embedder().then(async (embedder) => ('reason' in embedder ? embedder : { embedder, vector: (await embedder.embed([query]))[0] })),
      this.budgetMs
    ).catch((e: unknown) => ({ reason: `the plug-in failed (${e instanceof Error ? e.message : String(e)})` }))
    if (!embedded) return { notice: `Searched by words: the plug-in did not answer within ${this.budgetMs / 1000} seconds (it may be loading its model)` }
    if ('reason' in embedded) return { notice: `Searched by words: ${embedded.reason}` }
    const method = embedded.embedder.method
    const asked = normalized(embedded.vector)
    const cards = this.cache.all(method)
    const passages = this.cache.passages(method)
    const scored: [number, number][] = []
    let cardCount = 0
    let cardsEmbedded = 0
    let passageCount = 0
    let passagesEmbedded = 0
    items.forEach((item, index) => {
      const hash = item.hash(method)
      let vector: Float32Array | undefined
      if (item.found.kind === 'card') {
        cardCount++
        const kept = cards.get(item.found.id)
        if (kept?.hash === hash) vector = kept.vector
        if (vector) cardsEmbedded++
      } else {
        passageCount++
        vector = passages.get(hash)
        if (vector) passagesEmbedded++
      }
      if (!vector || vector.length !== asked.length) return
      let dot = 0
      for (let i = 0; i < vector.length; i++) dot += vector[i] * asked[i]
      if (dot >= MEANING_THRESHOLD) scored.push([index, dot])
    })
    const ranking = scored.sort((a, b) => b[1] - a[1] || a[0] - b[0]).map(([index]) => index)
    const complete = cardsEmbedded === cardCount && passagesEmbedded === passageCount
    const parts = [
      cardCount ? `${cardsEmbedded.toLocaleString('en-US')} of ${plural(cardCount, 'card')}` : null,
      passageCount ? `${passagesEmbedded.toLocaleString('en-US')} of ${plural(passageCount, 'note passage')}` : null
    ].filter(Boolean)
    return { ranking, notice: complete ? null : `${parts.join(' and ')} by meaning so far, the rest by words` }
  }

  private cardItems(deckId: number | null): Item[] {
    return this.source.cards(deckId).flatMap((card) => {
      const text = embeddingText(card)
      if (!text) return []
      return [{ found: { kind: 'card', id: card.id, deckId: card.deckId, front: cardSide(card.front), back: cardSide(card.back) }, text, hash: (method: string) => hashOf(method, text) }]
    })
  }

  /** Every note's passages; `complete` is false when the folder or a note could not be read. */
  private notePassages(): { passages: NotePassage[]; complete: boolean } {
    const passages: NotePassage[] = []
    let complete = true
    let reader: NotesReader
    let tree: NoteEntry[]
    try {
      reader = this.source.notes()
      tree = reader.tree()
    } catch {
      return { passages, complete: false }
    }
    const visit = (entries: readonly NoteEntry[]): void => {
      for (const entry of entries) {
        if (entry.kind === 'folder') visit(entry.children)
        if (entry.kind !== 'note') continue
        try {
          for (const p of passagesOf(reader.read(entry.path))) passages.push({ ...p, path: entry.path, note: entry.name, embedded: passageText(p) })
        } catch {
          complete = false
        }
      }
    }
    visit(tree)
    return { passages, complete }
  }

  private passageItems(): { items: Item[]; complete: boolean } {
    const { passages, complete } = this.notePassages()
    const items = passages.map((p): Item => {
      const hash = passageHash(p.embedded)
      return {
        found: { kind: 'passage', path: p.path, note: p.note, heading: p.headings.join(' › '), firstLine: p.firstLine, lastLine: p.lastLine, text: p.text },
        text: p.embedded,
        hash: () => hash
      }
    })
    return { items, complete }
  }

  /** One pass: the cards not embedded yet or changed, then the passages; then forgets the passages no note has. */
  private async index(): Promise<void> {
    const signal = this.stopped.signal
    const embedder = await untilStopped(this.source.embedder(), signal)
    if ('reason' in embedder) return
    const { method } = embedder

    const kept = this.cache.all(method)
    const cards = this.cardItems(null)
      .map((item) => ({ id: item.found.kind === 'card' ? item.found.id : 0, text: item.text, hash: item.hash(method) }))
      .filter((card) => kept.get(card.id)?.hash !== card.hash)
    for (let i = 0; i < cards.length && !signal.aborted; i += BATCH) {
      const batch = cards.slice(i, i + BATCH)
      const vectors = await untilStopped(embedder.embed(batch.map((c) => c.text)), signal)
      this.cache.put(method, batch.map((c, k) => ({ id: c.id, hash: c.hash, vector: normalized(vectors[k]) })))
    }

    const { items, complete } = this.passageItems()
    const have = this.cache.passages(method)
    const missing = [...new Map(items.map((item) => [item.hash(method), item.text])).entries()].filter(([hash]) => !have.has(hash))
    for (let i = 0; i < missing.length && !signal.aborted; i += BATCH) {
      const batch = missing.slice(i, i + BATCH)
      const vectors = await untilStopped(embedder.embed(batch.map(([, text]) => text)), signal)
      this.cache.putPassages(method, batch.map(([hash], k) => ({ hash, vector: normalized(vectors[k]) })))
    }

    // only after a full pass over notes that could all be read: a folder that is gone for a moment forgets nothing
    const methods = this.source.installedMethods()
    if (complete && items.length > 0 && methods) this.cache.prunePassages(new Set(items.map((item) => item.hash(method))), methods)
  }
}
