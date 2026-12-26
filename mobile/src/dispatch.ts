import type { Handlers } from '../../src/main/serviceHandlers'

// The mobile app's requests between the window (bridge.ts) and the database worker (worker.ts). Messages are copied
// with the structured clone algorithm, so dates, typed arrays and maps arrive as they were sent.

export interface WorkerRequest {
  id: number
  channel: string
  args: unknown[]
}

export type WorkerResponse = { id: number; ok: true; value: unknown } | { id: number; ok: false; error: string }

/** What the worker sends besides answers: events for the window's listeners, and requests for what only the window
 * can do (Capacitor's plugins, e.g. the media folder), which the window answers with a `HostResponse`. */
export type WorkerEvent = { event: string; payload: unknown }
export type HostRequest = { host: WorkerRequest }
export type HostResponse = { hostResponse: WorkerResponse }
export type FromWorker = WorkerResponse | WorkerEvent | HostRequest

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

/** Channels that need the desktop app, by prefix or name: plug-ins, the notes folder with its folders and PDFs, shared spaces, the menu bar, and the system's notifications and Apple Calendar. */
const DESKTOP_ONLY = [
  'plugin:',
  'mcp:',
  'data:',
  'notes:',
  'pdfs:',
  'cardTypes:',
  'cards:graph',
  'cards:graphMethods',
  'cards:graphPositions',
  'fsrs:',
  'decks:moveToFolder',
  'app:checkForUpdate',
  'app:event',
  'app:menuSpaces',
  'app:pluginBlocks',
  'app:currentView',
  'reminders:',
  'sharedSpaces:',
  'spaceActivity:',
  'sync:deckSharedAlone',
  'appleCalendar:'
]
/** Deck files and Anki packages, which the mobile app has too. */
const MOBILE_DATA = ['data:deckFileInfo', 'data:exportDeckFile', 'data:openDeckFile', 'data:importDeckFile', 'data:importApkg']

export const unavailable = (channel: string): boolean =>
  !MOBILE_DATA.includes(channel) && DESKTOP_ONLY.some((p) => channel === p || (p.endsWith(':') && channel.startsWith(p)))

/** Requests by id, waiting for their answers. */
function requests(send: (request: WorkerRequest, transfer: Transferable[]) => void) {
  const pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>()
  let lastId = 0
  return {
    /** `transfer`: buffers among `args` that are handed over, not copied, and unusable here afterwards. */
    call: (channel: string, args: unknown[], transfer: Transferable[] = []): Promise<unknown> =>
      new Promise((resolve, reject) => {
        const id = ++lastId
        pending.set(id, { resolve, reject })
        send({ id, channel, args }, transfer)
      }),
    answer: (response: WorkerResponse): void => {
      const request = pending.get(response.id)
      if (!request) return
      pending.delete(response.id)
      if (response.ok) request.resolve(response.value)
      else request.reject(new Error(response.error))
    }
  }
}

/**
 * Sends requests to a worker and matches its answers to them; passes its events to `onEvent` and answers its
 * requests with `host`.
 */
export function workerCall(
  worker: Pick<Worker, 'postMessage' | 'addEventListener'>,
  { host = {}, onEvent = () => {} }: { host?: Handlers; onEvent?: (name: string, payload: unknown) => void } = {}
): (channel: string, args: unknown[], transfer?: Transferable[]) => Promise<unknown> {
  const { call, answer } = requests((request, transfer) => worker.postMessage(request, transfer))
  worker.addEventListener('message', (e: MessageEvent<FromWorker>) => {
    const message = e.data
    if ('event' in message) onEvent(message.event, message.payload)
    else if ('host' in message) void dispatch(host, message.host).then((hostResponse) => worker.postMessage({ hostResponse } satisfies HostResponse))
    else answer(message)
  })
  return call
}

/** The worker's side: events and requests to the window (see `workerCall`); `receive` takes the window's answers. */
export function windowHost(post: (message: WorkerEvent | HostRequest) => void) {
  const { call, answer } = requests((request) => post({ host: request }))
  return {
    call,
    emit: (event: string, payload: unknown): void => post({ event, payload }),
    /** Whether the message was an answer to a request of the worker's. */
    receive: (message: unknown): boolean => {
      if (!message || typeof message !== 'object' || !('hostResponse' in message)) return false
      answer((message as HostResponse).hostResponse)
      return true
    }
  }
}

export type WindowHost = ReturnType<typeof windowHost>

/** What the sync asks the window to do with its target's files (mobile/src/sync.ts, syncHost.ts). */
export type FilesOp = 'list' | 'read' | 'write' | 'remove'
/** How a write that found its file there reaches the worker, which gets only the error's message. */
export const EXISTS = 'FileExists:'
