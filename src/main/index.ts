import { app, BrowserWindow, net, protocol } from 'electron'
import { join } from 'node:path'
import { existsSync, mkdirSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import Database from 'better-sqlite3'
import { MEDIA_SCHEME } from '../shared/api'
import { Store } from './db'
import { registerIpc } from './ipc'
import { McpController } from './mcp'
import { MediaStore } from './media'
import { Service } from './service'

let store: Store | undefined
let mcp: McpController | undefined

protocol.registerSchemesAsPrivileged([{ scheme: MEDIA_SCHEME, privileges: { standard: true, secure: true } }])

/** Serves the media folder to the UI, so card images can be shown by file name. */
function serveMedia(media: MediaStore): void {
  protocol.handle(MEDIA_SCHEME, (request) => {
    let file: string | null = null
    try {
      file = media.path(decodeURIComponent(new URL(request.url).pathname.slice(1)))
    } catch {
      // malformed escape sequence
    }
    if (!file || !existsSync(file)) return new Response(null, { status: 404 })
    return net.fetch(pathToFileURL(file).toString())
  })
}

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1040,
    height: 720,
    minWidth: 760,
    minHeight: 520,
    title: 'BrainSpace',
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

app.whenReady().then(async () => {
  const dataDir = join(app.getAppPath(), 'data')
  mkdirSync(dataDir, { recursive: true })
  const databasePath = join(dataDir, 'brainspace.db')
  const previousPath = join(app.getPath('userData'), 'brainspace.db')
  if (!existsSync(databasePath) && existsSync(previousPath)) {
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
  mcp = new McpController(service, () => {
    for (const win of BrowserWindow.getAllWindows()) win.webContents.send('data:changed')
  })
  registerIpc(service, store, media, mcp)
  if (mcp.config().enabled) await mcp.start()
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
  store?.close()
})
