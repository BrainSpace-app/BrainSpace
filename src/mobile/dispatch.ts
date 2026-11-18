import type { Handlers } from '../main/serviceHandlers'

// The mobile app's requests between the window (bridge.ts) and the database worker (worker.ts). Messages are copied
// with the structured clone algorithm, so dates, typed arrays and maps arrive as they were sent.

export interface WorkerRequest {
  id: number
  channel: string
  args: unknown[]
}

export type WorkerResponse = { id: number; ok: true; value: unknown } | { id: number; ok: false; error: string }

/** Runs the handler for the request; an unknown channel or a thrown error becomes an error response. */
export async function dispatch(handlers: Handlers, { id, channel, args }: WorkerRequest): Promise<WorkerResponse> {
  const handler = handlers[channel] as ((...a: unknown[]) => unknown) | undefined
  if (!handler) return { id, ok: false, error: `Unknown request ${channel}` }
  try {
    return { id, ok: true, value: await handler(...args) }
  } catch (e) {
    return { id, ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

/** Channels that need the desktop app, by prefix or name. */
const DESKTOP_ONLY = ['chat:', 'dialog:', 'mcp:', 'data:', 'media:convertHeic', 'notes:', 'cardTypes:', 'cards:graph', 'cards:graphMethods']

export const unavailable = (channel: string): boolean => DESKTOP_ONLY.some((p) => channel === p || (p.endsWith(':') && channel.startsWith(p)))

/** Sends requests to a worker and matches its answers to them. */
export function workerCall(worker: Pick<Worker, 'postMessage' | 'addEventListener'>): (channel: string, args: unknown[]) => Promise<unknown> {
  const pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>()
  let lastId = 0
  worker.addEventListener('message', (e: MessageEvent<WorkerResponse>) => {
    const response = e.data
    const request = pending.get(response.id)
    if (!request) return
    pending.delete(response.id)
    if (response.ok) request.resolve(response.value)
    else request.reject(new Error(response.error))
  })
  return (channel, args) =>
    new Promise((resolve, reject) => {
      const id = ++lastId
      pending.set(id, { resolve, reject })
      worker.postMessage({ id, channel, args } satisfies WorkerRequest)
    })
}
