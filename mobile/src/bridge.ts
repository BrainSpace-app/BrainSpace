import { App } from '@capacitor/app'
import type { BrainSpaceApi, VersionInfo } from '../../src/shared/api'
import { buildApi, type Call, type On } from '../../src/renderer/src/apiChannels'
import { unavailable, workerCall } from './dispatch'
import { fileChannels } from './files'
import { convertHeic, listMedia, mediaBase, readMedia, saveImage, writeMedia } from './media'
import { pickSyncFolder, syncHost } from './syncHost'
import './mobile.css'

// `window.api` in the mobile app, in place of the desktop's bridge.ts (mobile/vite.config.ts swaps them). Decks,
// cards, studying and settings go to the database worker (worker.ts); images, links, picking and sharing files are
// handled here, as only the window can use Capacitor's plugins. What needs the desktop (the study assistant, voice
// quizzes, MCP, CSV files, PDFs) is not available.

/** Handlers of events, by name. */
const listeners = new Map<string, Set<(payload: unknown) => void>>()
const emit = (name: string, payload: unknown): void => {
  for (const handler of listeners.get(name) ?? []) handler(payload)
}

// the database is in the origin's storage (OPFS, worker.ts), which the system may clear when space runs low unless it
// is marked persistent; the images are in Capacitor's Directory.Data, which stays
void navigator.storage?.persist?.().catch(() => false)

const toWorker = workerCall(new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }), {
  // the worker reads and writes the media folder (fileHandlers.ts) and the sync's target (sync.ts) through the window
  host: { 'media:list': listMedia, 'media:read': readMedia, 'media:write': writeMedia, ...syncHost },
  onEvent: emit
})

const local: Record<string, (...args: never[]) => unknown> = {
  ...fileChannels(toWorker),
  'app:mediaBase': mediaBase,
  'app:info': async (): Promise<VersionInfo> => ({ version: (await App.getInfo()).version, commit: null }),
  // subdecks become folders in the notes folder, which the mobile app does not have
  'migration:progress': () => null,
  'app:copyText': (text: string) => navigator.clipboard.writeText(text),
  // Capacitor opens web links in the system browser
  'app:openExternal': (url: string) => {
    if (!/^(https?:|mailto:)/i.test(url)) throw new Error('Only web and mail links can be opened')
    window.open(url, '_blank')
  },
  'media:saveImage': saveImage,
  'media:convertHeic': convertHeic,
  'sync:chooseFolder': async () => {
    const folder = await pickSyncFolder()
    return folder ? toWorker('sync:inspect', [folder]) : null
  },
  // a phone has no window buttons and no menu bar; back on the start page leaves the app, as Android apps do
  'window:ownTitleBar': () => false,
  'window:isMaximized': () => false,
  'window:minimize': () => App.minimizeApp(),
  'window:toggleMaximize': () => {},
  'window:close': () => {},
  'window:action': () => {}
}

export const call: Call =
  (channel) =>
  async (...args) => {
    if (unavailable(channel)) throw new Error('This is only available in the desktop app')
    const handler = local[channel] as ((...a: unknown[]) => unknown) | undefined
    return (await (handler ? handler(...args) : toWorker(channel, args))) as never
  }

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
void App.addListener('backButton', () => emit('app:back', undefined))

export const api: BrainSpaceApi = buildApi(call, on)
