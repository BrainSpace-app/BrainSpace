import { chmodSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const spy = vi.hoisted(() => ({
  events: [] as string[],
  opened: [] as string[],
  failCopyWrite: false,
  failRename: false,
  lockedRenames: 0,
  failRemove: false,
  failUtimes: false,
  utimes: [] as { path: string; mtime: number }[]
}))

vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>()
  return {
    ...fs,
    openSync: (...args: Parameters<typeof fs.openSync>) => {
      spy.opened.push(String(args[0]))
      return fs.openSync(...args)
    },
    writeFileSync: (...args: Parameters<typeof fs.writeFileSync>) => {
      if (typeof args[0] === 'string') spy.opened.push(args[0])
      if (spy.failCopyWrite && typeof args[0] === 'number') throw Object.assign(new Error('no space left'), { code: 'ENOSPC' })
      fs.writeFileSync(...args)
    },
    fsyncSync: (...args: Parameters<typeof fs.fsyncSync>) => {
      spy.events.push('fsync')
      fs.fsyncSync(...args)
    },
    renameSync: (...args: Parameters<typeof fs.renameSync>) => {
      spy.events.push('rename')
      if (spy.failRename) throw Object.assign(new Error('volume gone'), { code: 'EIO' })
      if (spy.lockedRenames-- > 0) throw Object.assign(new Error('file in use'), { code: 'EPERM' })
      fs.renameSync(...args)
    },
    rmSync: (...args: Parameters<typeof fs.rmSync>) => {
      if (spy.failRemove) throw Object.assign(new Error('cannot remove'), { code: 'EIO' })
      fs.rmSync(...args)
    },
    utimesSync: (...args: Parameters<typeof fs.utimesSync>) => {
      if (spy.failUtimes) throw Object.assign(new Error('dates not supported'), { code: 'EPERM' })
      spy.utimes.push({ path: String(args[0]), mtime: new Date(args[2]).getTime() })
      fs.utimesSync(...args)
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
  Object.assign(spy, { events: [], opened: [], failCopyWrite: false, failRename: false, lockedRenames: 0, failRemove: false, failUtimes: false, utimes: [] })
})
afterEach(() => {
  vi.restoreAllMocks()
  rmSync(dir, { recursive: true, force: true })
})

describe('writeFileSafely', () => {
  it('replaces the text and leaves nothing beside the note', () => {
    writeFileSafely(file, 'new text')
    expect(readFileSync(file, 'utf8')).toBe('new text')
    expect(readdirSync(dir)).toEqual(['Verbs.md'])
  })

  it('syncs the copy to disk and then renames it, without ever opening the note for writing', () => {
    writeFileSafely(file, 'new text')
    expect(spy.events).toEqual(['fsync', 'rename'])
    expect(spy.opened).not.toContain(file)
  })

  it('saves a note whose name leaves no room for a longer one', () => {
    const long = join(dir, `${'a'.repeat(252)}.md`)
    writeFileSync(long, 'old text')
    writeFileSafely(long, 'new text')
    expect(readFileSync(long, 'utf8')).toBe('new text')
    expect(readdirSync(dir).sort()).toEqual(['Verbs.md', `${'a'.repeat(252)}.md`])
  })

  it('keeps the old text and removes the copy when writing the copy fails', () => {
    spy.failCopyWrite = true
    expect(() => writeFileSafely(file, 'new text')).toThrow('no space left')
    expect(readFileSync(file, 'utf8')).toBe('old text')
    expect(readdirSync(dir)).toEqual(['Verbs.md'])
  })

  it('keeps the old text, removes the copy and rethrows the original error when the rename fails', () => {
    spy.failRename = true
    expect(() => writeFileSafely(file, 'new text')).toThrow('volume gone')
    expect(readFileSync(file, 'utf8')).toBe('old text')
    expect(readdirSync(dir)).toEqual(['Verbs.md'])
  })

  it('rethrows the original error even when the copy cannot be removed', () => {
    spy.failRename = true
    spy.failRemove = true
    expect(() => writeFileSafely(file, 'new text')).toThrow('volume gone')
    spy.failRemove = false
    expect(readFileSync(file, 'utf8')).toBe('old text')
  })

  it.skipIf(process.platform === 'win32')('keeps the permissions of the note', () => {
    chmodSync(file, 0o600)
    writeFileSafely(file, 'new text')
    expect(statSync(file).mode & 0o777).toBe(0o600)
  })

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('does not overwrite a note the user cannot write', () => {
    chmodSync(file, 0o444)
    expect(() => writeFileSafely(file, 'new text')).toThrow(/EACCES/)
    expect(readFileSync(file, 'utf8')).toBe('old text')
    expect(statSync(file).mode & 0o777).toBe(0o444)
    expect(readdirSync(dir)).toEqual(['Verbs.md'])
  })

  it('on macOS sets the copy back to the creation date of the note before the rename', () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin')
    const created = statSync(file).birthtime.getTime()
    writeFileSafely(file, 'new text')
    expect(spy.utimes).toHaveLength(2)
    expect(spy.utimes[0].mtime).toBe(created)
    expect(spy.utimes[1].mtime).toBeGreaterThanOrEqual(created)
    expect(spy.utimes.every((call) => call.path !== file)).toBe(true)
  })

  it.skipIf(process.platform !== 'darwin')('keeps the real creation date of an older note on macOS', () => {
    const created = new Date(2020, 1, 1)
    utimesSync(file, created, created)
    const now = new Date()
    utimesSync(file, now, now)
    expect(statSync(file).birthtime).toEqual(created)
    writeFileSafely(file, 'new text')
    expect(statSync(file).birthtime).toEqual(created)
    expect(statSync(file).mtimeMs).toBeGreaterThan(created.getTime())
  })

  it('saves the note where its dates cannot be set', () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin')
    spy.failUtimes = true
    writeFileSafely(file, 'new text')
    expect(readFileSync(file, 'utf8')).toBe('new text')
    expect(readdirSync(dir)).toEqual(['Verbs.md'])
  })

  it('tries again on Windows while another program holds the note', () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
    spy.lockedRenames = 2
    writeFileSafely(file, 'new text')
    expect(readFileSync(file, 'utf8')).toBe('new text')
    expect(readdirSync(dir)).toEqual(['Verbs.md'])
  })

  it('gives up on Windows when the note stays held, with the old text in place', () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
    spy.lockedRenames = Infinity
    expect(() => writeFileSafely(file, 'new text')).toThrow('file in use')
    expect(readFileSync(file, 'utf8')).toBe('old text')
    expect(readdirSync(dir)).toEqual(['Verbs.md'])
  })

  it.skipIf(process.platform === 'win32')('writes through a link and keeps it a link', () => {
    mkdirSync(join(dir, 'Links'))
    const link = join(dir, 'Links', 'Alias.md')
    symlinkSync(file, link)
    writeFileSafely(link, 'new text')
    expect(lstatSync(link).isSymbolicLink()).toBe(true)
    expect(readFileSync(file, 'utf8')).toBe('new text')
    expect(readdirSync(dir).sort()).toEqual(['Links', 'Verbs.md'])
    expect(readdirSync(join(dir, 'Links'))).toEqual(['Alias.md'])
  })

  it('does not touch the dates elsewhere', () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('linux')
    writeFileSafely(file, 'new text')
    expect(spy.utimes).toEqual([])
  })
})
