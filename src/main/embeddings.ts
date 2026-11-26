import { createHash } from 'node:crypto'
import type { Embeddings, GraphCard } from './cardGraph'
import { fieldText } from './cardGraph'
import type { Progress } from './plugins'
import { openDatabase, type SqliteDatabase } from './sqlite'

// Embeddings of cards from a plug-in, kept in their own database (<data dir>/embeddings.db) beside the cards: they
// are a cache that can be thrown away, and the cards' database stays as it is. A card's embedding is kept with a
// hash of the text it was made from, so an edited card is embedded again. No Electrobun import: the tests use it.

/** At most this much of a card is embedded: sentence models read only the first few hundred words anyway. */
const MAX_TEXT = 2000
/** Cards per request to the plug-in, so that progress shows and no request runs too long. */
const BATCH = 64
/** Pruning this many embeddings or more compacts the file (about 1.5 KB each). */
const COMPACT_AFTER = 500

/** What is embedded of a card: its front and back as plain text. Empty for a card with nothing to read, e.g. only an image. */
export function embeddingText(card: Pick<GraphCard, 'front' | 'back'>): string {
  return `${fieldText(card.front)}\n${fieldText(card.back)}`.replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim().slice(0, MAX_TEXT)
}

/** A card's embedding is kept with this hash of the method and the text it was made from. */
export const hashOf = (method: string, text: string): string => createHash('sha256').update(`${method}\n${text}`).digest('base64')

/** A passage's embedding is kept by this hash of its text alone, so it is found again in whatever note it is. */
export const passageHash = (text: string): string => createHash('sha256').update(text).digest('base64')

const vectorOf = (bytes: Uint8Array): Float32Array => new Float32Array(new Uint8Array(bytes).buffer)
const blobOf = (vector: Float32Array): Buffer => Buffer.from(vector.buffer, vector.byteOffset, vector.byteLength)

/** A copy with length 1 (or the vector itself if it is 0), whatever the plug-in sent. */
export function normalized(v: Float32Array): Float32Array {
  let sum = 0
  for (const x of v) sum += x * x
  const norm = Math.sqrt(sum)
  return norm > 0 && Math.abs(norm - 1) > 1e-6 ? v.map((x) => x / norm) : v
}

export class EmbeddingCache {
  private db: SqliteDatabase

