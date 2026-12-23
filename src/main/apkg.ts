import { openDatabase, type SqliteDatabase } from './sqlite'
import { strFromU8, unzipSync } from 'fflate'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fromAnkiCloze } from '../shared/cardTypes'
import type { ImportRow } from '../shared/csv'
import { progressFromAnki, type AnkiCard, type AnkiReview } from './ankiSchedule'
import { mediaRefs, safeMediaName } from './media'
import { isZstd, unzstd, ZstdOutputTooLargeError } from './zstd'

export interface MediaFile {
  name: string
  data: Uint8Array
}

const MB = 1024 * 1024
const MAX_COLLECTION = 256 * MB
const MAX_MEDIA_LIST = 32 * MB
const MAX_MEDIA_FILE = 64 * MB
const MAX_MEDIA_AT_ONCE = 64 * MB
const COLLECTION_NAMES = ['collection.anki21b', 'collection.anki21', 'collection.anki2']
const MIN_ZIP_DIRECTORY_ENTRY = 46

/** Anki's collection, a SQLite database, opened from its bytes; `close` frees what opening it took. */
export type OpenCollection = (bytes: Uint8Array) => { db: SqliteDatabase; close: () => void }

/** On the desktop: from a temporary file, as bun:sqlite and better-sqlite3 open files. */
const openFromTempFile: OpenCollection = (bytes) => {
  const dir = mkdtempSync(join(tmpdir(), 'brainspace-apkg-'))
  try {
    const path = join(dir, 'collection.db')
    writeFileSync(path, bytes)
    const db = openDatabase(path, { readonly: true, fileMustExist: true })
    return {
      db,
      close: () => {
        db.close()
        rmSync(dir, { recursive: true, force: true })
      }
    }
  } catch (e) {
    rmSync(dir, { recursive: true, force: true })
    throw e
  }
}

export class AnkiPackageError extends Error {
  constructor(private readonly problem: string, cause?: unknown) {
    super(`This ${problem}`, { cause })
  }

  messageFor(fileName: string): string {
    return `“${fileName}” ${this.problem}`
  }
}

export class NotAnAnkiPackageError extends AnkiPackageError {
  constructor(cause: unknown) {
    super('is not an Anki package, or it is damaged. Export it from Anki again.', cause)
  }
}

export class AnkiPackageTooLargeError extends AnkiPackageError {
  constructor(part: string, maxBytes: number, cause?: unknown) {
    super(`is too large to import: its ${part} may take at most ${maxBytes / MB} MB.`, cause)
  }
}

function orNotAnAnkiPackage<T>(read: () => T): T {
  try {
    return read()
  } catch (e) {
    if (e instanceof AnkiPackageError) throw e
    throw new NotAnAnkiPackageError(e)
  }
}

/** File names of `MediaEntries` (Anki's protobuf media list) -> the numbered zip entries, which are in the same order. */
function protobufMediaEntries(buf: Uint8Array): Map<string, string> {
  const invalid = (): Error => new Error('Invalid media list in Anki package.')
  let pos = 0
  const varint = (): number => {
    let result = 0
    for (let shift = 0; ; shift += 7) {
      if (pos >= buf.length || shift > 53) throw invalid()
      const b = buf[pos++]
      result += (b & 0x7f) * 2 ** shift
      if (b < 0x80) return result
    }
  }
  // Calls `onField` for length-delimited fields and skips the others.
  const fields = (end: number, onField: (field: number, start: number, end: number) => void): void => {
    while (pos < end) {
      const key = varint()
      const wire = key & 7
      if (wire === 0) varint()
      else if (wire === 1) pos += 8
      else if (wire === 5) pos += 4
      else if (wire === 2) {
        const len = varint()
        const start = pos
        pos += len
        if (pos > end) throw invalid()
        onField(key >>> 3, start, pos)
      } else throw invalid()
      if (pos > end) throw invalid()
    }
  }
  const entries = new Map<string, string>()
  let index = 0
  fields(buf.length, (field, start, end) => {
    if (field !== 1) return
    let name = ''
    const after = pos
    pos = start
    fields(end, (f, s, e) => {
      if (f === 1) name = strFromU8(buf.subarray(s, e))
    })
    pos = after
    entries.set(name, String(index++))
  })
  return entries
}

