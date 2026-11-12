import { Electroview, type RPCSchema } from 'electrobun/view'
import type { BrainSpaceApi } from '../../shared/api'
import { buildApi } from './apiChannels'
import { MAX_REQUEST_TIME, type CallRequest, type CallResponse, type EventMessage } from '../../shared/rpc'
import { fromWire, toWire } from '../../shared/wire'

// `window.api`: the main process's API, called through Electrobun's RPC (see main/index.ts and main/handlers.ts).

type BrainSpaceRPC = {
  bun: RPCSchema<{ requests: { invoke: { params: CallRequest; response: CallResponse } }; messages: {} }>
  webview: RPCSchema<{ requests: {}; messages: { event: EventMessage } }>
}

/** Handlers of the main process's events, by event name. */
const listeners = new Map<string, Set<(payload: unknown) => void>>()

const rpc = Electroview.defineRPC<BrainSpaceRPC>({
  maxRequestTime: MAX_REQUEST_TIME,
  handlers: {
    requests: {},
    messages: {
      event: ({ name, payload }: EventMessage) => {
        for (const handler of listeners.get(name) ?? []) handler(fromWire(payload))
      }
    }
  }
})
new Electroview({ rpc })

/** Calls the main process's handler for `channel`; throws its error. */
export const call =
  (channel: string) =>
  async (...args: unknown[]): Promise<never> => {
    const response = await rpc.request.invoke({ channel, args: toWire(args) as unknown[] })
    if (!response.ok) throw new Error(response.error)
    return fromWire(response.value) as never
  }

const on =
  <T>(name: string) =>
  (handler: (payload: T) => void): (() => void) => {
    const set = listeners.get(name) ?? new Set()
    const listener = handler as (payload: unknown) => void
    set.add(listener)
    listeners.set(name, set)
    return () => set.delete(listener)
  }

export const api: BrainSpaceApi = buildApi(call, on)
