// first: importing it starts the start check for CI, and imports run in this order, before this file's own code
import { smokePreload, smokeReport, smokeTest, watchSmokeTest } from './smoke'
import Electrobun, { BrowserView, BrowserWindow, Updater, Utils, type RPCSchema } from 'electrobun/main'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, hostname, platform } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { MAX_REQUEST_TIME, type CallRequest, type CallResponse, type EventMessage } from '../shared/rpc'
import { PLUGIN_EVENTS } from '../shared/plugins'
import { allowedWindowAction, isWindowAction, type WindowAction } from '../shared/shortcuts'
import { SMOKE_REPORT_CHANNEL } from '../shared/smoke'
import type { ExternalChange } from '../shared/api'
import { fromWire, toWire } from '../shared/wire'
import { Store } from './db'
import { EXTENSION } from './deckFile'
import { SPACE_EXTENSION } from '../shared/spaceFile'
import { ankiImporter, createHandlers, type Handlers } from './handlers'
import { importFromStream, importIntoFolder } from './importInto'
import { InternalMcp, McpController } from './mcp'
import { MediaStore } from './media'
import { hidingMessageContents } from './messageLogs'
import type { NotesAccess } from './mcpSpaces'
import type { DataAccess } from './mcpData'
import { scrubBackup } from './sync'
import { DiskLibrary } from './library'
import { currentNotes, notesHandlers } from './notesHandlers'
import { moveToTrash } from './trash'
import type { SubdeckMigrationProgress } from '../shared/api'
import { PACKAGED_WINDOW_URL, startMediaServer } from './mediaServer'
import { webAddressOfNewWindow } from './newWindows'
import { PluginManager } from './pluginManager'
import type { McpEndpoint } from './pluginHostApi'
import { buildMenu, setMenuPlugins, setMenuSpaces } from './menu'
import { parsePluginMenuAction, pluginMenu } from './pluginMenu'
import type { MenuSpace } from '../shared/menuSpaces'
import { appleCalendarHandlers } from './appleCalendarHandlers'
import { Service } from './service'
import { systemSecrets } from './secrets'
import { SyncController } from './sync'
import { quitAfterShutdown } from './shutdown'
import { SYNC_TARGET_POINT } from './pluginSync'
import { joinLinkOf } from '../shared/sharedSpaces'
import { EmbeddingCache } from './embeddings'
import { GraphMethods } from './graphMethods'
import { watchOutsideChanges } from './outsideChanges'
import { ownTitleBar, titleBarStyle } from '../shared/windowChrome'
import { maximizedWatcher, windowHandlers } from './windowControls'
import { remindIfDue } from './reminders'

console.error = hidingMessageContents(console.error.bind(console))

// The main process (Electrobun, running in Bun): opens the database, serves the card images and the plug-ins' files, and
// connects the window to the service through RPC.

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
// fit the scheduling to how the user remembers, once startup is done and again as answers come in
// (it does nothing until enough did)
const personalize = (): void => void service.personalize().catch((error: unknown) => console.error('fitting FSRS failed', error))
setTimeout(personalize, 2 * 60_000)
setInterval(personalize, 30 * 60_000)

let win: BrowserWindow<ReturnType<typeof BrowserView.defineRPC<BrainSpaceRPC>>> | null = null
const emit = (name: string, payload?: unknown): void => {
  win?.webview.rpc?.send.event({ name, payload: toWire(payload) })
}

// the application menu lists the menu items of the plug-ins that work: it is built again when they change
let refreshMenu = (): void => {}

