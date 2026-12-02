import { createHash as nodeHash } from 'node:crypto'
import { extname as nodeExtname } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createHash, extname } from './node'

// deck files made on the phone must have the hashes the desktop makes (main/deckFile.ts)
describe("the mobile app's stand-ins for Node", () => {
  it('hashes as node:crypto does', () => {
    const bytes = new Uint8Array([0, 1, 2, 250, 255])
    for (const algorithm of ['sha256', 'sha1']) {
      for (const data of ['', 'Grüße, 世界', bytes]) expect(createHash(algorithm).update(data).digest('hex')).toBe(nodeHash(algorithm).update(data).digest('hex'))
      expect(createHash(algorithm).update('a').update(bytes).digest('hex')).toBe(nodeHash(algorithm).update('a').update(bytes).digest('hex'))
    }
    expect(() => createHash('md5')).toThrow('not available')
  })

  it('finds extensions as node:path does', () => {
    for (const name of ['cat.png', 'a.b.JPG', '.hidden', 'none', 'dir.x/file', 'x.']) expect(extname(name)).toBe(nodeExtname(name))
  })
})
