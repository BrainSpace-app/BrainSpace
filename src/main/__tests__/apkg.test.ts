import { expect, test } from 'vitest'
import Database from 'better-sqlite3'
import { zipSync, strToU8 } from 'fflate'
import { readApkg } from '../apkg'

test('imports legacy note fields with deck names and tags', () => {
  const db = new Database(':memory:')
  try {
    db.exec('CREATE TABLE col (decks TEXT); CREATE TABLE notes (id INTEGER, flds TEXT, tags TEXT); CREATE TABLE cards (nid INTEGER, did INTEGER);')
    db.prepare('INSERT INTO col VALUES (?)').run(JSON.stringify({ 42: { name: 'Languages::French' } }))
    db.prepare('INSERT INTO notes VALUES (1, ?, ?)').run('Bonjour\x1fHello', ' french ')
    db.exec('INSERT INTO cards VALUES (1, 42)')
    const result = readApkg(zipSync({ 'collection.anki2': db.serialize() }))
    expect(result).toEqual({ rows: [{ front: 'Bonjour', back: 'Hello', tags: 'french', deck: 'Languages::French' }], skipped: 0 })
  } finally { db.close() }
})

test('rejects packages without a collection', () => {
  expect(() => readApkg(zipSync({ media: strToU8('{}') }))).toThrow('does not contain')
})
