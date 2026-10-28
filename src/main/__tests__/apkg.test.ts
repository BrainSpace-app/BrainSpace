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
    expect(result).toEqual({ rows: [{ front: 'Bonjour', back: 'Hello', tags: 'french', deck: 'Languages::French' }], skipped: 0, media: [] })
  } finally { db.close() }
})

test('rejects packages without a collection', () => {
  expect(() => readApkg(zipSync({ media: strToU8('{}') }))).toThrow('does not contain')
})

test('imports the images that cards refer to', () => {
  const db = new Database(':memory:')
  try {
    db.exec('CREATE TABLE col (decks TEXT); CREATE TABLE notes (id INTEGER, flds TEXT, tags TEXT); CREATE TABLE cards (nid INTEGER, did INTEGER);')
    db.prepare('INSERT INTO col VALUES (?)').run(JSON.stringify({ 1: { name: 'Default' } }))
    db.prepare('INSERT INTO notes VALUES (1, ?, ?)').run('<img src="cat.png">\x1fCat', '')
    db.exec('INSERT INTO cards VALUES (1, 1)')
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
    db.exec('CREATE TABLE col (decks TEXT); CREATE TABLE notes (id INTEGER, flds TEXT, tags TEXT); CREATE TABLE cards (nid INTEGER, did INTEGER);')
    db.prepare('INSERT INTO col VALUES (?)').run(JSON.stringify({ 1: { name: 'Default' } }))
    db.prepare('INSERT INTO notes VALUES (1, ?, ?)').run('Dog\x1f<img src="dog.jpg">', '')
    db.exec('INSERT INTO cards VALUES (1, 1)')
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
