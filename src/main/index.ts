import { app, BrowserWindow } from 'electron'
import { join } from 'node:path'
import { existsSync, mkdirSync } from 'node:fs'
import Database from 'better-sqlite3'
import { Store } from './db'
import { registerIpc } from './ipc'

let store: Store | undefined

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
  registerIpc(store)
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

app.on('will-quit', () => store?.close())
