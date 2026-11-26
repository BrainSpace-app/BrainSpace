import type { NoteEntry } from '../shared/notes'
import { fieldText, stem, words } from './cardGraph'
import { embeddingText, hashOf, normalized, passageHash, type EmbeddingCache } from './embeddings'
import type { SearchEmbedder } from './graphMethods'
import { passageText, passagesOf, type Passage } from './passages'
import { textIndex, type TextIndex } from './similar'

// Finding the learner's cards and note passages on a topic for an AI assistant (specs/semantic-search.md): by
// meaning with an embedding plug-in, and by words, the two rankings merged. The embeddings are brought up to date in
// the background; a search never waits for that, nor longer than `QUERY_BUDGET_MS` for the plug-in. No Electrobun
// import: the tests use it with fake embedders.

/** How long embedding the query may take, starting the plug-in and loading its model included. */
export const QUERY_BUDGET_MS = 5000
/**
 * The least cosine similarity of meaning for a result. Tuned on a real collection (7,375 cards, German and English)
 * with the Sentence-BERT plug-in: questions on its topics found their best card at 0.57 or more, questions on topics
 * it does not cover at 0.44 or less.
 */
export const MEANING_THRESHOLD = 0.5
/**
 * The least word similarity for a result. Higher than `similar_cards`' 0.1, as a query's words that no text has count
 * against it here: on a real collection (7,375 cards), questions on topics it covers found their cards above 0.19, and
 * at 0.1 a question it does not cover still found cards by one common word.
 */
export const WORD_THRESHOLD = 0.15
/**
 * What a result found by its words but not by its meaning needs of both together, where its meaning is known: shared
 * words alone are often a homonym or a word the question is asked with ("CUPS" for "cup"), and then the meaning is far
 * off, while an exact name or term the model misses still has words enough.
 */
export const TOGETHER_THRESHOLD = 0.55
/** Reciprocal rank fusion: a result's score is the sum of 1 / (k + rank) over the rankings it is in. */
const FUSION_K = 60
/** Texts per request to the plug-in in the background: it answers one request at a time, and a query waits behind one. */
const BATCH = 16
/** A pass gives up after this many batches in a row the plug-in failed on as a whole. */
const FAILED_BATCHES = 3
export const MAX_RESULTS = 30
/** At most this much of a card's front and of its back is returned. */
const SIDE_CHARS = 1000

export interface SearchCard {
  id: number
  deckId: number
  front: string
  back: string
}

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

/**
 * How well a result matches: `score` from its ranks (1 when it is first by meaning and by words), and its similarity
 * by meaning and by words, null where it was not found that way.
 */
export interface Match {
  score: number
  meaning: number | null
  words: number | null
}
export type FoundCard = { kind: 'card'; id: number; deckId: number; front: string; back: string } & Match
export type FoundPassage = { kind: 'passage'; path: string; note: string; heading: string; firstLine: number; lastLine: number; text: string } & Match
export type Found = FoundCard | FoundPassage

/** Results by position in the items, best first, with their similarity. */
type Ranking = { index: number; similarity: number }[]

export interface FindResult {
  method: 'meaning' | 'words'
  notice: string | null
  results: Found[]
}

interface Item {
  found: Omit<FoundCard, keyof Match> | Omit<FoundPassage, keyof Match>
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
  hash: string
}

/** The words that say what a text is about, as the card graph counts them: no stop words, each as its stem. */
const topicWords = (text: string): string[] => words(text).map(stem)

/** Words a question is asked with that the card graph's stop words leave in, as they say little in a card's text. */
const QUESTION_WORDS = new Set(
  `ich du mich mir dich dir mein meine meinem meinen meiner dein deine deinem deinen uns euch unser unsere
  brauche braucht brauchen bitte möchte möchten will wollen weiß wissen help need needs please tell against`.split(/\s+/)
)

/** A query's topic words: also without the words it is asked with. */
const queryWords = (text: string): string[] => words(text).filter((w) => !QUESTION_WORDS.has(w)).map(stem)

const cardSide = (html: string): string => {
  const text = fieldText(html).replace(/\s+/g, ' ').trim()
  return text.length > SIDE_CHARS ? `${text.slice(0, SIDE_CHARS)}…` : text
}

