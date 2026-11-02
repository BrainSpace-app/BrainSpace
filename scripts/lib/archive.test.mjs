import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zstdCompressSync } from 'node:zlib'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { extractTarZst } from './archive.mjs'

const file = (path, text) => ({ path, type: '0', data: Buffer.from(text) })
const folder = (path) => ({ path, type: '5', data: Buffer.alloc(0) })
const link = (path, target) => ({ path, type: '2', link: target, data: Buffer.alloc(0) })

/** The entries as a .tar.zst file: the fields of a ustar header that readTarZst reads. */
function tarZst(path, entries) {
  const blocks = entries.flatMap((entry) => {
    const header = Buffer.alloc(512)
    header.write(entry.path, 0)
    header.write('0000755\0', 100)
    header.write(`${entry.data.length.toString(8).padStart(11, '0')}\0`, 124)
    header.write(entry.type, 156)
    if (entry.link) header.write(entry.link, 157)
    return [header, entry.data, Buffer.alloc((512 - (entry.data.length % 512)) % 512)]
  })
  writeFileSync(path, zstdCompressSync(Buffer.concat([...blocks, Buffer.alloc(1024)])))
}

// symlinks need rights on Windows, and the packages made there have none
describe.skipIf(process.platform === 'win32')('extractTarZst with symlinks', () => {
  let root, dir, outside, archive

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'brainspace-archive-test-'))
    dir = join(root, 'dir')
    outside = join(root, 'outside')
    archive = join(root, 'app.tar.zst')
    mkdirSync(dir)
    mkdirSync(outside)
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  it('keeps symlinks and what they point to', () => {
    tarZst(archive, [folder('app/'), folder('app/real/'), file('app/real/a.txt', 'a'), link('app/current', 'real')])
    extractTarZst(archive, dir)
    expect(readFileSync(join(dir, 'app/real/a.txt'), 'utf8')).toBe('a')
    expect(lstatSync(join(dir, 'app/current')).isSymbolicLink()).toBe(true)
    expect(readlinkSync(join(dir, 'app/current'))).toBe('real')
  })

  it('refuses a file written through a symlink to a folder outside', () => {
    tarZst(archive, [link('out', outside), file('out/evil.txt', 'x')])
    expect(() => extractTarZst(archive, dir)).toThrow('unsafe path out/evil.txt')
    expect(existsSync(join(outside, 'evil.txt'))).toBe(false)
  })

  it('refuses a folder made through such a symlink', () => {
    tarZst(archive, [link('out', outside), folder('out/sub/')])
    expect(() => extractTarZst(archive, dir)).toThrow('unsafe path out/sub/')
    expect(existsSync(join(outside, 'sub'))).toBe(false)
  })

  it('refuses a file written over a symlink to a file outside', () => {
    writeFileSync(join(outside, 'victim.txt'), 'safe')
    tarZst(archive, [link('victim', join(outside, 'victim.txt')), file('victim', 'x')])
    expect(() => extractTarZst(archive, dir)).toThrow('unsafe path victim')
    expect(readFileSync(join(outside, 'victim.txt'), 'utf8')).toBe('safe')
  })

  // each link looks harmless from where its own entry says it is
  it('refuses a chain of relative symlinks', () => {
    tarZst(archive, [link('here', '.'), link('here/up', '..'), file('up/evil.txt', 'x')])
    expect(() => extractTarZst(archive, dir)).toThrow('unsafe path here/up')
    expect(existsSync(join(root, 'evil.txt'))).toBe(false)
  })
})
