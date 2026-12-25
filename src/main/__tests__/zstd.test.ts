import { zstdCompressSync } from 'node:zlib'
import { expect, test } from 'vitest'
import { unzstd, ZstdOutputTooLargeError } from '../zstd'

const hello = new TextEncoder().encode('hello '.repeat(50))

test('unpacks data up to the limit and stops above it', () => {
  const packed = new Uint8Array(zstdCompressSync(hello))
  expect(unzstd(packed, hello.length)).toEqual(hello)
  expect(() => unzstd(packed, hello.length - 1)).toThrow(ZstdOutputTooLargeError)
})

test('refuses data that was cut off at any point', () => {
  const packed = new Uint8Array(zstdCompressSync(hello))
  for (let length = 4; length < packed.length; length++) {
    expect(() => unzstd(packed.subarray(0, length), 1000)).toThrow('ends too early')
  }
})
