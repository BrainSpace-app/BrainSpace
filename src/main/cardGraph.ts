import type { GraphNote } from './graphNotes'
import type { CardGraph, CardGraphGroup, CardGraphTopic, TopicSize } from '../shared/api'
import { decodeEntities } from '../shared/cardHtml'
import { communityGraph, leiden } from './leiden'
import { compareInWorkers, compareRows, emptyBest, WORKERS_FROM } from './similarity'

export interface GraphCard {
  id: number
  deckId: number
  front: string
  back: string
  tags: string
}

export type GraphDocument = GraphCard | GraphNote

export function documentKey(doc: GraphDocument): string {
  return 'path' in doc ? `note:${doc.path}` : `card:${doc.id}`
}

function compareDocuments(a: GraphDocument, b: GraphDocument): number {
  if ('id' in a) return 'id' in b ? a.id - b.id : -1
  if ('id' in b) return 1
  return a.path < b.path ? -1 : a.path > b.path ? 1 : 0
}

export interface GraphOptions {
  /** The most links a card starts (it can get more from cards that link to it). */
  neighbours: number
  /** Cards less similar than this are not linked. */
  minSimilarity: number
  /** Words in more than this share of the cards are left out: they would link everything. */
  maxDocShare: number
  /** How many words name a topic. */
  topicWords: number
  /**
   * How finely the cards are split into topics: the Leiden algorithm's resolution for CPM, the weight of links a topic
   * must hold per pair of its cards. Higher: smaller topics. Topics come out alike in size for a deck and all decks.
   */
  resolution: number
  /**
   * Words the user left out, e.g. course names: like stop words, for names and for links by words. They match by stem,
   * so "Vorlesung" also leaves out "Vorlesungen".
   */
  ignoredWords: readonly string[]
}

export const GRAPH_DEFAULTS: GraphOptions = {
  neighbours: 5,
  minSimilarity: 0.2,
  maxDocShare: 0.1,
  topicWords: 3,
  resolution: 0.02,
  ignoredWords: []
}

/** The resolutions for the topic sizes the window offers (topics of about 20, 13 and 8 cards, half of them smaller). */
export const TOPIC_RESOLUTION: Record<TopicSize, number> = { large: 0.008, medium: 0.02, small: 0.05 }

/** The resolution for a topic size the window sent; anything else (also "constructor") is medium. */
export const topicResolution = (size: unknown): number =>
  typeof size === 'string' && Object.hasOwn(TOPIC_RESOLUTION, size) ? TOPIC_RESOLUTION[size as TopicSize] : TOPIC_RESOLUTION.medium

/**
 * Coarser still where this leaves more than about `GROUPS_PER_ROOT` × √(topics) groups and lone topics: a few large
 * groups read better than many of two or three topics.
 */
const GROUP_RESOLUTION = 0.25
const GROUPS_PER_ROOT = 1.5
const COARSEST_GROUPS = GROUP_RESOLUTION / 128

/**
 * The defaults with embeddings: sentence models give unrelated texts a cosine similarity well above 0 too, so a link
 * needs more than with TF-IDF, where unrelated cards share no word and score 0.
 */
export const EMBEDDING_DEFAULTS: GraphOptions = { ...GRAPH_DEFAULTS, minSimilarity: 0.5 }

/** Unit vectors by document key. */
export type Embeddings = ReadonlyMap<string, Float32Array>

const LABEL_LENGTH = 80

