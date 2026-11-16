// first: importing it starts the start check for CI, and imports run in this order, before this file's own code
import { smokePreload, smokeReport, smokeTest, watchSmokeTest } from './smoke'
import Electrobun, { BrowserView, BrowserWindow, ContextMenu, Screen, Utils, type RPCSchema } from 'electrobun/main'
import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { MAX_REQUEST_TIME, type CallRequest, type CallResponse, type EventMessage } from '../shared/rpc'
import { allowedWindowAction, isWindowAction, type WindowAction } from '../shared/shortcuts'
import { SMOKE_REPORT_CHANNEL } from '../shared/smoke'
import { fromWire, toWire } from '../shared/wire'
import { ChatController } from './chat'
import { Store } from './db'
import { EXTENSION } from './deckFile'
import { DialogController } from './dialog'
import { createHandlers, type Handlers } from './handlers'
import { McpController } from './mcp'
import { MediaStore } from './media'
import { currentNotes, notesHandlers } from './notesHandlers'
import { startMediaServer } from './mediaServer'
import { buildMenu } from './menu'
import { contextMenuPick, nativeUiHandlers } from './nativeUi'
import { Service } from './service'
import { ownTitleBar, titleBarStyle } from '../shared/windowChrome'
import { maximizedWatcher, windowHandlers } from './windowControls'
import { frameTracker, readWindowState, startFrame, writeWindowState } from './windowState'

// The main process (Electrobun, running in Bun): opens the database, serves the card images, and connects
// the window to the service through RPC.

/**
 * The RPC's messages, see shared/rpc.ts. The request must not be called `call`: Electrobun's `rpc.request` is a
 * function, so `rpc.request.call` would be Function.prototype.call.
 */
export type BrainSpaceRPC = {
  bun: RPCSchema<{ requests: { invoke: { params: CallRequest; response: CallResponse } }; messages: {} }>
  webview: RPCSchema<{ requests: {}; messages: { event: EventMessage } }>
}

/** The folder the app keeps its data in, where Electron versions of BrainSpace kept it too. */
function appDataDirectory(): string {
  if (process.platform === 'darwin') return join(homedir(), 'Library', 'Application Support')
  if (process.platform === 'win32') return process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming')
  return process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config')
}

/**
 * Where the database and the images are kept: BRAINSPACE_DATA_DIR if set (`pnpm dev` sets it to the project's
 * data/ folder), else the system's folder for app data, e.g. ~/Library/Application Support/BrainSpace.
 */
const dataDir = process.env.BRAINSPACE_DATA_DIR || join(appDataDirectory(), 'BrainSpace')
mkdirSync(dataDir, { recursive: true })

const databasePath = join(dataDir, 'brainspace.db')
const store = new Store(databasePath)
const media = new MediaStore(join(dataDir, 'media'))
const service = new Service(store)
// while developing (BRAINSPACE_DATA_DIR), notes stay in the data folder instead of Documents
const notesFolder = process.env.BRAINSPACE_DATA_DIR ? join(dataDir, 'notes') : join(Utils.paths.documents, 'BrainSpace Notes')
const mediaServer = await startMediaServer(media, (path) => currentNotes(service, notesFolder).absolute(path))
// fit the scheduling to how the user remembers, once startup is done and again as answers come in
// (it does nothing until enough did)
const personalize = (): void => void service.personalize().catch((error: unknown) => console.error('fitting FSRS failed', error))
setTimeout(personalize, 2 * 60_000)
setInterval(personalize, 30 * 60_000)

let win: BrowserWindow<ReturnType<typeof BrowserView.defineRPC<BrainSpaceRPC>>> | null = null
const emit = (name: string, payload?: unknown): void => {
  win?.webview.rpc?.send.event({ name, payload: toWire(payload) })
}

// tell the window when an AI assistant changed something through MCP, so it reloads
const mcp = new McpController(service, media, () => emit('data:changed'))
const voice = new DialogController(service, media)
// the study assistant runs the user's own Claude Code through the Agent SDK, loaded when first used
const chat = new ChatController({
  store,
  service,
  media,
  loadSdk: () => import('@anthropic-ai/claude-agent-sdk/core'),
  emit: (event) => emit('chat:event', event),
  changed: () => emit('data:changed'),
  workDir: join(dataDir, 'assistant'),
  readNote: (path) => currentNotes(service, notesFolder).read(path)
})

// a deck file opened in Finder (double-click, Open With, dropped on the Dock icon) arrives as a file:// URL, maybe
// before the window has loaded; the window takes it when told, or when it loads
let openedFile: string | null = null
Electrobun.events.on('open-url', (e: { data: { url: string } }) => {
  const url = new URL(e.data.url)
  if (url.protocol !== 'file:' || !url.pathname.endsWith(`.${EXTENSION}`)) return
  openedFile = fileURLToPath(url)
  emit('deckFile:opened')
})
const takeOpenedFile = (): string | null => {
  const path = openedFile
  openedFile = null
  return path
}

