import { AsyncLocalStorage } from 'node:async_hooks'
import type { ExtensionPoint } from '../shared/plugins'
import type { Hooks } from './hooks'
import type { ProcessHooks } from './pluginHooks'

// Telling plug-ins what happened in the app (`cards.changed`, `decks.changed`, `app.ready`, `deck.opened`,
// `study.ended`). The core never waits for them and never fails because of them. No Electrobun import.

const callers = new AsyncLocalStorage<string>()

/** Runs `work` as the plug-in `id`: what it changes is announced as caused by it, and it is not told about that itself. */
export const asPlugin = <T>(id: string, work: () => T): T => callers.run(id, work)

const quietly = (work: () => Promise<void>): void => void (async () => work())().catch(() => {})

/** Tells the plug-ins that hook into `point`, without waiting. The plug-in that caused it, if one did, is named in `source` and not told. */
export function announce(hooks: Hooks, point: ExtensionPoint, payload: Record<string, unknown>): void {
  const source = callers.getStore()
  quietly(() => hooks.notify(point, source ? { ...payload, source } : payload, source))
}

/** Tells one plug-in, without waiting. */
export function announceTo(hooks: Pick<ProcessHooks, 'notifyOne'>, id: string, point: ExtensionPoint, payload: Record<string, unknown>): void {
  quietly(() => hooks.notifyOne(id, point, payload))
}
