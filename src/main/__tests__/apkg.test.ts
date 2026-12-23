import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import Database from 'better-sqlite3'
import { zipSync, strToU8 } from 'fflate'
import { NotAnAnkiPackageError, readApkg, withoutWal } from '../apkg'
import type { Store } from '../db'
import { importApkgFile } from '../importApkg'
import type { MediaStore } from '../media'

/** The parts of an Anki collection the importer reads (a new card unless the columns are set). */
const ANKI_SCHEMA = `
  CREATE TABLE col (crt INTEGER NOT NULL DEFAULT 0, decks TEXT);
  CREATE TABLE notes (id INTEGER, flds TEXT, tags TEXT);
  CREATE TABLE cards (id INTEGER, nid INTEGER, did INTEGER, ord INTEGER NOT NULL DEFAULT 0, type INTEGER NOT NULL DEFAULT 0,
    queue INTEGER NOT NULL DEFAULT 0, due INTEGER NOT NULL DEFAULT 0, ivl INTEGER NOT NULL DEFAULT 0, factor INTEGER NOT NULL DEFAULT 0,
    reps INTEGER NOT NULL DEFAULT 0, lapses INTEGER NOT NULL DEFAULT 0, left INTEGER NOT NULL DEFAULT 0,
    odue INTEGER NOT NULL DEFAULT 0, odid INTEGER NOT NULL DEFAULT 0);
  CREATE TABLE revlog (id INTEGER, cid INTEGER, ease INTEGER, ivl INTEGER, lastIvl INTEGER, time INTEGER, type INTEGER);`

test('imports legacy note fields with deck names and tags', () => {
  const db = new Database(':memory:')
  try {
    db.exec(ANKI_SCHEMA)
    db.prepare('INSERT INTO col (decks) VALUES (?)').run(JSON.stringify({ 42: { name: 'Languages::French' } }))
    db.prepare('INSERT INTO notes VALUES (1, ?, ?)').run('Bonjour\x1fHello', ' french ')
    db.exec('INSERT INTO cards (id, nid, did) VALUES (10, 1, 42)')
    const result = readApkg(zipSync({ 'collection.anki2': db.serialize() }))
    expect(result).toEqual({ rows: [{ front: 'Bonjour', back: 'Hello', tags: 'french', deck: 'Languages::French' }], skipped: 0, media: [] })
  } finally { db.close() }
})

test('rejects packages without a collection', () => {
  expect(() => readApkg(zipSync({ media: strToU8('{}') }))).toThrow('does not contain')
})

test('imports the images that cards refer to', () => {
  const db = new Database(':memory:')
  try {
    db.exec(ANKI_SCHEMA)
    db.prepare('INSERT INTO col (decks) VALUES (?)').run(JSON.stringify({ 1: { name: 'Default' } }))
    db.prepare('INSERT INTO notes VALUES (1, ?, ?)').run('<img src="cat.png">\x1fCat', '')
    db.exec('INSERT INTO cards (id, nid, did) VALUES (10, 1, 1)')
    const result = readApkg(zipSync({
      'collection.anki2': db.serialize(),
      media: strToU8(JSON.stringify({ 0: 'cat.png', 1: 'unused.png' })),
      0: strToU8('PNG'),
      1: strToU8('other')
    }))
    expect(result.media).toEqual([{ name: 'cat.png', data: strToU8('PNG') }])
  } finally { db.close() }
})

test('reads the protobuf media list of newer packages', () => {
  const db = new Database(':memory:')
  try {
    db.exec(ANKI_SCHEMA)
    db.prepare('INSERT INTO col (decks) VALUES (?)').run(JSON.stringify({ 1: { name: 'Default' } }))
    db.prepare('INSERT INTO notes VALUES (1, ?, ?)').run('Dog\x1f<img src="dog.jpg">', '')
    db.exec('INSERT INTO cards (id, nid, did) VALUES (10, 1, 1)')
    // MediaEntries { entries: [{ name: 'skip.png', size: 1 }, { name: 'dog.jpg', size: 3 }] }
    const entry = (name: string, size: number): number[] => {
      const inner = [0x0a, name.length, ...strToU8(name), 0x10, size]
      return [0x0a, inner.length, ...inner]
    }
    const result = readApkg(zipSync({
      'collection.anki2': db.serialize(),
      media: new Uint8Array([...entry('skip.png', 1), ...entry('dog.jpg', 3)]),
      0: strToU8('x'),
      1: strToU8('JPG')
    }))
    expect(result.media).toEqual([{ name: 'dog.jpg', data: strToU8('JPG') }])
  } finally { db.close() }
})

