import { app, BrowserWindow, net, protocol } from 'electron'
import { join } from 'node:path'
import { existsSync, mkdirSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import Database from 'better-sqlite3'
import { MEDIA_SCHEME } from '../shared/api'
import { Store } from './db'
import { registerIpc } from './ipc'
import { DialogController } from './dialog'
import { McpController } from './mcp'
import { buildMenu, iconPath } from './menu'
import { MediaStore } from './media'
import { Service } from './service'

let store: Store | undefined
let mcp: McpController | undefined
let dialog: DialogController | undefined

protocol.registerSchemesAsPrivileged([{ scheme: MEDIA_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }])

/** Serves the media folder to the UI, so card images can be shown by file name. */
function serveMedia(media: MediaStore): void {
  protocol.handle(MEDIA_SCHEME, async (request) => {
    let file: string | null = null
    try {
      file = media.path(decodeURIComponent(new URL(request.url).pathname.slice(1)))
    } catch {
      // malformed escape sequence
    }
    if (!file || !existsSync(file)) return new Response(null, { status: 404 })
    // readable by the page's own scripts too, e.g. to scale images down for printing
    const res = await net.fetch(pathToFileURL(file).toString())
    return new Response(res.body, { headers: { 'Content-Type': res.headers.get('Content-Type') ?? '', 'Access-Control-Allow-Origin': '*' } })
  })
}

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1040,
    height: 720,
    minWidth: 760,
    minHeight: 520,
    title: 'BrainSpace',
    icon: iconPath(),
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    webPreferences: { preload: join(__dirname, '../preload/index.js') }
  })
  // the app is a single page; never navigate away from it (e.g. to a dropped file)
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  if (process.env.ELECTRON_RENDERER_URL) {
    win.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

/**
 * Where the database and the images are kept. Run from the project (pnpm dev / start), that is the
 * project's data/ folder; the packaged app cannot write inside its bundle and uses
 * ~/Library/Application Support/BrainSpace. BRAINSPACE_DATA_DIR overrides both.
 */
const dataDirectory = (): string =>
  process.env.BRAINSPACE_DATA_DIR || (app.isPackaged ? app.getPath('userData') : join(app.getAppPath(), 'data'))

app.whenReady().then(async () => {
  const dataDir = dataDirectory()
  mkdirSync(dataDir, { recursive: true })
  const databasePath = join(dataDir, 'brainspace.db')
  const previousPath = join(app.getPath('userData'), 'brainspace.db')
  if (!existsSync(databasePath) && previousPath !== databasePath && existsSync(previousPath)) {
    // SQLite backup includes committed WAL changes, even if another connection is open.
    const previous = new Database(previousPath, { readonly: true, fileMustExist: true })
    try {
      await previous.backup(databasePath)
    } finally {
      previous.close()
    }
  }
  store = new Store(databasePath)
  const media = new MediaStore(join(dataDir, 'media'))
  serveMedia(media)
  const service = new Service(store)
  // tell the windows when an AI assistant changed something through MCP, so they reload
  mcp = new McpController(service, media, () => {
    for (const win of BrowserWindow.getAllWindows()) win.webContents.send('data:changed')
  })
  dialog = new DialogController(service, media)
  registerIpc(service, store, media, mcp, dialog)
  if (mcp.config().enabled) await mcp.start()
  buildMenu()
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

app.on('will-quit', () => {
  void mcp?.stop()
  dialog?.stopListening()
  dialog?.stopSaying()
  store?.close()
})