// plug-ins (specs/plugins.md): installed into <data dir>/plugins, checked each time they load, and the app's hooks while on
const plugins = new PluginManager({
  pluginsDir: join(dataDir, 'plugins'),
  dataDir,
  mediaDir: media.dir,
  handlers: () => handlers,
  emit: (name, payload) => {
    emit(name, payload)
    if (name === PLUGIN_EVENTS.changed) refreshMenu()
  },
  mcpEndpoint: (): Promise<McpEndpoint | null> => internalMcp.endpoint(),
  runtime: process.execPath,
  secrets: systemSecrets('BrainSpace plug-ins'),
  appVersion: async () => (process.env.BRAINSPACE_PROJECT_DIR ? null : (await Updater.getLocalInfo()).version)
})
service.offeredCardTypes = () => plugins.liveCardTypes()
// the window's imports of Anki packages and the MCP server's take turns
const importAnki = ankiImporter(store, media, emit)
const windowUrl = process.env.BRAINSPACE_RENDERER_URL || PACKAGED_WINDOW_URL
const mediaServer = await startMediaServer(
  media,
  (path) => currentNotes(service, notesFolder).absolute(path),
  plugins,
  (folder, name, body) => currentNotes(service, notesFolder).saveStream(folder, name, body),
  (name, into, body) => importFromStream({ name, into, body, service, media, notes: currentNotes(service, notesFolder), importAnki }),
  windowUrl
)
// the card graph's ways to compare cards: words, and the methods of plug-ins that are on
const graphMethods = new GraphMethods(join(dataDir, 'plugins'), new EmbeddingCache(join(dataDir, 'embeddings.db')), {}, (id): boolean => plugins.isUsable(id), () => currentNotes(service, notesFolder))
// embeddings of cards deleted and plug-ins removed since the last run; after the window is up, as it scans all cards
setTimeout(() => graphMethods.prune(service), 10_000)

// tell the window when an AI assistant changed something through MCP, so it reloads and says what changed
const onMcpChange = (change: ExternalChange): void => {
  emit('data:changed')
  emit('mcp:changed', change)
  // a deck it made below another one becomes a folder at once
  void settleSubdecks()
}
// the database changed in another connection (a second BrainSpace serving the MCP tools, a script): the window
// reloads, as its own changes and MCP's tell it themselves
const stopWatchingOutside = watchOutsideChanges(store, () => emit('data:changed'))

// what the window tells of the blocks that plug-ins offer for a space, for the MCP tool that lists them
let pluginBlocks: { pluginId: string; id: string; title: string }[] = []
// and of what the window shows now
let currentView: { kind: string; deckId?: number | null; path?: string } | null = null
const notesAccess: NotesAccess = { notes: () => currentNotes(service, notesFolder), trash: (path) => Utils.moveToTrash(path), pluginBlocks: () => pluginBlocks, currentView: () => currentView }
const dataAccess: DataAccess = {
  importAnki,
  sync: { status: () => sync.status(), now: () => sync.now() },
  plugins: { list: () => plugins.list(), setEnabled: (id, on) => plugins.setEnabled(id, on) },
  appVersion: async () => {
    try {
      return (await Updater.getLocalInfo()).version
    } catch {
      return ''
    }
  },
  backup: async (path) => {
    await store.backup(path)
    // without the sync's secrets and state: a restored copy sets sync up anew
    scrubBackup(path)
  }
}
const mcp = new McpController(service, media, onMcpChange, plugins.tools, notesAccess, dataAccess)
const internalMcp = new InternalMcp(service, media, onMcpChange, plugins.tools, notesAccess, dataAccess)

// sync across devices through a folder or a WebDAV server, when set up in Settings
const trash = (file: string): Promise<string | null> => moveToTrash(file, (f) => Utils.moveToTrash(f))
const library = new DiskLibrary({ service, notes: () => currentNotes(service, notesFolder), trash })
const sync = new SyncController({
  library,
  trash,
  store,
  service,
  media,
  backupDir: join(dataDir, 'backups'),
  secrets: systemSecrets(),
  pluginTargets: {
    describe: (pluginId, targetId) => plugins.describeSyncTarget(pluginId, targetId),
    call: (pluginId, targetId, op, args) => plugins.callPlugin(pluginId, SYNC_TARGET_POINT, targetId, op, args)
  },
  emit: (status) => emit('sync:status', status),
  onPresence: (presence) => emit('sync:presence', presence),
  onSharedSpaces: (spaces) => emit('sharedSpaces:changed', spaces),
  onSpaceActivity: (space) => emit('spaceActivity:changed', space),
  onLiveNote: (session) => emit('sharedSpaces:liveChanged', session),
  changed: (change) => {
    emit('data:changed', change)
    if (!change || change.cards) void settleSubdecks()
  },
  // a sync server's sign-in page, in a window of its own: sandboxed, so the page cannot reach the app
  openLogin: (url, onClosed) => {
    const login = new BrowserWindow({ title: 'Sign in to BrainSpace sync', url, frame: { width: 480, height: 700 }, titleBarStyle: 'default', sandbox: true })
    let open = true
    login.on('close', () => {
      open = false
      onClosed()
    })
    return () => {
      if (open) login.close()
      open = false
    }
  },
  openExternal: (url) => void Utils.openExternal(url),
  showApp: () => win?.activate(),
  // a readable name for this device in the server's list of sign-ins
  deviceName: () => hostname() || platform()
})

