import Database from 'better-sqlite3'
import { strFromU8, unzipSync } from 'fflate'
import { decompress } from 'fzstd'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ImportRow } from '../shared/csv'
import { mediaRefs, safeMediaName } from './media'

export interface MediaFile {
  name: string
  data: Uint8Array
}

const MAX_MEDIA_FILE = 64 * 1024 * 1024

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

/** Import text fields as new cards, with the images they show; Anki templates and scheduling are not executed. */
export function readApkg(data: Uint8Array): { rows: ImportRow[]; skipped: number; media: MediaFile[] } {
  const entries = unzipSync(data, { filter: (entry) => {
    if (entry.name === 'media') return true
    if (!['collection.anki2', 'collection.anki21', 'collection.anki21b'].includes(entry.name)) return false
    if (entry.originalSize > 256 * 1024 * 1024) throw new Error('Anki collection is too large (maximum 256 MB).')
    return true
  } })
  const bytes = entries['collection.anki21b']
    ? decompress(entries['collection.anki21b'])
    : entries['collection.anki21'] ?? entries['collection.anki2']
  if (!bytes) throw new Error('This package does not contain an Anki collection.')
  if (bytes.length > 256 * 1024 * 1024) throw new Error('Anki collection is too large.')
  const dir = mkdtempSync(join(tmpdir(), 'brainspace-apkg-'))
  let db: Database.Database | undefined
  try {
    const path = join(dir, 'collection.db')
    writeFileSync(path, bytes)
    db = new Database(path, { readonly: true, fileMustExist: true })
    const modern = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='decks'").get()
    const decks: Record<string, { name: string }> = modern
      ? Object.fromEntries((db.prepare('SELECT id, name FROM decks').all() as { id: number; name: string }[]).map(d => [String(d.id), { name: d.name.replaceAll('\x1f', '::') }]))
      : JSON.parse((db.prepare('SELECT decks FROM col').get() as { decks: string }).decks)
    const notes = db.prepare('SELECT DISTINCT n.id, n.flds, n.tags, c.did FROM notes n JOIN cards c ON c.nid = n.id').all() as { flds: string; tags: string; did: number }[]
    const rows: ImportRow[] = []
    let skipped = 0
    for (const note of notes) {
      const [front, ...rest] = note.flds.split('\x1f')
      const back = rest.join('\n\n')
      if (!front?.trim() || !back.trim()) { skipped++; continue }
      rows.push({ front, back, tags: note.tags.trim(), deck: decks[String(note.did)]?.name ?? 'Imported Anki' })
    }
    return { rows, skipped, media: readMedia(data, entries.media, rows) }
  } finally {
    db?.close()
    rmSync(dir, { recursive: true, force: true })
  }
}

/** The package's image files that the imported cards refer to. */
function readMedia(data: Uint8Array, list: Uint8Array | undefined, rows: readonly ImportRow[]): MediaFile[] {
  const byName = mediaEntries(list)
  const wanted = new Map<string, string>()
  for (const row of rows) {
    for (const name of [...mediaRefs(row.front), ...mediaRefs(row.back)]) {
      const entry = byName.get(name)
      if (entry !== undefined && safeMediaName(name)) wanted.set(entry, name)
    }
  }
  if (wanted.size === 0) return []
  const files = unzipSync(data, { filter: (e) => wanted.has(e.name) && e.originalSize <= MAX_MEDIA_FILE })
  return Object.entries(files).map(([entry, bytes]) => ({
    name: wanted.get(entry)!,
    // newer packages compress each media file with zstd
    data: isZstd(bytes) ? decompress(bytes) : bytes
  }))
}
