import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { copyOut } from '../copyOut'
import { Notes } from '../notes'

const shared = [{ doc: 's-0123456789ab', path: 'Uni/Algebra' }]
let dir: string
let notes: Notes

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'brainspace-copy-'))
  notes = new Notes(join(dir, 'notes'))
  for (const folder of ['Uni/Algebra/Private', 'Uni/Physics/Private']) mkdirSync(join(dir, 'notes', folder), { recursive: true })
  writeFileSync(join(dir, 'notes/Uni/Algebra/Week 1.md'), 'shared')
  writeFileSync(join(dir, 'notes/Uni/Algebra/Private/Questions.md'), 'mine')
  writeFileSync(join(dir, 'notes/Uni/Physics/Private/Log.md'), 'no shared space')
})

afterEach(() => rmSync(dir, { recursive: true, force: true }))

it('leaves what is only for me out of the copy of a shared space', () => {
  copyOut(notes, shared, 'Uni/Algebra', join(dir, 'copy'))
  expect(readFileSync(join(dir, 'copy/Week 1.md'), 'utf8')).toBe('shared')
  expect(existsSync(join(dir, 'copy/Private'))).toBe(false)
})

it('leaves it out of a folder around the shared space, and only there', () => {
  copyOut(notes, shared, 'Uni', join(dir, 'copy'))
  expect(existsSync(join(dir, 'copy/Algebra/Week 1.md'))).toBe(true)
  expect(existsSync(join(dir, 'copy/Algebra/Private'))).toBe(false)
  expect(existsSync(join(dir, 'copy/Physics/Private/Log.md'))).toBe(true)
})

it('copies the private folder or a note in it when it is chosen itself', () => {
  copyOut(notes, shared, 'Uni/Algebra/Private', join(dir, 'copy'))
  copyOut(notes, shared, 'Uni/Algebra/Private/Questions.md', join(dir, 'Questions.md'))
  expect(readFileSync(join(dir, 'copy/Questions.md'), 'utf8')).toBe('mine')
  expect(readFileSync(join(dir, 'Questions.md'), 'utf8')).toBe('mine')
})
