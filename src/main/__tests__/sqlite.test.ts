import { expect, it } from 'vitest'
import { openDatabase } from '../sqlite'

it('prepares a statement once, and again after the tables changed', () => {
  const db = openDatabase(':memory:')
  db.exec('CREATE TABLE t (id INTEGER)')
  const all = db.prepare('SELECT * FROM t')
  db.exec('INSERT INTO t VALUES (1)')
  expect(db.prepare('SELECT * FROM t')).toBe(all)
  db.exec('ALTER TABLE t ADD COLUMN name TEXT')
  expect(db.prepare('SELECT * FROM t')).not.toBe(all)
  expect(db.prepare('SELECT * FROM t').all()).toEqual([{ id: 1, name: null }])
  db.close()
})
