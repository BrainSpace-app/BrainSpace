import sqlite3InitModule from '@sqlite.org/sqlite-wasm'
import { Store } from '../main/db'
import { Service } from '../main/service'
import { serviceHandlers, type Handlers } from '../main/serviceHandlers'
import { dispatch, type WorkerRequest, type WorkerResponse } from './dispatch'
import { wrapWasmDatabase } from './sqliteWasm'

// The mobile app's database worker: the desktop's Store and Service on SQLite-WASM. The database is a file in the
// origin private file system (OPFS) through SQLite's "opfs-sahpool" VFS, which works synchronously inside a worker
// and needs no cross-origin isolation headers. It answers the window's requests (bridge.ts) one at a time.

const DATABASE = '/brainspace.db'

const handlers: Promise<Handlers> = (async () => {
  const sqlite3 = await sqlite3InitModule()
  const pool = await sqlite3.installOpfsSAHPoolVfs({ name: 'brainspace' })
  const store = new Store(wrapWasmDatabase(sqlite3, new pool.OpfsSAHPoolDb(DATABASE)))
  return serviceHandlers(new Service(store))
})()

const scope = self as unknown as { onmessage: (e: MessageEvent<WorkerRequest>) => void; postMessage: (message: WorkerResponse) => void }

// one at a time, in order, as the desktop's main process answers them
let queue: Promise<unknown> = Promise.resolve()
scope.onmessage = ({ data: request }) => {
  queue = queue.then(async () => {
    let response: WorkerResponse
    try {
      response = await dispatch(await handlers, request)
    } catch (e) {
      response = { id: request.id, ok: false, error: `Could not open the database: ${e instanceof Error ? e.message : String(e)}` }
    }
    scope.postMessage(response)
  })
}
