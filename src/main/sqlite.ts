import { existsSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'

// The SQLite connection. The app's main process runs in Bun (Electrobun), which has SQLite built in
// (bun:sqlite); the tests run in Node, where better-sqlite3 provides it. Both are wrapped in the same small
// interface, the part of better-sqlite3's API the app uses.

export interface Statement {
  /** The first row, or undefined when there is none. */
  get(...params: unknown[]): unknown
  all(...params: unknown[]): unknown[]
  run(...params: unknown[]): { changes: number; lastInsertRowid: number | bigint }
  iterate(...params: unknown[]): IterableIterator<unknown>
}

export interface SqliteDatabase {
  prepare(sql: string): Statement
  /** Runs one or more statements. */
  exec(sql: string): void
  /** `PRAGMA <sql>`; with `simple`, the first column of the first row. */
  pragma(sql: string, options?: { simple?: boolean }): unknown
  /** Wraps `fn` so that it runs in one transaction. */
  transaction<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R
  /** Writes a consistent copy of the database to `file`, also while it is in use. */
  backup(file: string): Promise<void>
  close(): void
}

export interface OpenOptions {
  readonly?: boolean
  /** Fail instead of creating a new, empty database. */
  fileMustExist?: boolean
}

const MOST_PREPARED = 500
const CHANGES_TABLES = /\b(create|alter|drop|attach|detach|vacuum)\b/i

function reusing(db: SqliteDatabase): SqliteDatabase {
  const prepared = new Map<string, Statement>()
  return {
    ...db,
    prepare: (sql) => {
      const known = prepared.get(sql)
      if (known) return known
      if (prepared.size >= MOST_PREPARED) prepared.clear()
      const statement = db.prepare(sql)
      prepared.set(sql, statement)
      return statement
    },
    exec: (sql) => {
      if (CHANGES_TABLES.test(sql)) prepared.clear()
      db.exec(sql)
    }
  }
}

const load = createRequire(import.meta.url)
const inBun = typeof (globalThis as { Bun?: unknown }).Bun !== 'undefined'

export function openDatabase(file: string, options: OpenOptions = {}): SqliteDatabase {
  if (options.fileMustExist && !existsSync(file)) throw new Error(`unable to open database file: ${file}`)
  return reusing(inBun ? openBun(file, options) : openNode(file, options))
}

interface BunStatement {
  get(...params: unknown[]): unknown
  all(...params: unknown[]): unknown[]
  run(...params: unknown[]): { changes: number; lastInsertRowid: number | bigint }
  iterate(...params: unknown[]): IterableIterator<unknown>
}

interface BunDatabase {
  prepare(sql: string): BunStatement
  query(sql: string): BunStatement
  exec(sql: string): void
  transaction<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R
  close(): void
}

function openBun(file: string, options: OpenOptions): SqliteDatabase {
  const { Database } = load('bun:sqlite') as { Database: new (file: string, options?: object) => BunDatabase }
  const db = new Database(file, options.readonly ? { readonly: true } : { create: true, readwrite: true })
  // bun:sqlite returns null where better-sqlite3 returns undefined; the app's code expects undefined
  const wrap = (statement: BunStatement): Statement => ({
    get: (...params) => statement.get(...params) ?? undefined,
    all: (...params) => statement.all(...params),
    run: (...params) => statement.run(...params),
    iterate: (...params) => statement.iterate(...params)
  })
  return {
    prepare: (sql) => wrap(db.prepare(sql)),
    exec: (sql) => db.exec(sql),
    pragma: (sql, { simple } = {}) => {
      const statement = db.prepare(`PRAGMA ${sql}`)
      if (!simple) return statement.all()
      const row = statement.get() as Record<string, unknown> | null
      return row ? Object.values(row)[0] : undefined
    },
    transaction: (fn) => db.transaction(fn),
    // a promise that also rejects on errors, as better-sqlite3's backup does; VACUUM INTO finishes right away
    backup: (target) =>
      new Promise((resolve) => {
        rmSync(target, { force: true })
        db.prepare('VACUUM INTO ?').run(target)
        resolve()
      }),
    close: () => db.close()
  }
}

function openNode(file: string, options: OpenOptions): SqliteDatabase {
  type BetterSqlite = {
    prepare(sql: string): Statement
    exec(sql: string): void
    pragma(sql: string, options?: { simple?: boolean }): unknown
    transaction<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R
    backup(file: string): Promise<unknown>
    close(): void
  }
  const Database = load('better-sqlite3') as new (file: string, options?: object) => BetterSqlite
  const db = new Database(file, { readonly: options.readonly ?? false, fileMustExist: options.fileMustExist ?? false })
  return {
    prepare: (sql) => db.prepare(sql),
    exec: (sql) => db.exec(sql),
    pragma: (sql, opts) => db.pragma(sql, opts),
    transaction: (fn) => db.transaction(fn),
    backup: async (target) => {
      await db.backup(target)
    },
    close: () => db.close()
  }
}