const round = (x: number): number => Math.round(x * 1000) / 1000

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
  // kept from one search to the next, for what did not change: a search reads every card and note
  private wordsOfText = new Map<string, string[]>()
  private passagesOfNote = new Map<string, { body: string; passages: NotePassage[] }>()
  private words: { docs: readonly string[][]; search: TextIndex } | null = null
  /** Texts the plug-in failed on while it embedded others, by method and hash. */
  private unembeddable = new Set<string>()

  constructor(
    private readonly source: MaterialSource,
    private readonly cache: EmbeddingCache,
    private readonly budgetMs = QUERY_BUDGET_MS
  ) {}

  /** The best cards and note passages for a query, best first; with `deckId`, cards of that deck and its subdecks. */
  async find(query: string, { deckId = null, limit = 10 }: { deckId?: number | null; limit?: number } = {}): Promise<FindResult> {
    this.refresh()
    const items = [...this.cardItems(deckId), ...this.passageItems().items]
    const wordMatches: Ranking = this.wordIndex(items)(queryWords(query), { minSimilarity: WORD_THRESHOLD })
    const meaning = await this.byMeaning(query, items)
    const byMeaning: Ranking = 'ranking' in meaning ? meaning.ranking : []
    const known = 'ranking' in meaning ? meaning.all : new Map<number, number>()
    const meant = new Set(byMeaning.map((r) => r.index))
    const byWords = wordMatches.filter(
      ({ index, similarity }) => meant.has(index) || !known.has(index) || similarity + known.get(index)! >= TOGETHER_THRESHOLD
    )
    const rankings = 'ranking' in meaning ? [byMeaning, byWords] : [byWords]
    const fused = new Map<number, number>()
    for (const ranking of rankings) ranking.forEach(({ index }, rank) => fused.set(index, (fused.get(index) ?? 0) + 1 / (FUSION_K + rank + 1)))
    // the best a result can score, first in every ranking, is 1
    const best = rankings.length / (FUSION_K + 1)
    const wordings = new Map(byWords.map((r) => [r.index, r.similarity]))
    const results = [...fused]
      .sort((a, b) => b[1] - a[1] || a[0] - b[0])
      .slice(0, Math.min(Math.max(1, limit), MAX_RESULTS))
      .map(([index, score]): Found => ({
        ...items[index].found,
        score: round(score / best),
        meaning: known.has(index) ? round(known.get(index)!) : null,
        words: wordings.get(index) ?? null
      }))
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

  /**
   * The results by meaning, at least `MEANING_THRESHOLD`, and the similarity of every item that has an embedding; or
   * why there are none.
   */
  private async byMeaning(query: string, items: readonly Item[]): Promise<{ ranking: Ranking; all: Map<number, number>; notice: string | null } | { notice: string }> {
    // quitting: the plug-in processes are stopped, and asking would start one again
    if (this.stopped.signal.aborted) return { notice: 'Searched by words: the app is quitting' }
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
    const all = new Map<number, number>()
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
      all.set(index, dot)
    })
    const ranking = [...all]
      .filter(([, dot]) => dot >= MEANING_THRESHOLD)
      .sort((a, b) => b[1] - a[1] || a[0] - b[0])
      .map(([index, dot]) => ({ index, similarity: round(dot) }))
    const complete = cardsEmbedded === cardCount && passagesEmbedded === passageCount
    const parts = [
      cardCount ? `${cardsEmbedded.toLocaleString('en-US')} of ${plural(cardCount, 'card')}` : null,
      passageCount ? `${passagesEmbedded.toLocaleString('en-US')} of ${plural(passageCount, 'note passage')}` : null
    ].filter(Boolean)
    return { ranking, all, notice: complete ? null : `${parts.join(' and ')} by meaning so far, the rest by words` }
  }

  /** The items' word index, made again only when an item's text changed. */
  private wordIndex(items: readonly Item[]): TextIndex {
    const known = this.wordsOfText
    const docs = items.map((item) => known.get(item.text) ?? topicWords(item.text))
    this.wordsOfText = new Map(items.map((item, i) => [item.text, docs[i]]))
    const kept = this.words
    if (kept && kept.docs.length === docs.length && kept.docs.every((d, i) => d === docs[i])) return kept.search
    this.words = { docs, search: textIndex(docs) }
    return this.words.search
  }

  private cardItems(deckId: number | null): Item[] {
    return this.source.cards(deckId).flatMap((card) => {
      const text = embeddingText(card)
      if (!text) return []
      return [{ found: { kind: 'card', id: card.id, deckId: card.deckId, front: cardSide(card.front), back: cardSide(card.back) }, text, hash: (method: string) => hashOf(method, text) }]
    })
  }

  /** Every note's passages that could be read; `complete` is false when the folder could not be read. */
  private notePassages(): { passages: NotePassage[]; complete: boolean } {
    const passages: NotePassage[] = []
    let reader: NotesReader
    let tree: NoteEntry[]
    try {
      reader = this.source.notes()
      tree = reader.tree()
    } catch {
      return { passages, complete: false }
    }
    const before = this.passagesOfNote
    const now = new Map<string, { body: string; passages: NotePassage[] }>()
    const visit = (entries: readonly NoteEntry[]): void => {
      for (const entry of entries) {
        if (entry.kind === 'folder') visit(entry.children)
        if (entry.kind !== 'note') continue
        try {
          const body = reader.read(entry.path)
          const kept = before.get(entry.path)
          const split =
            kept?.body === body
              ? kept.passages
              : passagesOf(body).map((p) => {
                  const embedded = passageText(p)
                  return { ...p, path: entry.path, note: entry.name, embedded, hash: passageHash(embedded) }
                })
          now.set(entry.path, { body, passages: split })
          passages.push(...split)
        } catch {
          // unreadable, for now or for good: it is not searched, nor are its embeddings kept
        }
      }
    }
    visit(tree)
    this.passagesOfNote = now
    return { passages, complete: true }
  }

  private passageItems(): { items: Item[]; complete: boolean } {
    const { passages, complete } = this.notePassages()
    const items = passages.map(
      (p): Item => ({
        found: { kind: 'passage', path: p.path, note: p.note, heading: p.headings.join(' › '), firstLine: p.firstLine, lastLine: p.lastLine, text: p.text },
        text: p.embedded,
        hash: () => p.hash
      })
    )
    return { items, complete }
  }

  /**
   * One pass: the cards not embedded yet or changed, then the passages; then forgets the passage embeddings no note and
   * no installed plug-in has. It ends early when the plug-in is turned off or another method is to be used. A batch the
   * plug-in fails on is set aside and the pass goes on, until `FAILED_BATCHES` fail in a row: then the plug-in itself
   * is failing, and the next pass tries all again. Once it embedded anything, the texts it failed on are not tried
   * again until the app starts again.
   */
  private async index(): Promise<void> {
    const signal = this.stopped.signal
    const methods = this.source.installedMethods()
    const embedder = await untilStopped(this.source.embedder(), signal)
    if ('reason' in embedder) {
      if (methods) this.cache.prunePassages(null, methods)
      return
    }
    const { method } = embedder
    const key = (hash: string): string => `${method}\n${hash}`
    const stillUsed = async (): Promise<boolean> => {
      const now = await untilStopped(this.source.embedder(), signal)
      return !('reason' in now) && now.method === method
    }
    const setAside: string[] = []
    let embedded = false
    let failedInRow = 0
    const embedBatch = async (batch: readonly { hash: string; text: string }[]): Promise<(Float32Array | null)[]> => {
      const { vectors, failure } = await this.embedEach(embedder, batch)
      if (batch.length && vectors.every((v) => v === null)) {
        if (++failedInRow >= FAILED_BATCHES) throw failure instanceof Error ? failure : new Error(String(failure))
      } else if (batch.length) {
        failedInRow = 0
        embedded = true
      }
      batch.forEach((item, k) => {
        if (!vectors[k]) setAside.push(key(item.hash))
      })
      return vectors
    }

    try {
      const kept = this.cache.all(method)
      const cards = this.cardItems(null)
        .map((item) => ({ id: item.found.kind === 'card' ? item.found.id : 0, text: item.text, hash: item.hash(method) }))
        .filter((card) => kept.get(card.id)?.hash !== card.hash && !this.unembeddable.has(key(card.hash)))
      for (let i = 0; i < cards.length; i += BATCH) {
        if (!(await stillUsed())) return
        // the card graph embeds cards with the same plug-in: those it made meanwhile are not made again
        const meanwhile = this.cache.get(method, cards.slice(i, i + BATCH))
        const batch = cards.slice(i, i + BATCH).filter((c) => !meanwhile.has(c.id))
        const vectors = await embedBatch(batch)
        this.cache.put(method, batch.flatMap((c, k) => (vectors[k] ? [{ id: c.id, hash: c.hash, vector: vectors[k] }] : [])))
      }

      const { items, complete } = this.passageItems()
      const have = this.cache.passages(method)
      const missing = [...new Map(items.map((item) => [item.hash(method), item.text])).entries()]
        .filter(([hash]) => !have.has(hash) && !this.unembeddable.has(key(hash)))
        .map(([hash, text]) => ({ hash, text }))
      for (let i = 0; i < missing.length; i += BATCH) {
        if (!(await stillUsed())) return
        const batch = missing.slice(i, i + BATCH)
        const vectors = await embedBatch(batch)
        this.cache.putPassages(method, batch.flatMap((p, k) => (vectors[k] ? [{ hash: p.hash, vector: vectors[k] }] : [])))
      }

      if (!methods) return
      // a folder that is gone for a moment, or empty, forgets nothing of what its notes had
      this.cache.prunePassages(complete && items.length > 0 ? new Set(items.map((item) => item.hash(method))) : null, methods)
    } finally {
      if (embedded) for (const k of setAside) this.unembeddable.add(k)
    }
  }

  /** The texts' vectors, null for a text the plug-in failed on: a batch that fails is tried again a text at a time. */
  private async embedEach(embedder: SearchEmbedder, batch: readonly { text: string }[]): Promise<{ vectors: (Float32Array | null)[]; failure: unknown }> {
    if (!batch.length) return { vectors: [], failure: null }
    const signal = this.stopped.signal
    const embed = async (texts: string[]): Promise<Float32Array[]> => (await untilStopped(embedder.embed(texts), signal)).map(normalized)
    let failure: unknown
    try {
      return { vectors: await embed(batch.map((b) => b.text)), failure: null }
    } catch (e) {
      if (signal.aborted) throw e
      failure = e
    }
    if (batch.length === 1) return { vectors: [null], failure }
    const vectors: (Float32Array | null)[] = []
    for (const item of batch) {
      try {
        vectors.push((await embed([item.text]))[0])
      } catch (e) {
        if (signal.aborted) throw e
        failure = e
        vectors.push(null)
      }
    }
    return { vectors, failure }
  }
}