// a deck file opened in Finder (double-click, Open With, dropped on the Dock icon) arrives as a file:// URL, maybe
// before the window has loaded; the window takes it when told, or when it loads
let openedFile: string | null = null
let openedLink: string | null = null
Electrobun.events.on('open-url', (e: { data: { url: string } }) => {
  const link = joinLinkOf(e.data.url)
  if (link) {
    openedLink = link
    emit('sharedSpaces:linkOpened')
    return
  }
  const url = new URL(e.data.url)
  if (url.protocol !== 'file:' || !(url.pathname.endsWith(`.${EXTENSION}`) || url.pathname.endsWith(`.${SPACE_EXTENSION}`))) return
  openedFile = fileURLToPath(url)
  emit('deckFile:opened')
})
const takeOpenedFile = (): string | null => {
  const path = openedFile
  openedFile = null
  return path
}
const takeOpenedLink = (): string | null => {
  const link = openedLink
  openedLink = null
  return link
}

// TODO(remove after v0.4): with Service.foldersFromSubdecks. How far the move from subdecks to folders is, for a
// window that opens while it runs; null when there is none.
let subdeckMigration: SubdeckMigrationProgress | null = null
let migrating: Promise<void> | null = null
let backedUp = false
/** Runs the move once at a time, and when asked again while it runs, waits for that run. */
const migrateSubdecks = (): Promise<void> => (migrating ??= runMigration().finally(() => void (migrating = null)))
/** After anything that can have made a subdeck (an import, a deck file, a synced change, an assistant): back to folders. */
const settleSubdecks = async (): Promise<void> => {
  if (service.hasSubdecks()) await migrateSubdecks()
}
const runMigration = async (): Promise<void> => {
  const report = (progress: SubdeckMigrationProgress): void => {
    subdeckMigration = progress.phase === 'done' ? null : progress
    emit('migration:progress', progress)
  }
  try {
    report({ phase: 'folders', done: 0, total: 0 })
    if (!backedUp) {
      mkdirSync(join(dataDir, 'backups'), { recursive: true })
      const copy = join(dataDir, 'backups', `brainspace-before-folders-${Date.now()}.db`)
      await store.backup(copy)
      scrubBackup(copy)
      backedUp = true
    }
    const converted = await service.foldersFromSubdecks(currentNotes(service, notesFolder), report)
    console.log(`turned ${converted} decks with subdecks into folders`)
  } catch (error) {
    console.error('turning subdecks into folders failed', error)
    report({ phase: 'done', done: 0, total: 0 })
  }
  emit('data:changed')
}

const handlers: Handlers = {
  'migration:progress': () => subdeckMigration,
  ...createHandlers({ service, store, media, mcp, hooks: plugins, plugins, sync, graphMethods, mediaBase: mediaServer.base, takeOpenedFile, takeOpenedLink, importAnki, importInto: (path, into) => importIntoFolder({ path, into, service, media, notes: currentNotes(service, notesFolder), importAnki }) }, emit),
  ...appleCalendarHandlers(service),
  ...notesHandlers(service, notesFolder, { media, importAnki, changed: () => emit('data:changed', undefined), annotated: () => sync.libraryTouched() }),
  // the buttons of the app's own title bar (Linux)
  ...windowHandlers(() => win, process.platform)
}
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
          if (channel !== 'migration:progress') await settleSubdecks()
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
// set by `pnpm dev` (scripts/dev.mjs): left behind when the app quits, so the script can tell a closed window from a rebuild
const devQuitFile = dev ? process.env.BRAINSPACE_DEV_QUIT_FILE : undefined
if (devQuitFile) rmSync(devQuitFile, { force: true })

