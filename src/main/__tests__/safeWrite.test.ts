import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const failures = vi.hoisted(() => ({ inPlace: false }))

vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>()
  return {
    ...fs,
    writeFileSync: (...args: Parameters<typeof fs.writeFileSync>) => {
      if (failures.inPlace && typeof args[0] === 'string' && !args[0].endsWith('.tmp')) throw Object.assign(new Error('no space left'), { code: 'ENOSPC' })
      fs.writeFileSync(...args)
    }
  }
})

const { writeFileSafely } = await import('../safeWrite')

let dir: string
let file: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'brainspace-safe-write-'))
  file = join(dir, 'Verbs.md')
  writeFileSync(file, 'old text')
  failures.inPlace = false
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('writeFileSafely', () => {
  it('writes the text into the same file and leaves nothing beside it', () => {
    const before = statSync(file).ino
    writeFileSafely(file, 'new text')
    expect(readFileSync(file, 'utf8')).toBe('new text')
    expect(statSync(file).ino).toBe(before)
    expect(readdirSync(dir)).toEqual(['Verbs.md'])
  })

  it('puts the whole new text in place when writing over the file fails', () => {
    failures.inPlace = true
    expect(() => writeFileSafely(file, 'new text')).toThrow('no space left')
    expect(readFileSync(file, 'utf8')).toBe('new text')
    expect(readdirSync(dir)).toEqual(['Verbs.md'])
  })
})
