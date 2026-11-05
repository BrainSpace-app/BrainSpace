import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const script = join(import.meta.dirname, 'check-binaries.mjs')
const ARM64 = 0xaa64

/** A file with the MZ header, and the PE header at `offset` if the file is that long. */
function peFile(offset, machine = ARM64) {
  const file = Buffer.alloc(Math.max(offset + 6, 64))
  file.write('MZ')
  file.writeUInt32LE(offset, 0x3c)
  file.write('PE\0\0', offset, 'latin1')
  file.writeUInt16LE(machine, offset + 4)
  return file
}

describe('check-binaries.mjs on PE files', () => {
  let dir
  const check = (arch) => spawnSync(process.execPath, [script, dir, '--platform', 'win32', '--arch', arch], { encoding: 'utf8' })

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'brainspace-binaries-test-'))
    mkdirSync(join(dir, 'bin'))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it.each([0x80, 0x2000])('reads the PE header at offset 0x%s', (offset) => {
    writeFileSync(join(dir, 'bin', 'bun.exe'), peFile(offset))
    const wrong = check('x64')
    expect(wrong.status).toBe(1)
    expect(wrong.stderr).toContain('is built for win32-arm64, expected win32-x64')
    expect(check('arm64').status).toBe(0)
  })

  it('finds the wrong architecture in a file that is not the Bun binary', () => {
    writeFileSync(join(dir, 'bin', 'bun.exe'), peFile(0x80, 0x8664))
    writeFileSync(join(dir, 'bin', 'launcher.exe'), peFile(0x2000))
    const { status, stderr } = check('x64')
    expect(status).toBe(1)
    expect(stderr).toContain('launcher.exe is built for win32-arm64')
  })

  it('ignores a file that only starts like one', () => {
    writeFileSync(join(dir, 'bin', 'bun.exe'), peFile(0x80, 0x8664))
    const notes = Buffer.alloc(64, 0x20)
    notes.write('MZ are the letters this text happens to start with')
    writeFileSync(join(dir, 'notes.txt'), notes)
    const { status, stdout } = check('x64')
    expect(stdout).toContain('1 native files checked')
    expect(status).toBe(0)
  })
})
