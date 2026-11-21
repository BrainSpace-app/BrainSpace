import { createInterface } from 'node:readline'
import type { Readable, Writable } from 'node:stream'

// The plug-in's side of the protocol in src/main/plugins.ts: a plug-in's main script calls `serve` with the functions
// it offers, and the app calls them by name. No dependencies, so that every plug-in can bundle it.

type Handler = (...args: never[]) => unknown

export interface Backend {
  /** Asks the app for something (see src/main/pluginHostApi.ts for what it answers). */
  host<T = unknown>(name: string, ...args: unknown[]): Promise<T>
  /** Tells the app, and the plug-in's window module, something. */
  emit(name: string, payload?: unknown): void
}

export interface ServeOptions {
  input?: Readable
  output?: Writable
}

/** Handlers the app asks of every plug-in. */
const HELLO = '$hello'

export function serve(handlers: Record<string, Handler>, { input = process.stdin, output = process.stdout }: ServeOptions = {}): Backend {
  const send = (message: unknown): void => void output.write(JSON.stringify(message) + '\n')
  const waiting = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>()
  let lastId = 0

  const backend: Backend = {
    host: (name, ...args) =>
      new Promise((resolve, reject) => {
        const id = ++lastId
        waiting.set(id, { resolve: resolve as (value: unknown) => void, reject })
        send({ id, host: name, args })
      }),
    emit: (name, payload) => send({ event: name, payload })
  }

  createInterface({ input }).on('line', (line) => {
    let message: { id?: number; reply?: number; op?: string; name?: string; args?: unknown[]; result?: unknown; error?: unknown }
    try {
      message = JSON.parse(line) as typeof message
    } catch {
      return
    }
    if (typeof message.reply === 'number') {
      const w = waiting.get(message.reply)
      waiting.delete(message.reply)
      if (message.error !== undefined) w?.reject(new Error(typeof message.error === 'string' ? message.error : JSON.stringify(message.error)))
      else w?.resolve(message.result)
      return
    }
    if (typeof message.id !== 'number') return
    const { id } = message
    void (async () => {
      try {
        if (message.op !== 'call' || typeof message.name !== 'string') throw new Error(`Unknown request ${String(message.op)}`)
        if (message.name === HELLO) return send({ id, result: { handlers: Object.keys(handlers) } })
        const handler = handlers[message.name]
        if (typeof handler !== 'function') throw new Error(`The plug-in has no ${message.name}`)
        const result = await (handler as (...a: unknown[]) => unknown)(...(message.args ?? []))
        send({ id, result: result ?? null })
      } catch (e) {
        send({ id, error: e instanceof Error ? e.message : String(e) })
      }
    })()
  })
  return backend
}

export { HELLO }
