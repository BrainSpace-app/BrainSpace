import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Run } from '../runProgram'
import { moveToTrash, putBack } from '../trash'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'brainspace-trash-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('moveToTrash', () => {
  it('says where macOS put it', async () => {
    const runner = vi.fn<Run>(() => Promise.resolve('/Users/me/.Trash/Slides 1.pdf\n'))
    expect(await moveToTrash('/notes/Slides 1.pdf', () => false, 'darwin', runner)).toBe('/Users/me/.Trash/Slides 1.pdf')
    expect(runner.mock.calls[0][1].at(-1)).toBe('/notes/Slides 1.pdf')
  })

  it('fails when macOS could not move it', async () => {
    await expect(moveToTrash('/notes/a.pdf', () => true, 'darwin', () => Promise.resolve('\n'))).rejects.toThrow('Could not move it to the Trash')
  })

  it('uses the system Trash elsewhere, without knowing where it went', async () => {
    const fallback = vi.fn(() => true)
    expect(await moveToTrash('/notes/a.pdf', fallback, 'linux', vi.fn<Run>())).toBeNull()
    expect(fallback).toHaveBeenCalledWith('/notes/a.pdf')
    await expect(moveToTrash('/notes/a.pdf', () => false, 'win32', vi.fn<Run>())).rejects.toThrow('Could not move it to the Trash')
  })
})

describe('putBack', () => {
  it('moves an item back from the Trash, its folder too if that went', () => {
    mkdirSync(join(dir, 'Trash'))
    writeFileSync(join(dir, 'Trash', 'a.pdf'), 'pdf')
    putBack(join(dir, 'Trash', 'a.pdf'), join(dir, 'notes', 'Week 1', 'a.pdf'))
    expect(readFileSync(join(dir, 'notes', 'Week 1', 'a.pdf'), 'utf8')).toBe('pdf')
    expect(existsSync(join(dir, 'Trash', 'a.pdf'))).toBe(false)
  })

  it('refuses when the Trash was emptied or a new one is there', () => {
    expect(() => putBack(join(dir, 'gone.pdf'), join(dir, 'gone.pdf'))).toThrow('“gone.pdf” is not in the Trash any more')
    writeFileSync(join(dir, 'old.pdf'), 'old')
    writeFileSync(join(dir, 'new.pdf'), 'new')
    expect(() => putBack(join(dir, 'old.pdf'), join(dir, 'new.pdf'))).toThrow('There is a “new.pdf” again')
    expect(readFileSync(join(dir, 'new.pdf'), 'utf8')).toBe('new')
  })
})