const handlers: Handlers = {
  ...createHandlers({ service, store, media, mcp, voice, chat, mediaBase: mediaServer.base, takeOpenedFile }, emit),
  ...notesHandlers(service, notesFolder),
  // the buttons of the app's own title bar (Linux)
  ...windowHandlers(() => win, process.platform),
  // the system's menus and alerts (macOS, Windows)
  ...nativeUiHandlers({ showContextMenu: ContextMenu.showContextMenu, showMessageBox: Utils.showMessageBox }, process.platform)
}
ContextMenu.on('context-menu-clicked', (event) => {
  const pick = contextMenuPick((event as { data?: { action?: unknown } }).data?.action)
  if (pick) emit('contextMenu:picked', pick)
})
// the window's answer to the start check
if (smokeTest) handlers[SMOKE_REPORT_CHANNEL] = smokeReport

const rpc = BrowserView.defineRPC<BrainSpaceRPC>({
  maxRequestTime: MAX_REQUEST_TIME,
  handlers: {
    requests: {
      invoke: async ({ channel, args }: CallRequest): Promise<CallResponse> => {
        const handler = handlers[channel]
        if (!handler) return { ok: false, error: `Unknown request ${channel}` }
        try {
          const value = await (handler as (...a: unknown[]) => unknown)(...(fromWire(args) as unknown[]))
          return { ok: true, value: toWire(value) }
        } catch (e) {
          return { ok: false, error: e instanceof Error ? e.message : String(e) }
        }
      }
    },
    messages: {}
  }
})

const dev = !Electrobun.BuildConfig.getSync().isPackaged

// the window opens where and how it was closed
const windowStateFile = join(dataDir, 'window.json')
const savedWindow = readWindowState(windowStateFile)

win = new BrowserWindow({
  title: 'BrainSpace',
  frame: startFrame(savedWindow, Screen.getAllDisplays().map((display) => display.workArea)),
  // shown once the page has drawn (`reveal` below): an empty webview is white, which flashes in dark mode
  hidden: true,
  // the Vite dev server while developing (scripts/dev.mjs), else the built window
  url: process.env.BRAINSPACE_RENDERER_URL || 'views://mainview/index.html',
  // on Linux without GTK's title bar: the app's top bar is the title bar (shared/windowChrome.ts)
  titleBarStyle: titleBarStyle(process.platform),
  preload: smokeTest ? smokePreload : null,
  rpc
})
if (smokeTest) watchSmokeTest(win.webview, databasePath)

let revealed = false
const reveal = (): void => {
  if (revealed || !win) return
  revealed = true
  if (savedWindow?.maximized) win.maximize()
  win.show()
}
// the window says when it has drawn its first frame (App.tsx); if it never does, it is shown as it is
handlers['window:ready'] = reveal
setTimeout(reveal, 3000)

const windowState = frameTracker(() => (revealed ? win : null), (state) => writeWindowState(windowStateFile, state), savedWindow)
win.on('resize', windowState.changed)
win.on('move', windowState.changed)
// before the window is gone: after that it has no frame to read
win.on('close', windowState.flush)
// only the app's own window buttons (Linux) show the maximized state
if (ownTitleBar(process.platform)) win.on('resize', maximizedWatcher(() => win, emit))

const zoomSteps = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2]
const zoom = (by: -1 | 0 | 1): void => {
  const view = win?.webview
  if (!view) return
  const now = view.getPageZoom()
  const at = zoomSteps.findIndex((z) => z >= now - 0.001)
  view.setPageZoom(by === 0 ? 1 : zoomSteps[Math.min(Math.max((at < 0 ? 5 : at) + by, 0), zoomSteps.length - 1)])
}
const windowActions: Record<WindowAction, () => void> = {
  reload: () => win?.webview.executeJavascript('location.reload()'),
  devTools: () => win?.webview.toggleDevTools(),
  zoomIn: () => zoom(1),
  zoomOut: () => zoom(-1),
  resetZoom: () => zoom(0),
  // Ctrl+Q on Linux; the before-quit handlers close the database and the chats as with any other quit
  quit: () => void Utils.quit(),
  // Ctrl+W on Linux, as the window's close button: the last window closing quits the app
  close: () => win?.close(),
  // F11 off the Mac; macOS has the menu's Toggle Full Screen (⌃⌘F)
  fullScreen: () => win?.setFullScreen(!win.isFullScreen())
}
buildMenu(dev, (action) => {
  if (isWindowAction(action)) windowActions[action]()
  // the window knows the open deck and page
  else emit('menu', action)
})
// the same from the window's own shortcuts, on Linux, which has no application menu
handlers['window:action'] = (action: WindowAction) => {
  if (allowedWindowAction(action, dev)) windowActions[action]()
}

if (mcp.config().enabled) await mcp.start()

Electrobun.events.on('before-quit', () => {
  windowState.flush()
  chat.closeAll()
  void mcp.stop()
  void mediaServer.close()
  voice.stopListening()
  voice.stopSaying()
  store.close()
})