// Common German and English words, which say nothing about a card's topic.
const STOP_WORDS = new Set(
  `the and for are but not you all any can had her was one our out has have him his how its may new now old see two
  way who did get let put say she too use that with this from they will would there their what about which when
  make like time just know take into year your some could them than then look only come over also back after work
  first well even want because these give most such where why been being both each few more other same should very
  does doing were here into through during before under again further once off own while above below between
  answer question true false yes example examples e.g i.e etc
  der die das den dem des ein eine einer eines einem einen und oder aber auch auf aus bei bis durch für gegen ist
  sind war waren wird werden wurde wurden hat haben hatte hatten kann können konnte muss müssen soll sollen sich
  nicht noch nur schon sehr wie was wer wo wann warum welche welcher welches dass damit wenn weil als also mit
  nach von vor zum zur über unter zwischen ohne sein seine ihr ihre ihren ihrem ihres dies diese dieser dieses
  diesem diesen man mehr viele vielen alle allen jede jeder jedes beim vom ins im am um es sie er wir ihr uns
  zu so da dann denn doch hier dort gibt geben gilt wobei sowie bzw usw z.b etwa immer bereits sowohl
  frage antwort richtig falsch beispiel beispiele welche aussagen korrekt stimmt nenne nennen erkläre erklären
  beschreibe beschreiben definiere wahr wähle wählen könnte könnten kannst paar allgemein folgende folgenden
  following which correct statements choose select
  erläutere erläutern erkläre nenne skizziere zeige zeigen gib geben bestimme berechne begründe vergleiche diskutiere
  describe explain name list give state show compare discuss define
  insgesamt keine kein jeweils eigentliche eigentlich erhalten bestimmte bestimmten verschiedene verschiedenen
  vorteile nachteile vorteil nachteil unterschied unterschiede welchen welchem wieso weshalb
  advantages disadvantages difference differences main
  anzahl gleich zwei drei vier fünf sechs sieben acht neun zehn ersten erste zweite dritte
  number three four five six seven eight nine ten second third`.split(/\s+/)
)

const withoutTags = (html: string): string =>
  html
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')

/**
 * A card field's text: no markup, images, formulas' commands or entities. Tags are removed again after decoding:
 * imported cards often hold markup as text (`&lt;span style=…&gt;`), which would otherwise link unrelated cards.
 */