function jsonStart(bytes: Uint8Array): number {
  const hasBom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf
  let start = hasBom ? 3 : 0
  while ([0x20, 0x09, 0x0a, 0x0d].includes(bytes[start])) start++
  return start
}

function jsonMediaEntries(bytes: Uint8Array): Map<string, string> | undefined {
  const start = jsonStart(bytes)
  if (bytes[start] !== 0x7b) return undefined
  try {
    const legacy = JSON.parse(strFromU8(bytes.subarray(start))) as Record<string, string>
    return new Map(Object.entries(legacy).map(([entry, name]) => [name, entry]))
  } catch {
    return undefined
  }
}

/** Maps file names to the zip entries that hold them. */
function mediaEntries(raw: Uint8Array | undefined): Map<string, string> {
  if (!raw) return new Map()
  const bytes = decoded(raw, 'media list', MAX_MEDIA_LIST)
  return jsonMediaEntries(bytes) ?? orNotAnAnkiPackage(() => protobufMediaEntries(bytes))
}

/** Import text fields as cards with their learning progress and the images they show; Anki templates are not executed. */
export function readApkg(data: Uint8Array, open: OpenCollection = openFromTempFile): { rows: ImportRow[]; skipped: number; media: MediaFile[] } {
  const { rows, skipped, media } = readCollection(data, open)
  return { rows, skipped, media: [...readMediaFiles(data, media)] }
}

/**
 * The collection with its header set to the rollback journal. Anki saves collections in WAL mode, and SQLite cannot
 * open a WAL database read-only without its -shm file ("unable to open database file", #74); this copy is only read.
 */
export function withoutWal(bytes: Uint8Array): Uint8Array {
  // bytes 18 and 19 of the header: the file format's write and read version, 2 for WAL, 1 for the rollback journal
  if (bytes.length < 100 || (bytes[18] !== 2 && bytes[19] !== 2)) return bytes
  const copy = new Uint8Array(bytes)
  copy[18] = 1
  copy[19] = 1
  return copy
}

function decoded(bytes: Uint8Array, part: string, maxBytes: number): Uint8Array {
  if (!isZstd(bytes)) return bytes
  return orNotAnAnkiPackage(() => {
    try {
      return unzstd(bytes, maxBytes)
    } catch (e) {
      if (e instanceof ZstdOutputTooLargeError) throw new AnkiPackageTooLargeError(part, maxBytes, e)
      throw e
    }
  })
}

function entrySizes(data: Uint8Array): Map<string, number> {
  const sizes = new Map<string, number>()
  let count = 0
  orNotAnAnkiPackage(() => unzipSync(data, { filter: (entry) => {
    if (++count * MIN_ZIP_DIRECTORY_ENTRY > data.length) throw new Error('The zip file claims more entries than it can hold.')
    if (!sizes.has(entry.name)) sizes.set(entry.name, entry.compression === 0 ? entry.size : entry.originalSize)
    return false
  } }))
  return sizes
}

function unzipEntries(data: Uint8Array, names: Iterable<string>): Record<string, Uint8Array> {
  const missing = new Set(names)
  return orNotAnAnkiPackage(() => unzipSync(data, { filter: (entry) => missing.delete(entry.name) }))
}

function unzipPackage(data: Uint8Array, maxCollection: number): { collection: Uint8Array; mediaList: Uint8Array | undefined } {
  const sizes = entrySizes(data)
  const name = COLLECTION_NAMES.find((candidate) => sizes.has(candidate))
  if (!name) throw new Error('This package does not contain an Anki collection.')
  if (sizes.get(name)! > maxCollection) throw new AnkiPackageTooLargeError('collection', maxCollection)
  if ((sizes.get('media') ?? 0) > MAX_MEDIA_LIST) throw new AnkiPackageTooLargeError('media list', MAX_MEDIA_LIST)
  const entries = unzipEntries(data, [name, 'media'])
  return { collection: decoded(entries[name], 'collection', maxCollection), mediaList: entries.media }
}

/**
 * The notes of a package as rows, and the images they show: zip entry -> file name.
 * The images themselves are read with `readMediaFiles`, which can be done in batches.
 */
