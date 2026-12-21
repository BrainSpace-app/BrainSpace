import { createHash } from 'node:crypto'
import type { Embeddings, GraphCard, GraphDocument } from './cardGraph'
import { documentKey, fieldText } from './cardGraph'
import type { Progress } from './plugins'
import { openDatabase, type SqliteDatabase } from './sqlite'

/** At most this much of a document is embedded: sentence models read only the first few hundred words anyway. */
const MAX_TEXT = 2000
/** Documents per request to the plug-in, so that progress shows and no request runs too long. */
const BATCH = 64
/** Pruning this many embeddings or more compacts the file (about 1.5 KB each). */
const COMPACT_AFTER = 500

/** What is embedded of a card: its front and back as plain text. Empty for a card with nothing to read, e.g. only an image. */
export function embeddingText(card: Pick<GraphCard, 'front' | 'back'>): string {
  return `${fieldText(card.front)}\n${fieldText(card.back)}`.replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim().slice(0, MAX_TEXT)
}

const hashOf = (method: string, text: string): string => createHash('sha256').update(`${method}\n${text}`).digest('base64')

/** A copy with length 1 (or the vector itself if it is 0), whatever the plug-in sent. */
function normalized(v: Float32Array): Float32Array {
  let sum = 0
  for (const x of v) sum += x * x
  const norm = Math.sqrt(sum)
  return norm > 0 && Math.abs(norm - 1) > 1e-6 ? v.map((x) => x / norm) : v
}

interface CacheItem {
  id: number | string
  hash: string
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
      CREATE TABLE IF NOT EXISTS note_embeddings (
        hash TEXT NOT NULL,
        method TEXT NOT NULL,
        vector BLOB NOT NULL,
        PRIMARY KEY (hash, method)
      )`)
  }

  get(method: string, items: readonly CacheItem[]): Map<number | string, Float32Array> {
    const found = new Map<number | string, Float32Array>()
    const select = this.db.prepare('SELECT hash, vector FROM embeddings WHERE card_id = ? AND method = ?')
    const note = this.db.prepare('SELECT hash, vector FROM note_embeddings WHERE hash = ? AND method = ?')
    for (const { id, hash } of items) {
      const row = (typeof id === 'number' ? select : note).get(id, method) as { hash: string; vector: Uint8Array } | undefined
      // a copy: the bytes from the database may not start at a multiple of 4
      if (row?.hash === hash) found.set(id, new Float32Array(new Uint8Array(row.vector).buffer))
    }
    return found
  }

  put(method: string, items: readonly (CacheItem & { vector: Float32Array })[]): void {
    const upsert = this.db.prepare(
      `INSERT INTO embeddings (card_id, method, hash, vector) VALUES (?, ?, ?, ?)
       ON CONFLICT (card_id, method) DO UPDATE SET hash = excluded.hash, vector = excluded.vector`
    )
    const note = this.db.prepare('INSERT OR REPLACE INTO note_embeddings (hash, method, vector) VALUES (?, ?, ?)')
    this.db.transaction(() => {
      for (const { id, hash, vector } of items) {
        const bytes = Buffer.from(vector.buffer, vector.byteOffset, vector.byteLength)
        if (typeof id === 'number') upsert.run(id, method, hash, bytes)
        else note.run(hash, method, bytes)
      }
    })()
  }

  /** Only a graph of all notes can supply the hashes needed to prune deleted notes. */
  prune(cards: Iterable<number>, methods: readonly string[], hashes?: readonly string[]): number {
    const { changes } = this.db
      .prepare(
        `DELETE FROM embeddings WHERE card_id NOT IN (SELECT value FROM json_each(?)) OR method NOT IN (SELECT value FROM json_each(?))`
      )
      .run(JSON.stringify([...cards]), JSON.stringify(methods))
    const notes = this.db.prepare(
      `DELETE FROM note_embeddings WHERE method NOT IN (SELECT value FROM json_each(?))
        OR (? AND hash NOT IN (SELECT value FROM json_each(?)))`
    ).run(JSON.stringify(methods), Number(hashes !== undefined), JSON.stringify(hashes ?? []))
    const total = Number(changes) + Number(notes.changes)
    if (total >= COMPACT_AFTER) this.db.exec('VACUUM')
    return total
  }

  /** How many embeddings it keeps. */
  count(): number {
    return (this.db.prepare('SELECT (SELECT COUNT(*) FROM embeddings) + (SELECT COUNT(*) FROM note_embeddings) AS n').get() as { n: number }).n
  }

  /** The methods it has embeddings of. */
  methods(): string[] {
    return (this.db.prepare('SELECT method FROM embeddings UNION SELECT method FROM note_embeddings ORDER BY method').all() as { method: string }[]).map((r) => r.method)
  }

  /** Forgets the embeddings of a method (all with none), e.g. when its plug-in is removed. */
  forget(method?: string): void {
    for (const table of ['embeddings', 'note_embeddings']) {
      if (method) this.db.prepare(`DELETE FROM ${table} WHERE method = ?`).run(method)
      else this.db.exec(`DELETE FROM ${table}`)
    }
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

export async function embedCards(
  cards: readonly GraphDocument[],
  method: string,
  embedder: Embedder,
  cache: EmbeddingCache,
  onProgress?: (progress: Progress) => void,
  signal?: AbortSignal
): Promise<Embeddings> {
  const documents = cards.map((doc) => {
    const key = documentKey(doc)
    if ('path' in doc) return { key, id: doc.hash, hash: doc.hash, text: doc.text.slice(0, MAX_TEXT) }
    const text = embeddingText(doc)
    return { key, id: doc.id, hash: hashOf(method, text), text }
  }).filter((item) => item.text)
  const items = [...new Map(documents.map((item) => [item.id, item])).values()]
  const result = cache.get(method, items)
  const missing = items.filter((item) => !result.has(item.id))
  onProgress?.({ done: items.length - missing.length, total: items.length })
  for (let i = 0; i < missing.length; i += BATCH) {
    // stopped between batches when a newer request came (what is embedded so far is kept)
    signal?.throwIfAborted()
    const batch = missing.slice(i, i + BATCH)
    const vectors = (await untilAborted(embedder.embed(method, batch.map((item) => item.text)), signal)).map(normalized)
    const made = batch.map((item, k) => ({ id: item.id, hash: item.hash, vector: vectors[k] }))
    cache.put(method, made)
    for (const m of made) result.set(m.id, m.vector)
    onProgress?.({ done: items.length - missing.length + i + batch.length, total: items.length })
  }
  return new Map(documents.map(({ key, id }) => [key, result.get(id)!]))
}