export function fieldText(html: string): string {
  return withoutTags(decodeEntities(withoutTags(html)))
    .replace(/&#?\w+;/g, ' ')
    .replace(/\\[a-zA-Z]+/g, ' ')
    .replace(/\{\{c\d+::/g, ' ')
}

/**
 * Words of a course's structure, alone or numbered ("Vorlesung3", "chapter", "Blatt07"): often tags, they tell where
 * a card came from, not what it is about.
 */
const STRUCTURE = /^(vorlesung|vorlesungen|lecture|lectures|chapter|kapitel|woche|week|übung|übungen|uebung|exercise|exercises|blatt|sheet|aufgabe|aufgaben|folie|folien|slide|slides|lektion|lesson|tutorium|tutorial|klausur|exam|vl|ue)\d*$/

/** A long hexadecimal id, e.g. of an image file: not a word. */
const HEX_ID = /^(?=.*\d)[0-9a-f]{12,}$/

/** An ordinal, a measurement or a size ("1st", "4ter", "100m", "16x16"): a number, not a word. */
const NUMBER_LIKE = /^\d+(st|nd|rd|th|te|ter|tes|ten|x\d+|mm|cm|m|km|g|kg|ms|s|kb|mb|gb|tb|hz|khz|mhz|ghz)$/

/**
 * The words that can say what a text is about: letters and digits, lower case, at least 3 long, no stop words,
 * numbers (also ordinals and measurements), course structure or ids.
 */
export function words(text: string): string[] {
  return (text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter(
    (w) => w.length >= 3 && !/^\p{N}+$/u.test(w) && !STOP_WORDS.has(w) && !STRUCTURE.test(w) && !HEX_ID.test(w) && !NUMBER_LIKE.test(w)
  )
}

/**
 * Endings stripped by `stem`, longest first, with what replaces them and the shortest stem they may leave. German and
 * English at once (a card's language is not known): plurals and inflections ("Robotern", "deadlocks", "Elemente",
 * "implementiert"), not word formation ("Implementierung" stays).
 */
const ENDINGS: [ending: string, replacement: string, shortest: number, when?: RegExp][] = [
  ['ierten', 'ier', 4],
  ['ierte', 'ier', 4],
  ['ieren', 'ier', 4],
  ['iert', 'ier', 4],
  ['ungen', 'ung', 4],
  ['heiten', 'heit', 4],
  ['keiten', 'keit', 4],
  ['innen', '', 4],
  ['ies', 'y', 4],
  ['ing', '', 4],
  ['ers', '', 4],
  ['ern', '', 4],
  ['ly', '', 5],
  ['ed', '', 5],
  // "merged", "used": the e stays (and goes with the next round, as in "merge")
  ['d', '', 4, /[^aeiou]ed$/],
  ['es', '', 4],
  ['en', '', 4],
  ['er', '', 4],
  ['em', '', 4],
  ['e', '', 4],
  // "Regeln", "Kugeln"
  ['n', '', 4, /[lr]n$/],
  // not after s, u or i ("class", "status", "analysis"), but in short plurals ("cuts", "gpus", "cpus")
  ['s', '', 3, /[^sui]s$|^[^aeiou]{2}us$/]
]

/**
 * A word's stem, so that the forms of one word count as one: "roboter" and "robotern" are "robot", "deadlock" and
 * "deadlocks" "deadlock". A light stemmer: it strips the longest ending it knows while enough letters stay, at most
 * three times, then a doubled last letter ("scannen", "Schritt", "Modelle": "scan", "schrit", "model"), except s.
 */
export function stem(word: string): string {
  let w = word
  for (let round = 0; round < 3; round++) {
    const ending = ENDINGS.find(
      ([end, replacement, shortest, when]) =>
        w.endsWith(end) && w.length - end.length + replacement.length >= shortest && (!when || when.test(w))
    )
    if (!ending) break
    w = w.slice(0, w.length - ending[0].length) + ending[1]
  }
  return w.length > 4 && w.at(-1) === w.at(-2) && /[^aeiouäöüs]/.test(w.at(-1)!) ? w.slice(0, -1) : w
}

/** A card's words: front, back and its tags (Anki's "Parent::Child" and "snake_case" split into words). */
function cardWords(card: GraphCard): string[] {
  const tags = card.tags.replace(/::|_/g, ' ')
  return words(`${fieldText(card.front)} ${fieldText(card.back)} ${tags}`)
}

const NOTE_STEMS = 300

function documentWords(doc: GraphDocument, ignored: ReadonlySet<string>): { forms: string[]; stems: string[] } {
  const forms: string[] = []
  const stems: string[] = []
  for (const word of 'path' in doc ? words(doc.text) : cardWords(doc)) {
    const key = stem(word)
    if (!ignored.has(key)) {
      forms.push(word)
      stems.push(key)
    }
  }
  if ('path' in doc && stems.length > NOTE_STEMS) {
    const counts = new Map<string, number>()
    for (const key of stems) counts.set(key, (counts.get(key) ?? 0) + 1)
    const top = new Set([...counts].sort((a, b) => b[1] - a[1]).slice(0, NOTE_STEMS).map(([key]) => key))
    return { forms: forms.filter((_, i) => top.has(stems[i])), stems: stems.filter((key) => top.has(key)) }
  }
  return { forms, stems }
}

/** A short, plain label for a card: the start of its front. */
function label(card: GraphCard): string {
  const text = fieldText(card.front).replace(/\s+/g, ' ').trim()
  return text.length > LABEL_LENGTH ? `${text.slice(0, LABEL_LENGTH - 1)}…` : text
}

/** A sparse vector: word indexes with their weights, normalized to length 1. */
interface Vector {
  terms: number[]
  weights: number[]
}

/** TF-IDF vectors omit words that cannot link documents. */
function* vectors(docs: readonly string[][], df: ReadonlyMap<string, number>, maxDocShare: number): Generator<void, Vector[]> {
  const n = docs.length
  const maxDf = Math.max(3, Math.floor(n * maxDocShare))
  const index = new Map<string, number>()
  const idf: number[] = []
  for (const [w, count] of [...df].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (count < 2 || count > maxDf) continue
    index.set(w, index.size)
    idf.push(Math.log((n + 1) / (count + 1)) + 1)
  }
  const result: Vector[] = []
  for (const doc of docs) {
    yield
    const tf = new Map<number, number>()
    for (const w of doc) {
      const t = index.get(w)
      if (t !== undefined) tf.set(t, (tf.get(t) ?? 0) + 1)
    }
    const terms = [...tf.keys()].sort((a, b) => a - b)
    const weights = terms.map((t) => (1 + Math.log(tf.get(t)!)) * idf[t])
    const norm = Math.hypot(...weights)
    result.push({ terms, weights: norm > 0 ? weights.map((w) => w / norm) : weights })
  }
  return result
}

/* Only documents that share a word need a cosine comparison. */
function* similarPairs(docs: readonly string[][], df: ReadonlyMap<string, number>, o: GraphOptions): Generator<void, Map<string, [number, number, number]>> {
  const vecs = yield* vectors(docs, df, o.maxDocShare)
  const postings: { doc: number; weight: number }[][] = []
  vecs.forEach((v, doc) => v.terms.forEach((t, i) => (postings[t] ??= []).push({ doc, weight: v.weights[i] })))
  const scores = new Float64Array(vecs.length)
  const pairs = new Map<string, [number, number, number]>()
  for (const [doc, v] of vecs.entries()) {
    yield
    const touched: number[] = []
    v.terms.forEach((t, i) => {
      for (const p of postings[t]) {
        if (p.doc === doc) continue
        if (scores[p.doc] === 0) touched.push(p.doc)
        scores[p.doc] += v.weights[i] * p.weight
      }
    })
    const best = touched
      .filter((other) => scores[other] >= o.minSimilarity)
      .sort((a, b) => scores[b] - scores[a] || a - b)
      .slice(0, o.neighbours)
    for (const other of best) {
      const [a, b] = doc < other ? [doc, other] : [other, doc]
      // rounding keeps the sums of both directions equal
      pairs.set(`${a}:${b}`, [a, b, Math.min(1, Math.round(scores[other] * 1e6) / 1e6)])
    }
    for (const other of touched) scores[other] = 0
  }
  return pairs
}

function mostCommonLength(vecs: readonly (Float32Array | undefined)[]): number {
  const counts = new Map<number, number>()
  for (const v of vecs) if (v) counts.set(v.length, (counts.get(v.length) ?? 0) + 1)
  let best = 0
  for (const [length, n] of counts) if (n > (counts.get(best) ?? 0)) best = length
  return best
}

/** The cards' embeddings in one flat array, a row per card that has one of the most common length. */
function embeddingRows(vecs: readonly (Float32Array | undefined)[]): { positions: number[]; flat: Float32Array; dims: number } {
  const dims = mostCommonLength(vecs)
  const positions = vecs.flatMap((v, doc) => (v && v.length === dims ? [doc] : []))
  const flat = new Float32Array(positions.length * dims)
  positions.forEach((doc, i) => flat.set(vecs[doc]!, i * dims))
  return { positions, flat, dims }
}

/** Rows compared between two chances to pause (a few milliseconds for thousands of cards). */
const ROWS_PER_STEP = 8

/**
 * The same as `similarPairs`, from embeddings: each card against every other (the vectors are dense, so there is no
 * index to narrow it down; see similarity.ts). Positions without an embedding, or with one of another length, are
 * skipped. With `best` already found (in worker threads), it only turns them into pairs; else it compares here, a
 * few rows per step, so that it can run to the end at once (`buildCardGraph`) or with pauses that let the main
 * process answer the window meanwhile.
 */
function* similarEmbeddingPairs(
  vecs: readonly (Float32Array | undefined)[],
  o: GraphOptions,
  found?: { bestScore: Float64Array; bestOther: Int32Array }
): Generator<void, Map<string, [number, number, number]>> {
  const { positions, flat, dims } = embeddingRows(vecs)
  const n = positions.length
  const k = o.neighbours
  let best = found
  if (!best) {
    best = emptyBest(n, k)
    for (let a = 0; a < n; a += ROWS_PER_STEP) {
      // a chance to pause (see buildCardGraphAsync)
      yield
      compareRows(flat, n, dims, k, o.minSimilarity, a, Math.min(n, a + ROWS_PER_STEP), best.bestScore, best.bestOther)
    }
  }

  const pairs = new Map<string, [number, number, number]>()
  for (let card = 0; card < n; card++) {
    for (let j = 0; j < k; j++) {
      const other = best.bestOther[card * k + j]
      if (other === -1) break
      const [a, b] = card < other ? [positions[card], positions[other]] : [positions[other], positions[card]]
      pairs.set(`${a}:${b}`, [a, b, Math.min(1, Math.round(best.bestScore[card * k + j] * 1e6) / 1e6)])
    }
  }
  return pairs
}

/** The share of a topic's (or group's) cards that must have a word for it to name the topic. */
const SHARED_BY = 0.15

/**
 * The words that set each class of cards (a topic, or a group) apart from the others, by class-based TF-IDF (as
 * BERTopic names its topics): a word weighs by its share of the class's words, times how rare it is among all cards;
 * words in too many cards (`maxDocShare`) are left out.
 * Words count by their stems, once per card, and only when at least two of the class's cards have them; words that
 * a share of them have come first, so that a word of two cards does not name a topic of forty when better ones are
 * there. Each word is named in the form its cards use most.
 */
function classWords(
  docs: readonly string[][],
  written: readonly string[][],
  everywhere: ReadonlyMap<string, number>,
  classes: readonly (readonly number[])[],
  count: number,
  maxDocShare: number
): string[][] {
  // as for the links: a word in more than this many cards says too little (e.g. "java" in a Java deck)
  const common = Math.max(3, Math.floor(docs.length * maxDocShare))
  const inClass = classes.map((cards) => {
    const counts = new Map<string, number>()
    for (const i of cards) for (const w of new Set(docs[i])) counts.set(w, (counts.get(w) ?? 0) + 1)
    return counts
  })
  const totals = inClass.map((counts) => [...counts.values()].reduce((sum, c) => sum + c, 0))
  const average = totals.reduce((sum, t) => sum + t, 0) / Math.max(1, classes.length)
  return inClass.map((counts, c) =>
    [...counts]
      .filter(([w, n]) => n >= Math.min(2, classes[c].length) && everywhere.get(w)! <= common)
      .map(([w, n]) => ({ w, shared: n >= SHARED_BY * classes[c].length, score: (n / totals[c]) * Math.log(1 + average / everywhere.get(w)!) }))
      .sort((a, b) => Number(b.shared) - Number(a.shared) || b.score - a.score || (a.w < b.w ? -1 : 1))
      .slice(0, count)
      .map(({ w }) => form(w, classes[c]))
  )

  /** How a stem is written most often in these cards (fewer letters, then alphabetically, on a tie). */
  function form(stemmed: string, cards: readonly number[]): string {
    const counts = new Map<string, number>()
    for (const i of cards) {
      const forms = new Set(written[i].filter((_, j) => docs[i][j] === stemmed))
      for (const f of forms) counts.set(f, (counts.get(f) ?? 0) + 1)
    }
    return [...counts].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length || (a[0] < b[0] ? -1 : 1))[0][0]
  }
}

/** Topics without links to others stay alone at any resolution, so they count against the groups wanted. */
function findGroups(members: ReadonlyMap<number, readonly number[]>, links: [number, number, number][], sizes: Float64Array, resolution: number): Int32Array {
  const topics = [...members.entries()].filter(([, m]) => m.length >= 2).map(([c]) => c)
  const wanted = Math.max(1, Math.round(GROUPS_PER_ROOT * Math.sqrt(topics.length)))
  const at = (share: number): { groupOf: Int32Array; count: number } => {
    const groupOf = leiden(members.size, links, { kind: 'cpm', resolution: resolution * share }, sizes)
    return { groupOf, count: new Set(topics.map((c) => groupOf[c])).size }
  }
  const finest = at(GROUP_RESOLUTION)
  if (finest.count <= wanted) return finest.groupOf
  // bisection on a log scale
  let [fine, coarse] = [Math.log(GROUP_RESOLUTION), Math.log(COARSEST_GROUPS)]
  let best = at(COARSEST_GROUPS)
  for (let step = 0; step < 7; step++) {
    const middle = (fine + coarse) / 2
    const tried = at(Math.exp(middle))
    if (tried.count > wanted) fine = middle
    else [coarse, best] = [middle, tried]
  }
  return best.groupOf
}

export function buildCardGraph(cards: readonly GraphDocument[], options: Partial<GraphOptions> = {}, embeddings?: Embeddings): CardGraph {
  const steps = graphSteps(cards, options, embeddings)
  for (;;) {
    const step = steps.next()
    if (step.done) return step.value
  }
}

/** Pauses to let other work run, at most this often (ms). */
const PAUSE_EVERY = 25

/**
 * The same graph as `buildCardGraph`, without holding up the main process: many cards' embeddings are compared in
 * worker threads (similarity.ts), and the rest pauses every few milliseconds, so that the main process keeps
 * answering the window. `workers: false` compares in this thread (with pauses), also when the threads fail.
 * `signal` stops it (its threads too), rejecting with the signal's reason.
 */
export async function buildCardGraphAsync(
  cards: readonly GraphDocument[],
  options: Partial<GraphOptions> = {},
  embeddings?: Embeddings,
  pause: () => Promise<void> = () => new Promise((resolve) => setImmediate(resolve)),
  workers = true,
  signal?: AbortSignal
): Promise<CardGraph> {
  signal?.throwIfAborted()
  // many cards with embeddings: compared in worker threads, all cores at once (else here, with pauses)
  let found: { bestScore: Float64Array; bestOther: Int32Array } | undefined
  if (embeddings && workers && cards.length >= WORKERS_FROM) {
    const o = { ...EMBEDDING_DEFAULTS, ...options }
    const { flat, positions, dims } = embeddingRows([...cards].sort(compareDocuments).map((card) => embeddings.get(documentKey(card))))
    found = await compareInWorkers(flat, positions.length, dims, o.neighbours, o.minSimilarity, undefined, signal).catch((e: unknown) => {
      if (signal?.aborted) throw e
      console.error('Card graph: comparing in threads failed, comparing here instead:', e)
      return undefined
    })
  }
  const steps = graphSteps(cards, options, embeddings, found)
  let since = performance.now()
  for (;;) {
    const step = steps.next()
    if (step.done) return step.value
    if (performance.now() - since > PAUSE_EVERY) {
      await pause()
      signal?.throwIfAborted()
      since = performance.now()
    }
  }
}

function* graphSteps(
  cards: readonly GraphDocument[],
  options: Partial<GraphOptions>,
  embeddings?: Embeddings,
  best?: { bestScore: Float64Array; bestOther: Int32Array }
): Generator<void, CardGraph> {
  const o = { ...(embeddings ? EMBEDDING_DEFAULTS : GRAPH_DEFAULTS), ...options }
  const sorted = [...cards].sort(compareDocuments)
  const ignored = new Set(o.ignoredWords.flatMap((w) => words(w)).map(stem))
  const written: string[][] = []
  const docs: string[][] = []
  const df = new Map<string, number>()
  const noteIndex = new Map<string, number>()
  for (const [i, doc] of sorted.entries()) {
    yield
    if ('path' in doc) noteIndex.set(doc.path, i)
    const { forms, stems } = documentWords(doc, ignored)
    written.push(forms)
    docs.push(stems)
    for (const w of new Set(stems)) df.set(w, (df.get(w) ?? 0) + 1)
  }
  const keys = sorted.map(documentKey)
  const found = embeddings
    ? yield* similarEmbeddingPairs(keys.map((key) => embeddings.get(key)), o, best)
    : yield* similarPairs(docs, df, o)
  for (const [i, doc] of sorted.entries()) {
    if (!('path' in doc)) continue
    for (const path of doc.links) {
      const j = noteIndex.get(path)
      if (j === undefined || i === j) continue
      const [a, b] = i < j ? [i, j] : [j, i]
      found.set(`${a}:${b}`, [a, b, 1])
    }
  }
  yield
  const pairs = [...found.values()].sort((x, y) => x[0] - y[0] || x[1] - y[1])

  // Topics are communities of at least two documents. Groups are communities of topics.
  const community = leiden(sorted.length, pairs, { kind: 'cpm', resolution: o.resolution })
  const members = new Map<number, number[]>()
  community.forEach((c, i) => {
    const list = members.get(c) ?? []
    list.push(i)
    members.set(c, list)
  })
  const sizes = Float64Array.from({ length: members.size }, (_, c) => members.get(c)!.length)
  const groupOf = findGroups(members, communityGraph(pairs, community), sizes, o.resolution)
  const big = [...members.entries()].filter(([, m]) => m.length >= 2).sort(([, a], [, b]) => b.length - a.length || a[0] - b[0])
  const topicOf = new Map<number, number>()
  const named = new Map<readonly number[], string[]>()
  const name = (cards: readonly number[]): string[] => named.get(cards)!
  // groups of at least two topics, largest first (a group of one topic would only repeat it)
  const groupMembers = new Map<number, number[]>()
  for (const [c, cards] of big) groupMembers.set(groupOf[c], [...(groupMembers.get(groupOf[c]) ?? []), ...cards])
  const groupTopics = new Map<number, number>()
  for (const [c] of big) groupTopics.set(groupOf[c], (groupTopics.get(groupOf[c]) ?? 0) + 1)
  const bigGroups = [...groupMembers.entries()]
    .filter(([g]) => groupTopics.get(g)! >= 2)
    .sort(([, a], [, b]) => b.length - a.length || Math.min(...a) - Math.min(...b))
  const groupId = new Map(bigGroups.map(([g], id) => [g, id]))
  // each topic named by the words that set it apart from the other topics, each group from the other groups
  for (const classes of [big.map(([, cards]) => cards), bigGroups.map(([, cards]) => cards)]) {
    yield
    classWords(docs, written, df, classes, o.topicWords, o.maxDocShare).forEach((w, i) => named.set(classes[i], w))
  }
  const groups: CardGraphGroup[] = bigGroups.map(([g, cards], id) => ({ id, words: name(cards), size: cards.length, topics: groupTopics.get(g)! }))

  const topics: CardGraphTopic[] = big.map(([c, cards], id) => {
    for (const i of cards) topicOf.set(i, id)
    return { id, words: name(cards), size: cards.length, group: groupId.get(groupOf[c]) ?? null }
  })

  return {
    nodes: sorted.map((doc, i) => {
      const key = keys[i]
      const topic = topicOf.get(i) ?? null
      return 'path' in doc
        ? { kind: 'note', key, path: doc.path, name: doc.name, hash: doc.hash, label: doc.name, topic }
        : { kind: 'card', key, id: doc.id, deckId: doc.deckId, label: label(doc), topic }
    }),
    edges: pairs.map(([a, b, w]) => ({ source: keys[a], target: keys[b], similarity: w })),
    topics,
    groups
  }
}
