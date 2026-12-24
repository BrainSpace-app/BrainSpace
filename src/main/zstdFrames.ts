const MB = 1024 * 1024
const MAX_BLOCK = 128 * 1024
const USUAL_MAX_WINDOW = 8 * MB
const SPARE_BLOCKS = 16
const SKIPPABLE_HEADER = 8

export interface ZstdFrame {
  bytes: Uint8Array
  windowSize: number
  contentSize: number | null
  blocks: number
}

const tooShort = (): Error => new Error('The compressed data ends too early.')

function littleEndian(b: Uint8Array, start: number, length: number): number {
  if (start + length > b.length) throw tooShort()
  let value = 0
  for (let i = length - 1; i >= 0; i--) value = value * 256 + b[start + i]
  return value
}

function readFrame(b: Uint8Array): ZstdFrame {
  const descriptor = littleEndian(b, 4, 1)
  const singleSegment = (descriptor >> 5) & 1
  const checksumBytes = descriptor & 4
  const dictionaryBytes = [0, 1, 2, 4][descriptor & 3]
  const contentSizeBytes = [singleSegment, 2, 4, 8][descriptor >> 6]
  const contentSizeAt = 6 - singleSegment + dictionaryBytes
  const contentSize = contentSizeBytes ? littleEndian(b, contentSizeAt, contentSizeBytes) + (contentSizeBytes === 2 ? 256 : 0) : null
  const window = singleSegment ? 0 : littleEndian(b, 5, 1)
  const windowSize = singleSegment ? contentSize! : 2 ** (10 + (window >> 3)) * (1 + (window & 7) / 8)
  let pos = contentSizeAt + contentSizeBytes
  let blocks = 0
  for (let isLast = false; !isLast; blocks++) {
    const header = littleEndian(b, pos, 3)
    const isRepeatedByte = ((header >> 1) & 3) === 1
    isLast = (header & 1) === 1
    pos += 3 + (isRepeatedByte ? 1 : header >> 3)
  }
  if (pos + checksumBytes > b.length) throw tooShort()
  return { bytes: b.subarray(0, pos + checksumBytes), windowSize, contentSize, blocks }
}

export function* zstdFrames(bytes: Uint8Array): Generator<ZstdFrame> {
  let rest = bytes
  while (rest.length > 0) {
    const magic = littleEndian(rest, 0, 4)
    if (magic === 0xfd2fb528) {
      const frame = readFrame(rest)
      yield frame
      rest = rest.subarray(frame.bytes.length)
    } else if (magic >= 0x184d2a50 && magic <= 0x184d2a5f) {
      const length = SKIPPABLE_HEADER + littleEndian(rest, 4, 4)
      if (length > rest.length) throw tooShort()
      rest = rest.subarray(length)
    } else throw new Error('The compressed data is invalid.')
  }
}

export const maxWindowWork = (maxBytes: number): number => (Math.ceil(maxBytes / MAX_BLOCK) + SPARE_BLOCKS) * USUAL_MAX_WINDOW