export function readCollection(
  data: Uint8Array,
  open: OpenCollection = openFromTempFile,
  maxCollection = MAX_COLLECTION
): { rows: ImportRow[]; skipped: number; media: Map<string, string> } {
  const { collection, mediaList } = unzipPackage(data, maxCollection)
  const { db, close } = open(withoutWal(collection))
  try {
    const modern = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='decks'").get()
    const decks: Record<string, { name: string }> = modern
      ? Object.fromEntries((db.prepare('SELECT id, name FROM decks').all() as { id: number; name: string }[]).map(d => [String(d.id), { name: d.name.replaceAll('\x1f', '::') }]))
      : (JSON.parse((db.prepare('SELECT decks FROM col').get() as { decks: string }).decks) as Record<string, { name: string }>)
    // one card per note: the first one (a note can have more, e.g. a reversed card)
    const notes = db
      .prepare(
        `SELECT n.flds, n.tags, c.id AS cid, c.did, c.type, c.queue, c.due, c.ivl, c.factor, c.reps, c.lapses, c.left, c.odue, c.odid
         FROM notes n JOIN cards c ON c.nid = n.id
         WHERE c.ord = (SELECT MIN(ord) FROM cards WHERE nid = n.id)
         GROUP BY n.id`
      )
      .all() as ({ flds: string; tags: string; cid: number; did: number } & AnkiCard)[]
    const reviews = new Map<number, AnkiReview[]>()
    for (const r of db.prepare('SELECT id, cid, ease, ivl, lastIvl, time, type FROM revlog ORDER BY id').all() as (AnkiReview & { cid: number })[]) {
      const list = reviews.get(r.cid)
      if (list) list.push(r)
      else reviews.set(r.cid, [r])
    }
    const crt = (db.prepare('SELECT crt FROM col').get() as { crt: number } | undefined)?.crt ?? 0
    const rows: ImportRow[] = []
    let skipped = 0
    for (const note of notes) {
      const [text, ...rest] = note.flds.split('\x1f')
      // a cloze note becomes a card with a cloze type (shared/cardTypes.ts); its Back Extra field is often empty
      const cloze = fromAnkiCloze(text ?? '', rest.join('\n\n'))
      const front = cloze?.front ?? text
      const back = cloze?.back ?? rest.join('\n\n')
      if (!front?.trim() || !back.trim()) { skipped++; continue }
      // a card in a filtered deck belongs to its original deck
      const deckId = note.odid || note.did
      const progress = progressFromAnki(note, reviews.get(note.cid) ?? [], crt) ?? undefined
      rows.push({
        front,
        back,
        tags: note.tags.trim(),
        deck: decks[String(deckId)]?.name ?? 'Imported Anki',
        progress,
        ...(cloze?.variants.length && { variants: cloze.variants })
      })
    }
    return { rows, skipped, media: wantedMedia(mediaList, rows) }
  } finally {
    close()
  }
}

/** The package's image files that the imported cards refer to, as zip entry -> file name. */
function wantedMedia(list: Uint8Array | undefined, rows: readonly ImportRow[]): Map<string, string> {
  const byName = mediaEntries(list)
  const wanted = new Map<string, string>()
  for (const row of rows) {
    for (const name of [...mediaRefs(row.front), ...mediaRefs(row.back)]) {
      const entry = byName.get(name)
      if (entry !== undefined && safeMediaName(name)) wanted.set(entry, name)
    }
  }
  return wanted
}

function batchesBySize(data: Uint8Array, wanted: ReadonlyMap<string, string>): string[][] {
  const batches: string[][] = []
  let batchBytes = Infinity
  for (const [name, size] of entrySizes(data)) {
    if (!wanted.has(name) || size > MAX_MEDIA_FILE) continue
    if (batchBytes + size > MAX_MEDIA_AT_ONCE) {
      batches.push([])
      batchBytes = 0
    }
    batches[batches.length - 1].push(name)
    batchBytes += size
  }
  return batches
}

/** Reads these image files (zip entry -> file name) from the package, leaving out those that are too large. */
export function* readMediaFiles(data: Uint8Array, wanted: ReadonlyMap<string, string>): Generator<MediaFile> {
  if (wanted.size === 0) return
  for (const batch of batchesBySize(data, wanted)) {
    for (const [entry, bytes] of Object.entries(unzipEntries(data, batch))) {
      try {
        // newer packages compress each media file with zstd
        yield { name: wanted.get(entry)!, data: decoded(bytes, 'media file', MAX_MEDIA_FILE) }
      } catch (e) {
        if (!(e instanceof AnkiPackageTooLargeError)) throw e
      }
    }
  }
}
