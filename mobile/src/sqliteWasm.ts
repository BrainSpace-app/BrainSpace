import type { Database, PreparedStatement, Sqlite3Static, SqlValue } from '@sqlite.org/sqlite-wasm'
import type { OpenCollection } from '../../src/main/apkg'
import type { SqliteDatabase, Statement } from '../../src/main/sqlite'

// The mobile app's SQLite: SQLite compiled to WebAssembly (@sqlite.org/sqlite-wasm), in the mobile app's database
// worker (worker.ts). It is wrapped in the same interface as bun:sqlite and better-sqlite3 on the desktop
// (main/sqlite.ts), so `Store` runs on it unchanged.

/** better-sqlite3 takes the values as arguments and spreads arrays among them; SQLite-WASM takes one array. */
function bindings(params: unknown[]): SqlValue[] {
  return params.flatMap((p): unknown[] => (Array.isArray(p) ? (p as unknown[]) : [p])) as SqlValue[]
}

/** A 64-bit row id as better-sqlite3 gives it without safeIntegers: a number. */
const asNumber = (n: number | bigint): number | bigint =>
  typeof n === 'bigint' && n <= BigInt(Number.MAX_SAFE_INTEGER) && n >= BigInt(Number.MIN_SAFE_INTEGER) ? Number(n) : n

export function wrapWasmDatabase(sqlite3: Sqlite3Static, db: Database): SqliteDatabase {
  /** Runs `sql` with `params`; `each` sees every row as an object. */
  const query = (sql: string, params: unknown[], each?: (row: Record<string, SqlValue>) => void): void => {
    const statement: PreparedStatement = db.prepare(sql)
    try {
      const values = bindings(params)
      if (values.length) statement.bind(values)
      while (statement.step()) each?.(statement.get({}))
    } finally {
      statement.finalize()
    }
  }

  const statement = (sql: string): Statement => ({
    get: (...params) => {
      let first: Record<string, SqlValue> | undefined
      query(sql, params, (row) => (first ??= row))
      return first
    },
    all: (...params) => {
      const rows: Record<string, SqlValue>[] = []
      query(sql, params, (row) => rows.push(row))
      return rows
    },
    run: (...params) => {
      query(sql, params)
      return { changes: Number(db.changes()), lastInsertRowid: asNumber(sqlite3.capi.sqlite3_last_insert_rowid(db)) }
    },
    iterate: (...params) => {
      const rows: unknown[] = []
      query(sql, params, (row) => rows.push(row))
      return rows[Symbol.iterator]()
    }
  })

  // nested transactions become savepoints, as in better-sqlite3
  let depth = 0
  let savepoints = 0

  return {
    prepare: statement,
    exec: (sql) => {
      db.exec(sql)
    },
    pragma: (sql, { simple } = {}) => {
      const rows = statement(`PRAGMA ${sql}`).all() as Record<string, unknown>[]
      return simple ? (rows[0] ? Object.values(rows[0])[0] : undefined) : rows
    },
    transaction:
      <A extends unknown[], R>(fn: (...args: A) => R) =>
      (...args: A): R => {
        const name = `bs_${++savepoints}`
        const outer = depth === 0
        db.exec(outer ? 'BEGIN' : `SAVEPOINT ${name}`)
        depth++
        try {
          const result = fn(...args)
          db.exec(outer ? 'COMMIT' : `RELEASE ${name}`)
          return result
        } catch (e) {
          db.exec(outer ? 'ROLLBACK' : `ROLLBACK TO ${name}; RELEASE ${name}`)
          throw e
        } finally {
          depth--
        }
      },
    backup: () => Promise.reject(new Error('Backups are not available in the mobile app')),
    close: () => {
      db.close()
    }
  }
}

/** Opens an Anki collection (main/apkg.ts) from its bytes in memory, read-only. */
export function wasmCollection(sqlite3: Sqlite3Static): OpenCollection {
  return (bytes) => {
    const copy = new Uint8Array(bytes)
    // a database in WAL mode (header bytes 18 and 19) cannot be opened from memory; as a rollback journal it can
    if (copy.length > 19 && copy[18] === 2) copy[18] = copy[19] = 1
    const db = new sqlite3.oo1.DB(':memory:')
    const { capi, wasm } = sqlite3
    const pointer = wasm.allocFromTypedArray(copy)
    const rc = capi.sqlite3_deserialize(db.pointer!, 'main', pointer, copy.length, copy.length, capi.SQLITE_DESERIALIZE_FREEONCLOSE | capi.SQLITE_DESERIALIZE_READONLY)
    if (rc !== capi.SQLITE_OK) {
      db.close()
      throw new Error('Could not read the Anki collection')
    }
    return { db: wrapWasmDatabase(sqlite3, db), close: () => db.close() }
  }
}