  constructor(file: string) {
    this.db = openDatabase(file)
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS embeddings (
        card_id INTEGER NOT NULL,
        method  TEXT    NOT NULL,
        hash    TEXT    NOT NULL,
        vector  BLOB    NOT NULL,
        PRIMARY KEY (card_id, method)
      );
      CREATE TABLE IF NOT EXISTS passage_embeddings (
        method TEXT NOT NULL,
        hash   TEXT NOT NULL,
        vector BLOB NOT NULL,
        PRIMARY KEY (method, hash)
      )`)
  }

  /** The kept embeddings of these cards that were made from the same text. */
  get(method: string, items: readonly { id: number; hash: string }[]): Map<number, Float32Array> {
    const found = new Map<number, Float32Array>()
    const select = this.db.prepare('SELECT hash, vector FROM embeddings WHERE card_id = ? AND method = ?')
    for (const { id, hash } of items) {
      const row = select.get(id, method) as { hash: string; vector: Uint8Array } | undefined
      // a copy: the bytes from the database may not start at a multiple of 4
      if (row?.hash === hash) found.set(id, vectorOf(row.vector))
    }
    return found
  }

  /** All kept card embeddings of a method in one read, with the hash each was made from, by card id. */
  all(method: string): Map<number, { hash: string; vector: Float32Array }> {
    const rows = this.db.prepare('SELECT card_id AS id, hash, vector FROM embeddings WHERE method = ?').all(method) as { id: number; hash: string; vector: Uint8Array }[]
    return new Map(rows.map((r) => [r.id, { hash: r.hash, vector: vectorOf(r.vector) }]))
  }

  put(method: string, items: readonly { id: number; hash: string; vector: Float32Array }[]): void {
    const upsert = this.db.prepare(
      `INSERT INTO embeddings (card_id, method, hash, vector) VALUES (?, ?, ?, ?)
       ON CONFLICT (card_id, method) DO UPDATE SET hash = excluded.hash, vector = excluded.vector`
    )
    this.db.transaction(() => {
      for (const { id, hash, vector } of items) upsert.run(id, method, hash, blobOf(vector))
    })()
  }

  /** All kept passage embeddings of a method, by the hash of their text (`passageHash`). */
  passages(method: string): Map<string, Float32Array> {
    const rows = this.db.prepare('SELECT hash, vector FROM passage_embeddings WHERE method = ?').all(method) as { hash: string; vector: Uint8Array }[]
    return new Map(rows.map((r) => [r.hash, vectorOf(r.vector)]))
  }

  putPassages(method: string, items: readonly { hash: string; vector: Float32Array }[]): void {
    const upsert = this.db.prepare(
      `INSERT INTO passage_embeddings (method, hash, vector) VALUES (?, ?, ?) ON CONFLICT (method, hash) DO UPDATE SET vector = excluded.vector`
    )
    this.db.transaction(() => {
      for (const { hash, vector } of items) upsert.run(method, hash, blobOf(vector))
    })()
  }

  /**
   * Forgets the passage embeddings of methods no installed plug-in has and, unless `hashes` is null, those no note has
   * any more; how many. Card embeddings stay, as `prune` leaves passages alone.
   */
  prunePassages(hashes: Iterable<string> | null, methods: readonly string[]): number {
    const { changes } = this.db
      .prepare(
        `DELETE FROM passage_embeddings
         WHERE (? IS NOT NULL AND hash NOT IN (SELECT value FROM json_each(?))) OR method NOT IN (SELECT value FROM json_each(?))`
      )
      .run(hashes === null ? null : 1, JSON.stringify(hashes ? [...hashes] : []), JSON.stringify(methods))
    if (changes >= COMPACT_AFTER) this.db.exec('VACUUM')
    return Number(changes)
  }

  /** How many passage embeddings it keeps. */
  passageCount(): number {
    return (this.db.prepare('SELECT COUNT(*) AS n FROM passage_embeddings').get() as { n: number }).n
  }

  /**
   * Forgets the embeddings of cards that are gone and of methods no installed plug-in has; how many. When it frees a
   * lot, the file is compacted too (deleting alone leaves its size).
   */
  prune(cards: Iterable<number>, methods: readonly string[]): number {
    const { changes } = this.db
      .prepare(
        `DELETE FROM embeddings WHERE card_id NOT IN (SELECT value FROM json_each(?)) OR method NOT IN (SELECT value FROM json_each(?))`
      )
      .run(JSON.stringify([...cards]), JSON.stringify(methods))
    if (changes >= COMPACT_AFTER) this.db.exec('VACUUM')
    return Number(changes)
  }

  /** How many embeddings it keeps. */
  count(): number {
    return (this.db.prepare('SELECT COUNT(*) AS n FROM embeddings').get() as { n: number }).n
  }

  /** The methods it has embeddings of. */
  methods(): string[] {
    return (this.db.prepare('SELECT DISTINCT method FROM embeddings ORDER BY method').all() as { method: string }[]).map((r) => r.method)
  }

  /** Forgets the embeddings of a method (all with none), e.g. when its plug-in is removed. */
  forget(method?: string): void {
    if (method) this.db.prepare('DELETE FROM embeddings WHERE method = ?').run(method)
    else this.db.exec('DELETE FROM embeddings')
  }

  close(): void {
    this.db.close()
  }
}

/** What embeds texts: a plug-in process (src/main/plugins.ts), or a fake in tests. */
export interface Embedder {
  embed(method: string, texts: readonly string[]): Promise<Float32Array[]>
}

/** The promise's result, or the signal's reason as soon as it is aborted (the work itself goes on, unheard). */
function untilAborted<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise
  return new Promise<T>((resolve, reject) => {
    const abort = (): void => reject(signal.reason instanceof Error ? signal.reason : new Error('stopped'))
    if (signal.aborted) return abort()
    signal.addEventListener('abort', abort, { once: true })
    promise.then(
      (value) => {
        signal.removeEventListener('abort', abort)
        resolve(value)
      },
      (e: unknown) => {
        signal.removeEventListener('abort', abort)
        reject(e instanceof Error ? e : new Error(String(e)))
      }
    )
  })
}

/**
 * The embeddings of these cards with a plug-in's method: kept ones from the cache, the others from the plug-in in
 * batches, reporting how many cards are done. Cards with no text get none (and so no links in the graph). `signal`
 * stops it between batches.
 */
export async function embedCards(
  cards: readonly GraphCard[],
  method: string,
  embedder: Embedder,
  cache: EmbeddingCache,
  onProgress?: (progress: Progress) => void,
  signal?: AbortSignal
): Promise<Embeddings> {
  const items = cards
    .map((card) => ({ id: card.id, text: embeddingText(card) }))
    .filter((item) => item.text)
    .map((item) => ({ ...item, hash: hashOf(method, item.text) }))
  const result = new Map(cache.get(method, items))
  const missing = items.filter((item) => !result.has(item.id))
  onProgress?.({ done: items.length - missing.length, total: items.length })
  for (let i = 0; i < missing.length; i += BATCH) {
    // stopped between batches when a newer request came (what is embedded so far is kept)
    signal?.throwIfAborted()
    // search embeds cards with the same plug-in in the background: those it made meanwhile are not made again
    const madeMeanwhile = cache.get(method, missing.slice(i, i + BATCH))
    for (const [id, vector] of madeMeanwhile) result.set(id, vector)
    const batch = missing.slice(i, i + BATCH).filter((item) => !madeMeanwhile.has(item.id))
    if (batch.length) {
      const vectors = (await untilAborted(embedder.embed(method, batch.map((item) => item.text)), signal)).map(normalized)
      const made = batch.map((item, k) => ({ id: item.id, hash: item.hash, vector: vectors[k] }))
      cache.put(method, made)
      for (const m of made) result.set(m.id, m.vector)
    }
    onProgress?.({ done: items.length - missing.length + Math.min(i + BATCH, missing.length), total: items.length })
  }
  return result
}