test('takes over each note\'s first card with its schedule and answers', () => {
  const db = new Database(':memory:')
  try {
    db.exec(ANKI_SCHEMA)
    // collection created 2022-08-06 04:00 UTC
    db.prepare('INSERT INTO col (crt, decks) VALUES (?, ?)').run(1659751200, JSON.stringify({ 1: { name: 'Default' } }))
    db.prepare('INSERT INTO notes VALUES (1, ?, ?)').run('Hund\x1fdog', '')
    // a review card due on day 400, interval 30 days, ease 230%, one lapse; plus its reversed card
    db.exec(`INSERT INTO cards (id, nid, did, ord, type, queue, due, ivl, factor, reps, lapses)
             VALUES (10, 1, 1, 0, 2, 2, 400, 30, 2300, 6, 1), (11, 1, 1, 1, 0, 0, 5, 0, 0, 0, 0)`)
    db.exec(`INSERT INTO revlog VALUES (1700000000000, 10, 3, -600, 0, 8000, 0), (1700000600000, 10, 3, 1, -600, 120000, 0),
             (1700100000000, 10, 0, 30, 1, 0, 4), (1700200000000, 11, 3, 1, 0, 1000, 0)`)
    const { rows } = readApkg(zipSync({ 'collection.anki2': db.serialize() }))
    expect(rows).toHaveLength(1)
    expect(rows[0].progress).toEqual({
      state: { kind: 'review', scheduledDays: 30, elapsedDays: 0, easeFactor: 2.3, lapses: 1, leeched: false, memoryState: null },
      due: (1659751200 + 400 * 86400) * 1000,
      reps: 6,
      lastReview: 1700000600000,
      suspended: false,
      // the manual reschedule (ease 0) and the reversed card's answer are left out; time is capped at a minute
      reviews: [
        { reviewedAt: 1700000000000, rating: 3, takenMs: 8000, kindBefore: 'new', due: 1700000600000 },
        { reviewedAt: 1700000600000, rating: 3, takenMs: 60000, kindBefore: 'learning', due: 1700000600000 + 86400000 }
      ]
    })
  } finally { db.close() }
})

test('reads a collection that Anki saved in WAL mode (#74)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'brainspace-wal-'))
  try {
    const file = join(dir, 'collection.anki21')
    const db = new Database(file)
    db.pragma('journal_mode = WAL')
    db.exec(ANKI_SCHEMA)
    db.prepare('INSERT INTO col (decks) VALUES (?)').run(JSON.stringify({ 42: { name: 'Italiano' } }))
    db.prepare('INSERT INTO notes VALUES (1, ?, ?)').run('ciao\x1fhello', '')
    db.exec('INSERT INTO cards (id, nid, did) VALUES (10, 1, 42)')
    db.pragma('wal_checkpoint(TRUNCATE)')
    db.close()
    const bytes = new Uint8Array(readFileSync(file))
    expect([bytes[18], bytes[19]]).toEqual([2, 2])
    // the app's SQLite (Bun's) refuses this read-only; the copy it opens is a rollback-journal database
    const plain = withoutWal(bytes)
    expect([plain[18], plain[19]]).toEqual([1, 1])
    expect(bytes[18]).toBe(2)
    expect(readApkg(zipSync({ 'collection.anki21': bytes })).rows).toEqual([{ front: 'ciao', back: 'hello', tags: '', deck: 'Italiano' }])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a file that is no zip is not an Anki package', () => {
  expect(() => readApkg(strToU8('just some text'))).toThrow(NotAnAnkiPackageError)
})

test('importing a file that is no Anki package names the file and says what to do', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'brainspace-not-apkg-'))
  try {
    const file = join(dir, 'broken.apkg')
    writeFileSync(file, 'just some text')
    await expect(importApkgFile(file, {} as Store, {} as MediaStore, () => {})).rejects.toThrow('“broken.apkg” is not an Anki package, or it is damaged. Export it from Anki again.')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
