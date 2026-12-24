import { createHash as nodeHash } from 'node:crypto'
import { extname as nodeExtname } from 'node:path'
import { buffer } from 'node:stream/consumers'
import { createZstdCompress, zstdCompressSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { createHash, extname, zstdDecompressSync } from './node'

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

  it('unpacks zstd up to the limit, as node:zlib does', () => {
    const data = new Uint8Array(1_000_000).map((_, i) => (i * i) >> 7)
    const packed = new Uint8Array(zstdCompressSync(data))
    expect(Buffer.from(zstdDecompressSync(packed, { maxOutputLength: data.length })).equals(data)).toBe(true)
    expect(() => zstdDecompressSync(packed, { maxOutputLength: data.length - 1 })).toThrow(expect.objectContaining({ code: 'ERR_BUFFER_TOO_LARGE' }))
  })

  it('unpacks zstd streams of unknown size and several frames', async () => {
    const data = new Uint8Array(3_000_000).map((_, i) => (i * i) >> 7)
    const stream = createZstdCompress()
    stream.write(data.subarray(0, 1_000_000))
    stream.end(data.subarray(1_000_000))
    const streamed = await buffer(stream)
    const packed = Buffer.concat([streamed, zstdCompressSync(data), streamed])
    expect(Buffer.from(zstdDecompressSync(packed, { maxOutputLength: 9_000_000 })).equals(Buffer.concat([data, data, data]))).toBe(true)
    expect(() => zstdDecompressSync(packed, { maxOutputLength: 8_999_999 })).toThrow('too large')
  })

  it('refuses many tiny blocks with a large window, in one frame or in many', () => {
    const windowOf128MB = 17 << 3
    const block = (last: boolean): number[] => [(1 << 3) | 2 | Number(last), 0, 0, 65]
    const frame = (blocks: number): number[] => [0x28, 0xb5, 0x2f, 0xfd, 0, windowOf128MB, ...Array.from({ length: blocks }, (_, i) => block(i === blocks - 1)).flat()]
    const manyFrames = Array.from({ length: 10_000 }, () => frame(1)).flat()
    for (const packed of [frame(10_000), manyFrames]) {
      expect(() => zstdDecompressSync(new Uint8Array(packed), { maxOutputLength: 32 * 1024 * 1024 })).toThrow('too much work')
    }
  })
})
