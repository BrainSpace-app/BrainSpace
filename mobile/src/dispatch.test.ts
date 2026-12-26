import { describe, expect, it } from 'vitest'
import { buildApi } from '../../src/renderer/src/apiChannels'
import type { Handlers } from '../../src/main/serviceHandlers'
import { NO_HOOKS } from '../../src/main/hooks'
import { serviceHandlers } from '../../src/main/serviceHandlers'
import type { Service } from '../../src/main/service'
import { dispatch, unavailable, windowHost, workerCall, type FromWorker, type HostResponse, type WorkerRequest, type WorkerResponse } from './dispatch'
import { fileHandlers } from './fileHandlers'
import { syncChannels } from './sync'
import type { SyncCore } from '../../src/sync/controller'

/** A worker that answers through `dispatch`, as worker.ts does. */
function fakeWorker(handlers: Handlers) {
  let listener: ((e: MessageEvent<WorkerResponse>) => void) | null = null
  return {
    addEventListener: (_type: string, l: (e: MessageEvent<WorkerResponse>) => void) => (listener = l),
    postMessage: (request: WorkerRequest) =>
      void dispatch(handlers, request).then((data) => listener?.({ data } as MessageEvent<WorkerResponse>))
  }
}

describe('requests to the database worker', () => {
  const handlers: Handlers = {
    add: (a: number, b: number) => a + b,
    later: (value: string) => Promise.resolve(value),
    fail: () => {
      throw new Error('Name cannot be empty')
    }
  }

  it('answers each request with its own result, also out of order', async () => {
    const send = workerCall(fakeWorker(handlers) as unknown as Worker)
    const [sum, text] = await Promise.all([send('add', [2, 3]), send('later', ['x'])])
    expect(sum).toBe(5)
    expect(text).toBe('x')
  })

  it('rejects with the handler error, and for unknown channels', async () => {
    const send = workerCall(fakeWorker(handlers) as unknown as Worker)
    await expect(send('fail', [])).rejects.toThrow('Name cannot be empty')
    await expect(send('nope', [])).rejects.toThrow('Unknown request nope')
  })

  it("passes the worker's events on and answers its requests to the window", async () => {
    const toWindow = new Set<(e: MessageEvent<FromWorker>) => void>()
    let toWorker: (message: HostResponse) => void = () => {}
    const host = windowHost((message) => queueMicrotask(() => toWindow.forEach((l) => l({ data: message } as MessageEvent<FromWorker>))))
    toWorker = (message) => queueMicrotask(() => expect(host.receive(message)).toBe(true))
    const events: [string, unknown][] = []
    workerCall(
      {
        addEventListener: (_type: string, l: (e: MessageEvent<FromWorker>) => void) => toWindow.add(l),
        postMessage: (message: HostResponse) => toWorker(message)
      } as unknown as Worker,
      { host: { 'media:list': () => new Map([['a.png', 1]]) }, onEvent: (name, payload) => events.push([name, payload]) }
    )
    host.emit('import:progress', { phase: 'cards' })
    expect(await host.call('media:list', [])).toEqual(new Map([['a.png', 1]]))
    await expect(host.call('media:nope', [])).rejects.toThrow('Unknown request media:nope')
    expect(events).toEqual([['import:progress', { phase: 'cards' }]])
    expect(host.receive({ id: 1, channel: 'decks:list', args: [] })).toBe(false)
  })

  it('knows which channels need the desktop app', () => {
    for (const channel of ['plugin:list', 'mcp:status', 'sharedSpaces:list', 'data:import', 'data:backup'])
      expect(unavailable(channel)).toBe(true)
    for (const channel of ['decks:list', 'study:answer', 'media:saveImage', 'settings:get', 'data:importApkg', 'data:openDeckFile'])
      expect(unavailable(channel)).toBe(false)
  })

  it('has an answer for every channel of window.api', () => {
    const channels: string[] = []
    buildApi(
      (channel) => {
        channels.push(channel)
        return () => Promise.resolve(undefined as never)
      },
      () => () => () => {}
    )
    // what the mobile bridge answers itself (mobile/src/bridge.ts)
    const local = ['sync:chooseFolder', 'app:mediaBase', 'app:info', 'migration:progress', 'app:copyText', 'app:openExternal', 'media:saveImage', 'media:convertHeic', 'data:openDeckFile', 'data:exportDeckFile', 'data:importApkg']
    const worker = [...Object.keys(serviceHandlers({} as Service, NO_HOOKS)), ...Object.keys(fileHandlers({} as Parameters<typeof fileHandlers>[0])), ...Object.keys(syncChannels({} as SyncCore, {} as Service))]
    const missing = channels.filter((c) => !unavailable(c) && !local.includes(c) && !c.startsWith('window:') && !worker.includes(c))
    expect(missing).toEqual([])
  })
})
