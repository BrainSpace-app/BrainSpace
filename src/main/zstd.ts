import { zstdDecompressSync } from 'node:zlib'

export class ZstdOutputTooLargeError extends Error {}

export const isZstd = (b: Uint8Array): boolean => b[0] === 0x28 && b[1] === 0xb5 && b[2] === 0x2f && b[3] === 0xfd

function firstFrameIsComplete(b: Uint8Array): boolean {
  const descriptor = b[4]
  const singleSegment = (descriptor >> 5) & 1
  const checksumBytes = descriptor & 4
  const windowBytes = 1 - singleSegment
  const dictionaryBytes = [0, 1, 2, 4][descriptor & 3]
  const contentSizeBytes = [singleSegment, 2, 4, 8][descriptor >> 6]
  let pos = 5 + windowBytes + dictionaryBytes + contentSizeBytes
  while (pos + 3 <= b.length) {
    const header = b[pos] | (b[pos + 1] << 8) | (b[pos + 2] << 16)
    const isLast = (header & 1) === 1
    const isRepeatedByte = ((header >> 1) & 3) === 1
    pos += 3 + (isRepeatedByte ? 1 : header >> 3)
    if (isLast) return pos + checksumBytes <= b.length
  }
  return false
}

export function unzstd(bytes: Uint8Array, maxBytes: number): Uint8Array {
  if (!firstFrameIsComplete(bytes)) throw new Error('The compressed data ends too early.')
  try {
    const out = zstdDecompressSync(bytes, { maxOutputLength: maxBytes })
    return new Uint8Array(out.buffer, out.byteOffset, out.length)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE') throw new ZstdOutputTooLargeError('The compressed data expands to too much.', { cause: e })
    throw e
  }
}
