import { zstdDecompressSync } from 'node:zlib'
import { zstdFrames } from './zstdFrames'

export class ZstdOutputTooLargeError extends Error {}

export const isZstd = (b: Uint8Array): boolean => b[0] === 0x28 && b[1] === 0xb5 && b[2] === 0x2f && b[3] === 0xfd

export function unzstd(bytes: Uint8Array, maxBytes: number): Uint8Array {
  zstdFrames(bytes).next()
  try {
    const out = zstdDecompressSync(bytes, { maxOutputLength: maxBytes })
    return new Uint8Array(out.buffer, out.byteOffset, out.length)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE') throw new ZstdOutputTooLargeError('The compressed data expands to too much.', { cause: e })
    throw e
  }
}
