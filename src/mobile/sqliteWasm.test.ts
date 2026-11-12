import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sqlite3InitModule, { type Sqlite3Static } from '@sqlite.org/sqlite-wasm'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { Store } from '../main/db'
import { Service } from '../main/service'
import { serviceHandlers, type Handlers } from '../main/serviceHandlers'
import type { SqliteDatabase } from '../main/sqlite'
import { wrapWasmDatabase } from './sqliteWasm'

let sqlite3: Sqlite3Static
const open: SqliteDatabase[] = []
const wasm = (): SqliteDatabase => {
  const db = wrapWasmDatabase(sqlite3, new sqlite3.oo1.DB(':memory:'))
  open.push(db)
  return db
}

beforeAll(async () => {
  sqlite3 = await sqlite3InitModule()
})
afterEach(() => {
  for (const db of open.splice(0)) db.close()
})

describe('the SQLite-WASM adapter', () => {
  it('gets, lists and runs statements as better-sqlite3 does', () => {
    const db = wasm()
    db.exec('CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT, data BLOB)')
    const insert = db.prepare('INSERT INTO t (name, data) VALUES (?, ?)')
    expect(insert.run('a', new Uint8Array([1, 2]))).toEqual({ changes: 1, lastInsertRowid: 1 })
    expect(insert.run('b', null)).toEqual({ changes: 1, lastInsertRowid: 2 })
    // the same statement again, with other values
    expect(db.prepare('SELECT name FROM t WHERE id = ?').get(2)).toEqual({ name: 'b' })
    expect(db.prepare('SELECT name FROM t WHERE id = ?').get(9)).toBeUndefined()
    expect(db.prepare('SELECT id, name FROM t ORDER BY id').all()).toEqual([
      { id: 1, name: 'a' },
      { id: 2, name: 'b' }
    ])
    expect(db.prepare('SELECT data FROM t WHERE id = 1').get()).toEqual({ data: new Uint8Array([1, 2]) })
    // arrays among the arguments are spread
    expect(db.prepare('SELECT COUNT(*) AS n FROM t WHERE id IN (?, ?)').get([1, 2])).toEqual({ n: 2 })
    expect([...db.prepare('SELECT name FROM t ORDER BY id').iterate()]).toEqual([{ name: 'a' }, { name: 'b' }])
    expect(db.prepare('UPDATE t SET name = ?').run('c').changes).toBe(2)
  })

  it('reads and sets pragmas', () => {
    const db = wasm()
    expect(db.pragma('user_version', { simple: true })).toBe(0)
    db.pragma('user_version = 7')
    expect(db.pragma('user_version', { simple: true })).toBe(7)
    expect(db.pragma('user_version')).toEqual([{ user_version: 7 }])
  })

  it('commits transactions and rolls them back on errors, nested ones to their savepoint', () => {
    const db = wasm()
    db.exec('CREATE TABLE t (n INTEGER)')
    const add = db.prepare('INSERT INTO t VALUES (?)')
    const count = (): unknown => db.prepare('SELECT COUNT(*) AS n FROM t').get()
    db.transaction(() => add.run(1))()
    expect(count()).toEqual({ n: 1 })
    expect(() =>
      db.transaction(() => {
        add.run(2)
        throw new Error('no')
      })()
    ).toThrow('no')
    expect(count()).toEqual({ n: 1 })
    db.transaction(() => {
      add.run(3)
      expect(() =>
        db.transaction(() => {
          add.run(4)
          throw new Error('inner')
        })()
      ).toThrow('inner')
    })()
    expect(db.prepare('SELECT n FROM t ORDER BY n').all()).toEqual([{ n: 1 }, { n: 3 }])
  })
})

describe('the shared service handlers', () => {
  let dir: string | null = null
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true })
    dir = null
  })

  /** Decks, cards, studying, statistics and undo, through the channels the window calls. */
  async function session(handlers: Handlers): Promise<unknown[]> {
    const call = (channel: string, ...args: unknown[]): Promise<unknown> =>
      Promise.resolve((handlers[channel] as (...a: unknown[]) => unknown)(...args))
    const seen: unknown[] = []
    const deck = (await call('decks:create', 'Spanish', null)) as { id: number }
    const sub = (await call('decks:create', 'Verbs', deck.id)) as { id: number }
    for (const [front, deckId] of [['hola', deck.id], ['ser', sub.id], ['estar', sub.id]] as const)
      await call('cards:add', { deckId, front, back: `<b>${front}</b>`, tags: 'a b' })
    seen.push(await call('decks:list'))
    const study = (await call('study:session', deck.id)) as { item: { card: { id: number } } | null }
    seen.push(study)
    seen.push(await call('study:answer', study.item!.card.id, 3, 4000))
    seen.push(await call('study:undo'))
    seen.push(await call('study:answer', study.item!.card.id, 1, 2000))
    seen.push(await call('cards:search', 'ser', null))
    seen.push(await call('stats:get', deck.id))
    seen.push(await call('stats:heatmap', null))
    await call('settings:set', 'theme', 'dark')
    seen.push(await call('settings:get'))
    const token = await call('decks:delete', sub.id)
    seen.push(await call('decks:list'))
    await call('undo:change', token)
    seen.push(await call('decks:list'))
    return seen
  }

  it('give the same answers on SQLite-WASM as on the desktop', async () => {
    const now = new Date(2026, 2, 10, 12).getTime()
    dir = mkdtempSync(join(tmpdir(), 'brainspace-'))
    const desktop = new Store(join(dir, 'test.db'))
    const mobile = new Store(wasm())
    try {
      const expected = await session(serviceHandlers(new Service(desktop, () => now)))
      const actual = await session(serviceHandlers(new Service(mobile, () => now)))
      expect(actual).toEqual(expected)
    } finally {
      desktop.close()
    }
  })

  it('leave out private settings', () => {
    const handlers = serviceHandlers(new Service(new Store(wasm())), ['secret'])
    ;(handlers['settings:set'] as (k: string, v: unknown) => void)('secret', 'key')
    ;(handlers['settings:set'] as (k: string, v: unknown) => void)('theme', 'dark')
    expect((handlers['settings:get'] as () => Record<string, unknown>)()).toEqual({ theme: 'dark' })
  })
})
