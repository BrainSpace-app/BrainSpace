import { openDatabase, type SqliteDatabase } from './sqlite'
import { strFromU8, unzipSync } from 'fflate'
import { decompress } from 'fzstd'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fromAnkiCloze } from '../shared/cardTypes'
import type { ImportRow } from '../shared/csv'
import { progressFromAnki, type AnkiCard, type AnkiReview } from './ankiSchedule'
import { mediaRefs, safeMediaName } from './media'

export interface MediaFile {
  name: string
  data: Uint8Array
}

const MAX_MEDIA_FILE = 64 * 1024 * 1024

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

const isZstd = (b: Uint8Array): boolean => b[0] === 0x28 && b[1] === 0xb5 && b[2] === 0x2f && b[3] === 0xfd

/** File names of `MediaEntries` (Anki's protobuf media list), in the order of the numbered zip entries. */
function protobufMediaNames(buf: Uint8Array): string[] {
  let pos = 0
  const varint = (): number => {
    let result = 0
    for (let shift = 0; ; shift += 7) {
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
        onField(key >>> 3, start, pos)
      } else throw new Error('Invalid media list in Anki package.')
    }
  }
  const names: string[] = []
  fields(buf.length, (field, start, end) => {
    if (field !== 1) return
    let name = ''
    const after = pos
    pos = start
    fields(end, (f, s, e) => {
      if (f === 1) name = strFromU8(buf.subarray(s, e))
    })
    pos = after
    names.push(name)
  })
  return names
}

/** Maps file names to the zip entries that hold them. */
function mediaEntries(raw: Uint8Array | undefined): Map<string, string> {
  if (!raw) return new Map()
  const bytes = isZstd(raw) ? decompress(raw) : raw
  if (bytes[0] === 0x7b) {
    const legacy = JSON.parse(strFromU8(bytes)) as Record<string, string>
    return new Map(Object.entries(legacy).map(([entry, name]) => [name, entry]))
  }
  return new Map(protobufMediaNames(bytes).map((name, i) => [name, String(i)]))
}

/** Import text fields as cards with their learning progress and the images they show; Anki templates are not executed. */
export function readApkg(data: Uint8Array, open: OpenCollection = openFromTempFile): { rows: ImportRow[]; skipped: number; media: MediaFile[] } {
  const { rows, skipped, media } = readCollection(data, open)
  return { rows, skipped, media: readMediaFiles(data, media) }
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

export class NotAnAnkiPackageError extends Error {
  constructor(cause: unknown) {
    super('This is not an Anki package, or it is damaged. Export it from Anki again.', { cause })
  }
}

class CollectionTooLargeError extends Error {}

function unzipPackage(data: Uint8Array): Record<string, Uint8Array> {
  try {
    return unzipSync(data, { filter: (entry) => {
      if (entry.name === 'media') return true
      if (!['collection.anki2', 'collection.anki21', 'collection.anki21b'].includes(entry.name)) return false
      if (entry.originalSize > 256 * 1024 * 1024) throw new CollectionTooLargeError('Anki collection is too large (maximum 256 MB).')
      return true
    } })
  } catch (e) {
    if (e instanceof CollectionTooLargeError) throw e
    throw new NotAnAnkiPackageError(e)
  }
}

/**
 * The notes of a package as rows, and the images they show: zip entry -> file name.
 * The images themselves are read with `readMediaFiles`, which can be done in batches.
 */
export function readCollection(data: Uint8Array, open: OpenCollection = openFromTempFile): { rows: ImportRow[]; skipped: number; media: Map<string, string> } {
  const entries = unzipPackage(data)
  const bytes = entries['collection.anki21b']
    ? decompress(entries['collection.anki21b'])
    : entries['collection.anki21'] ?? entries['collection.anki2']
  if (!bytes) throw new Error('This package does not contain an Anki collection.')
  if (bytes.length > 256 * 1024 * 1024) throw new Error('Anki collection is too large.')
  const { db, close } = open(withoutWal(bytes))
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
    return { rows, skipped, media: wantedMedia(entries.media, rows) }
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

/** Reads these image files (zip entry -> file name) from the package. */
export function readMediaFiles(data: Uint8Array, wanted: ReadonlyMap<string, string>): MediaFile[] {
  if (wanted.size === 0) return []
  const files = unzipSync(data, { filter: (e) => wanted.has(e.name) && e.originalSize <= MAX_MEDIA_FILE })
  return Object.entries(files).map(([entry, bytes]) => ({
    name: wanted.get(entry)!,
    // newer packages compress each media file with zstd
    data: isZstd(bytes) ? decompress(bytes) : bytes
  }))
}
