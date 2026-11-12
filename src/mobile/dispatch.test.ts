import { describe, expect, it } from 'vitest'
import { buildApi } from '../renderer/src/apiChannels'
import type { Handlers } from '../main/serviceHandlers'
import { serviceHandlers } from '../main/serviceHandlers'
import type { Service } from '../main/service'
import { dispatch, unavailable, workerCall, type WorkerRequest, type WorkerResponse } from './dispatch'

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

  it('knows which channels need the desktop app', () => {
    for (const channel of ['chat:send', 'dialog:listen', 'mcp:status', 'data:importApkg', 'media:convertHeic'])
      expect(unavailable(channel)).toBe(true)
    for (const channel of ['decks:list', 'study:answer', 'media:saveImage', 'settings:get']) expect(unavailable(channel)).toBe(false)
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
    // what the mobile bridge answers itself (src/mobile/bridge.ts)
    const local = ['app:mediaBase', 'app:copyText', 'app:openExternal', 'media:saveImage']
    const worker = Object.keys(serviceHandlers({} as Service))
    const missing = channels.filter((c) => !unavailable(c) && !local.includes(c) && !c.startsWith('window:') && !worker.includes(c))
    expect(missing).toEqual([])
  })
})
