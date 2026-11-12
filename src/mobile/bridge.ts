import { App } from '@capacitor/app'
import type { BrainSpaceApi } from '../shared/api'
import { buildApi, type Call, type On } from '../renderer/src/apiChannels'
import { unavailable, workerCall } from './dispatch'
import { mediaBase, saveImage } from './media'

// `window.api` in the mobile app, in place of the desktop's bridge.ts (vite.mobile.config.ts swaps them). Decks,
// cards, studying and settings go to the database worker (worker.ts); images and links are handled here, as only
// the window can use Capacitor's plugins. What needs the desktop (the study assistant, voice quizzes, MCP, files,
// PDFs) is not available.

const local: Record<string, (...args: never[]) => unknown> = {
  'app:mediaBase': mediaBase,
  'app:copyText': (text: string) => navigator.clipboard.writeText(text),
  // Capacitor opens web links in the system browser
  'app:openExternal': (url: string) => {
    if (!/^(https?:|mailto:)/i.test(url)) throw new Error('Only web and mail links can be opened')
    window.open(url, '_blank')
  },
  'media:saveImage': saveImage,
  // a phone has no window buttons and no menu bar; back on the start page leaves the app, as Android apps do
  'window:ownTitleBar': () => false,
  'window:isMaximized': () => false,
  'window:minimize': () => App.minimizeApp(),
  'window:toggleMaximize': () => {},
  'window:close': () => {},
  'window:action': () => {}
}

const toWorker = workerCall(new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }))

export const call: Call =
  (channel) =>
  async (...args) => {
    if (unavailable(channel)) throw new Error('This is only available in the desktop app')
    const handler = local[channel] as ((...a: unknown[]) => unknown) | undefined
    return (await (handler ? handler(...args) : toWorker(channel, args))) as never
  }

/** Handlers of events, by name. */
const listeners = new Map<string, Set<(payload: unknown) => void>>()
const on: On =
  <T>(name: string) =>
  (handler: (payload: T) => void) => {
    const set = listeners.get(name) ?? new Set()
    const listener = handler as (payload: unknown) => void
    set.add(listener)
    listeners.set(name, set)
    return () => void set.delete(listener)
  }

// Android's back button and gesture go to the window (App.tsx), which closes what is open or goes back
void App.addListener('backButton', () => {
  for (const handler of listeners.get('app:back') ?? []) handler(undefined)
})

export const api: BrainSpaceApi = buildApi(call, on)
