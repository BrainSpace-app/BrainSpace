import Database from 'better-sqlite3'
import { unzipSync } from 'fflate'
import { decompress } from 'fzstd'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ImportRow } from '../shared/csv'

/** Import text fields as new cards; Anki templates and scheduling are not executed. */
export function readApkg(data: Uint8Array): { rows: ImportRow[]; skipped: number } {
  const entries = unzipSync(data, { filter: (entry) => {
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
    return { rows, skipped }
  } finally {
    db?.close()
    rmSync(dir, { recursive: true, force: true })
  }
}