win = new BrowserWindow({
  title: 'BrainSpace',
  frame: { width: 1040, height: 720 },
  // the Vite dev server while developing (scripts/dev.mjs), else the built window
  url: windowUrl,
  // on Linux without GTK's title bar: the app's top bar is the title bar (shared/windowChrome.ts)
  titleBarStyle: titleBarStyle(process.platform),
  preload: smokeTest ? smokePreload : null,
  rpc
})
Electrobun.events.on(`new-window-open-${win.webview.id}`, (e: { data: { detail: unknown } }) => {
  const url = webAddressOfNewWindow(e.data.detail)
  if (url) Utils.openExternal(url)
})
if (smokeTest) watchSmokeTest(win.webview, databasePath, () => plugins.list())
if (service.hasSubdecks()) void migrateSubdecks()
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
  // Ctrl+Q on Linux; the before-quit handlers close the database and stop the plug-ins as with any other quit
  quit: () => void Utils.quit(),
  // Ctrl+W on Linux, as the window's close button: the last window closing quits the app
  close: () => win?.close(),
  // F11 off the Mac; macOS has the menu's Toggle Full Screen (⌃⌘F)
  fullScreen: () => win?.setFullScreen(!win.isFullScreen())
}
buildMenu(dev, (action) => {
  const pluginItem = parsePluginMenuAction(action)
  if (isWindowAction(action)) windowActions[action]()
  else if (pluginItem) emit(PLUGIN_EVENTS.menuItem, pluginItem)
  // the window knows the open deck and page
  else emit('menu', action)
})
// the native menu is only set again when what it shows changed
let shownMenu = ''
refreshMenu = (): void => {
  const infos = plugins.list()
  const shown = JSON.stringify(pluginMenu(infos))
  if (shown === shownMenu) return
  shownMenu = shown
  setMenuPlugins(infos)
}
refreshMenu()
// the same from the window's own shortcuts, on Linux, which has no application menu
handlers['app:currentView'] = (view: typeof currentView) => {
  currentView = view && typeof view.kind === 'string' ? { kind: view.kind, ...(typeof view.deckId === 'number' || view.deckId === null ? { deckId: view.deckId } : {}), ...(typeof view.path === 'string' ? { path: view.path } : {}) } : null
}
handlers['app:pluginBlocks'] = (list: typeof pluginBlocks) => {
  pluginBlocks = Array.isArray(list) ? list.map((b) => ({ pluginId: String(b.pluginId), id: String(b.id), title: String(b.title) })) : []
}
handlers['app:menuSpaces'] = (list: MenuSpace[]) => setMenuSpaces(Array.isArray(list) ? list : [])
handlers['window:action'] = (action: WindowAction) => {
  if (allowedWindowAction(action, dev)) windowActions[action]()
}

// never waited for and never throws: the app starts without a plug-in that is slow or fails
void plugins.start()
// a plug-in whose files change (a rebuild while developing it) is loaded again, without uninstalling it
plugins.watch()

const remind = (): void => {
  try {
    remindIfDue({
      settings: () => service.settings(),
      setSetting: (key, value) => service.setSetting(key, value),
      decks: () => service.decks(),
      notify: (text) => void Utils.showNotification(text)
    })
  } catch (error) {
    console.error('study reminder failed', error)
  }
}
if (!smokeTest) {
  remind()
  setInterval(remind, 60_000)
}
Utils.onNotificationClick(() => win?.activate())

if (mcp.config().enabled) await mcp.start()
if (!smokeTest) void library.detectCloud().finally(() => sync.start())

const shutDown = async (): Promise<void> => {
  if (devQuitFile) writeFileSync(devQuitFile, '')
  plugins.stop()
  graphMethods.stop()
  stopWatchingOutside()
  await Promise.allSettled([sync.stop(), mcp.stop(), internalMcp.stop(), mediaServer.close()])
}
Electrobun.events.on('before-quit', quitAfterShutdown(shutDown, () => {
  store.close()
  Utils.quit(Number(process.exitCode ?? 0))
}))
