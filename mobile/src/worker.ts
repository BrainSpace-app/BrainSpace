import sqlite3InitModule from '@sqlite.org/sqlite-wasm'
import { Store } from '../../src/main/db'
import { Service } from '../../src/main/service'
import { NO_HOOKS } from '../../src/main/hooks'
import { serviceHandlers, type Handlers } from '../../src/main/serviceHandlers'
import { dispatch, windowHost, type HostRequest, type WorkerEvent, type WorkerRequest, type WorkerResponse } from './dispatch'
import { fileHandlers, type MediaHost } from './fileHandlers'
import { wasmCollection, wrapWasmDatabase } from './sqliteWasm'
import { createSync, syncChannels } from './sync'

// The mobile app's database worker: the desktop's Store and Service on SQLite-WASM. The database is a file in the
// origin private file system (OPFS) through SQLite's "opfs-sahpool" VFS, which works synchronously inside a worker
// and needs no cross-origin isolation headers. It answers the window's requests (bridge.ts) one at a time.

const DATABASE = '/brainspace.db'

const scope = self as unknown as {
  onmessage: (e: MessageEvent<WorkerRequest>) => void
  postMessage: (message: WorkerResponse | WorkerEvent | HostRequest) => void
}

// the imports of deck files and Anki packages pause between batches with Node's setImmediate (main/deckFile.ts)
const timers = globalThis as unknown as { setImmediate?: (fn: () => void) => void }
timers.setImmediate ??= (fn) => setTimeout(fn, 0)

const host = windowHost((message) => scope.postMessage(message))
const media: MediaHost = {
  list: () => host.call('media:list', []) as Promise<Map<string, number>>,
  read: (names) => host.call('media:read', [names]) as Promise<Map<string, Uint8Array>>,
  write: async (files) => {
    if (files.size) await host.call('media:write', [files])
  }
}

const handlers: Promise<Handlers> = (async () => {
  const sqlite3 = await sqlite3InitModule()
  const pool = await sqlite3.installOpfsSAHPoolVfs({ name: 'brainspace' })
  const store = new Store(wrapWasmDatabase(sqlite3, new pool.OpfsSAHPoolDb(DATABASE)))
  const service = new Service(store)
  const sync = createSync({ store, service, host, media })
  sync.start()
  return {
    ...serviceHandlers(service, NO_HOOKS),
    ...fileHandlers({ service, store, host: media, emit: host.emit, openCollection: wasmCollection(sqlite3) }),
    ...syncChannels(sync, service)
  }
})()

/** Answers a request; a failure to open the database becomes its error. */
async function answer(request: WorkerRequest): Promise<void> {
  let response: WorkerResponse
  try {
    response = await dispatch(await handlers, request)
  } catch (e) {
    response = { id: request.id, ok: false, error: `Could not open the database: ${e instanceof Error ? e.message : String(e)}` }
  }
  scope.postMessage(response)
}

// one at a time, in order, as the desktop's main process answers them; the window's answers to the worker's own
// requests come in between. The sync waits for its target, often for long, and does not hold the others up: its
// steps on the database are synchronous, as they are between the desktop's requests.
let queue: Promise<unknown> = Promise.resolve()
scope.onmessage = ({ data: request }) => {
  if (host.receive(request)) return
  if (/^(sync|sharedSpaces|spaceActivity):/.test(request.channel)) void answer(request)
  else queue = queue.then(() => answer(request))
}
