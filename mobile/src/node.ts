import { sha1 } from '@noble/hashes/legacy.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js'
import { decompress, Decompress } from 'fzstd'
import { maxWindowWork, zstdFrames } from '../../src/main/zstdFrames'

// Stands in for Node's modules in the mobile app's bundle (mobile/vite.config.ts). The worker runs the desktop's
// Store and Service, whose modules also hold what only the desktop uses: opening a database file (main/sqlite.ts)
// and the media folder (main/media.ts). Those parts fail here with a clear message. Hashes and file name
// extensions work, as deck files (main/deckFile.ts) need them in the worker.

const unavailable =
  (name: string) =>
  (..._args: unknown[]): never => {
    throw new Error(`${name} is not available in the mobile app`)
  }

const ALGORITHMS = { sha1, sha256 }

// node:crypto, synchronous: hashes are made inside store transactions, where WebCrypto's digest cannot be awaited
export function createHash(algorithm: string) {
  const hash = ALGORITHMS[algorithm as keyof typeof ALGORITHMS]
  if (!hash) throw new Error(`createHash('${algorithm}') is not available in the mobile app`)
  const state = hash.create()
  const self = {
    update: (data: Uint8Array | string) => {
      state.update(typeof data === 'string' ? utf8ToBytes(data) : data)
      return self
    },
    digest: (_encoding: 'hex') => bytesToHex(state.digest())
  }
  return self
}
// node:fs
export const existsSync = unavailable('existsSync')
export const mkdirSync = unavailable('mkdirSync')
export const mkdtempSync = unavailable('mkdtempSync')
export const readFileSync = unavailable('readFileSync')
export const writeFileSync = unavailable('writeFileSync')
export const rmSync = unavailable('rmSync')
export const realpathSync = Object.assign(unavailable('realpathSync'), { native: unavailable('realpathSync.native') })
// node:async_hooks; main/pluginEvents.ts names the plug-in that caused a change, and there are no plug-ins here
export class AsyncLocalStorage<T> {
  getStore(): T | undefined {
    return undefined
  }
  run<R>(_store: T, work: () => R): R {
    return work()
  }
}
// node:module; main/sqlite.ts makes its `require` when it loads, and only uses it to open a database file
export const createRequire = (_url: string) => unavailable('require')
// node:os
export const tmpdir = unavailable('tmpdir')
export const availableParallelism = unavailable('availableParallelism')
// node:worker_threads; main/similarity.ts compares cards for the card graph in workers, which is for the desktop
export class Worker {
  constructor() {
    unavailable('Worker')()
  }
}
// node:path
export const join = unavailable('join')
export const dirname = unavailable('dirname')
export const resolve = unavailable('resolve')
export { extensionOf as extname } from '../../src/shared/mediaNames'

const tooLarge = (): Error => Object.assign(new RangeError('The output is too large.'), { code: 'ERR_BUFFER_TOO_LARGE' })

export function zstdDecompressSync(bytes: Uint8Array, { maxOutputLength }: { maxOutputLength: number }): Uint8Array {
  const chunks: Uint8Array[] = []
  let length = 0
  let windowWork = 0
  const add = (chunk: Uint8Array): void => {
    length += chunk.length
    if (length > maxOutputLength) throw tooLarge()
    chunks.push(chunk)
  }
  for (const frame of zstdFrames(bytes)) {
    if (frame.contentSize !== null) {
      if (length + frame.contentSize > maxOutputLength) throw tooLarge()
      add(decompress(frame.bytes, new Uint8Array(frame.contentSize)))
      continue
    }
    windowWork += (frame.blocks + 1) * frame.windowSize
    if (windowWork > maxWindowWork(maxOutputLength)) throw new Error('The compressed data takes too much work to unpack.')
    new Decompress(add).push(frame.bytes, true)
  }
  const out = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.length
  }
  return out
}
