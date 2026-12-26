import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zstdCompressSync } from 'node:zlib'
import { describe, expect, test } from 'vitest'
import Database from 'better-sqlite3'
import { strFromU8, zipSync, strToU8 } from 'fflate'
import { AnkiPackageTooLargeError, NotAnAnkiPackageError, readCollection, readMediaFiles, withoutWal } from '../apkg'
import type { Store } from '../db'
import { importApkgFile } from '../importApkg'
import type { MediaFiles } from '../media'

const readApkg = (data: Uint8Array) => {
  const { rows, skipped, media } = readCollection(data)
  return { rows, skipped, media: [...readMediaFiles(data, media)] }
}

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
  const importing = importApkgFile(strToU8('just some text'), {} as Store, {} as MediaFiles, () => {}, { name: 'broken.apkg' })
  await expect(importing).rejects.toThrow('“broken.apkg” is not an Anki package, or it is damaged. Export it from Anki again.')
})

describe('broken and crafted packages (#193)', () => {
  const MB = 1024 * 1024
  const ZSTD_MAGIC = [0x28, 0xb5, 0x2f, 0xfd]

  const collection = (front = '<img src="cat.png">'): Uint8Array => {
    const db = new Database(':memory:')
    try {
      db.exec(ANKI_SCHEMA)
      db.prepare('INSERT INTO col (decks) VALUES (?)').run(JSON.stringify({ 1: { name: 'Default' } }))
      db.prepare('INSERT INTO notes VALUES (1, ?, ?)').run(`${front}\x1fCat`, '')
      db.exec('INSERT INTO cards (id, nid, did) VALUES (10, 1, 1)')
      return new Uint8Array(db.serialize())
    } finally { db.close() }
  }
  const zstd = (bytes: Uint8Array): Uint8Array => new Uint8Array(zstdCompressSync(bytes))
  const zstdBomb = (megabytes: number): Uint8Array => {
    const repeated128Kb = [0x02, 0x00, 0x10, 0x41]
    const blocks = Array.from({ length: megabytes * 8 }, () => repeated128Kb).flat()
    return new Uint8Array([...ZSTD_MAGIC, 0x00, 0x58, ...blocks, 0x01, 0x00, 0x00])
  }
  const zipDeclaring = (entries: Record<string, Uint8Array>, name: string, size: number): Uint8Array => {
    const zip = zipSync(entries)
    const view = new DataView(zip.buffer, zip.byteOffset, zip.length)
    for (let at = 0; at + 46 <= zip.length; at++) {
      if (view.getUint32(at, true) !== 0x02014b50) continue
      if (strFromU8(zip.subarray(at + 46, at + 46 + view.getUint16(at + 28, true))) === name) view.setUint32(at + 24, size, true)
    }
    return zip
  }
  const withMediaList = (media: Uint8Array): Uint8Array => zipSync({ 'collection.anki2': collection(), media, 0: strToU8('PNG') })
  const catPicture = [{ name: 'cat.png', data: strToU8('PNG') }]
  const mediaEntry = (name: string, checksum: number[] = []): Uint8Array => {
    const inner = [0x0a, name.length, ...strToU8(name), ...(checksum.length ? [0x1a, checksum.length, ...checksum] : [])]
    return new Uint8Array([0x0a, inner.length, ...inner])
  }

  test.each([
    ['ends inside a number', [0x0a, 0x80]],
    ['has a number that never ends', [0x08, ...Array<number>(20).fill(0xff), 0x01]],
    ['has an entry longer than the list', [0x0a, 0x7f, 0x0a, 0x01, 0x61]],
    ['has a name longer than its entry', [0x0a, 0x03, 0x0a, 0x05, 0x61, 0x62, 0x63, 0x64, 0x65]],
    ['ends inside a fixed-size field', [0x09, 0x01]],
    ['is JSON that was cut off', [...strToU8('{"0": "cat.p')]]
  ])('refuses a media list that %s', (_, bytes) => {
    expect(() => readApkg(withMediaList(new Uint8Array(bytes)))).toThrow(NotAnAnkiPackageError)
  })

  test.each(['\uFEFF', ' \r\n\t', '\n', '\uFEFF\n'])('reads a JSON media list that starts with %j', (start) => {
    expect(readApkg(withMediaList(strToU8(`${start}{"0":"cat.png"}`))).media).toEqual(catPicture)
  })

  test('does not take a protobuf media list for JSON when its first entry is 123 bytes long', () => {
    const list = new Uint8Array([...mediaEntry('a'.repeat(99), Array<number>(20).fill(7)), ...mediaEntry('cat.png')])
    expect([...list.subarray(0, 2)]).toEqual([0x0a, 0x7b])
    const zip = zipSync({ 'collection.anki2': collection(), media: list, 0: strToU8('other'), 1: strToU8('PNG') })
    expect(readApkg(zip).media).toEqual(catPicture)
  })

  test('imports a package whose parts are compressed with zstd', () => {
    const zip = zipSync({
      'collection.anki2': strToU8('a stub that asks for a newer Anki'),
      'collection.anki21b': zstd(collection()),
      media: zstd(mediaEntry('cat.png')),
      0: zstd(strToU8('PNG'))
    }, { level: 0 })
    const result = readApkg(zip)
    expect(result.rows).toHaveLength(1)
    expect(result.media).toEqual(catPicture)
  })

  test('refuses zstd data that was cut off', () => {
    const cut = (bytes: Uint8Array): Uint8Array => zstd(bytes).slice(0, -3)
    expect(() => readApkg(zipSync({ 'collection.anki21b': cut(collection()) }))).toThrow(NotAnAnkiPackageError)
    expect(() => readApkg(withMediaList(cut(mediaEntry('cat.png'))))).toThrow(NotAnAnkiPackageError)
    expect(() => readApkg(zipSync({ 'collection.anki2': collection(), media: mediaEntry('cat.png'), 0: cut(strToU8('PNG')) }))).toThrow(NotAnAnkiPackageError)
  })

  test('refuses a zstd window that would need gigabytes of memory', () => {
    const window2Gb = 21 << 3
    const frame = new Uint8Array([...ZSTD_MAGIC, 0x00, window2Gb, 0x01, 0x00, 0x00])
    expect(() => readApkg(zipSync({ 'collection.anki21b': frame }))).toThrow(NotAnAnkiPackageError)
  })

  test('stops unpacking a collection that expands to too much', () => {
    const zip = zipSync({ 'collection.anki21b': zstdBomb(2) })
    expect(() => readCollection(zip, undefined, MB)).toThrow(new AnkiPackageTooLargeError('collection', MB))
  })

  test('stops unpacking a media list that expands to too much', () => {
    const list = zstdBomb(33)
    expect(list.length).toBeLessThan(2000)
    expect(() => readApkg(withMediaList(list))).toThrow(new AnkiPackageTooLargeError('media list', 32 * MB))
  })

  test('leaves out an image that expands to too much and keeps the others', () => {
    const zip = zipSync({
      'collection.anki2': collection('<img src="bomb.png"><img src="cat.png">'),
      media: strToU8('{"0":"bomb.png","1":"cat.png"}'),
      0: zstdBomb(65),
      1: strToU8('PNG')
    })
    expect(readApkg(zip).media).toEqual(catPicture)
  })

  test('hands over images for writing before many large ones pile up in memory', async () => {
    const names = ['a.png', 'b.png', 'c.png', 'd.png']
    const zip = zipSync({
      'collection.anki2': collection(names.map((name) => `<img src="${name}">`).join('')),
      media: strToU8(JSON.stringify(Object.fromEntries(names.map((name, i) => [i, name])))),
      ...Object.fromEntries(names.map((_, i) => [i, zstdBomb(40)]))
    })
    let held = 0
    let mostHeld = 0
    const media = {
      save: (name: string, data: Uint8Array) => {
        held += data.length
        mostHeld = Math.max(mostHeld, held)
        return name
      }
    } as MediaFiles
    const store = { importCards: () => ({ added: 1, updated: 0, duplicates: 0, decksCreated: 0 }) } as unknown as Store
    await importApkgFile(zip, store, media, () => {}, { afterImages: () => Promise.resolve(void (held = 0)) })
    expect(mostHeld).toBe(80 * MB)
    expect(held).toBe(0)
  })

  test('refuses a collection or media list by its declared size, before unpacking it', () => {
    const entries = { 'collection.anki2': collection(), media: strToU8('{"0":"cat.png"}') }
    expect(() => readApkg(zipDeclaring(entries, 'collection.anki2', 257 * MB))).toThrow(new AnkiPackageTooLargeError('collection', 256 * MB))
    expect(() => readApkg(zipDeclaring(entries, 'media', 33 * MB))).toThrow(new AnkiPackageTooLargeError('media list', 32 * MB))
  })

  test('unpacks no more than the declared size when a zip declares too little', () => {
    const zip = zipDeclaring({ 'collection.anki2': collection(), media: strToU8('{"0":"cat.png"}'), 0: new Uint8Array(MB) }, '0', 3)
    expect(readApkg(zip).media).toEqual([{ name: 'cat.png', data: new Uint8Array(3) }])
  })

  test('refuses a zip that claims more entries than it can hold', () => {
    const zip = zipSync({ 'collection.anki2': collection() })
    new DataView(zip.buffer, zip.byteOffset, zip.length).setUint16(zip.length - 14, 0xffff, true)
    expect(() => readApkg(zip)).toThrow(NotAnAnkiPackageError)
  })

  test('names the file when it is too large or an image in it is damaged', async () => {
    const importIt = (data: Uint8Array): Promise<unknown> => importApkgFile(data, {} as Store, {} as MediaFiles, () => {}, { name: 'crafted.apkg' })
    await expect(importIt(withMediaList(zstdBomb(33)))).rejects.toThrow('“crafted.apkg” is too large to import: its media list may take at most 32 MB.')
    const damaged = zipSync({ 'collection.anki2': collection(), media: strToU8('{"0":"cat.png"}'), 0: zstd(strToU8('PNG')).slice(0, -3) })
    await expect(importIt(damaged)).rejects.toThrow('“crafted.apkg” is not an Anki package, or it is damaged.')
  })
})
