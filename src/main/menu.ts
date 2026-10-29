import { app, BrowserWindow, Menu, type MenuItemConstructorOptions } from 'electron'
import { join } from 'node:path'
import type { MenuCommand } from '../shared/api'

const isMac = process.platform === 'darwin'

/** Forwards a menu click to the UI, which owns the current deck and view. */
const send = (command: MenuCommand) => (): void => {
  const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
  win?.webContents.send('menu', command)
}

export const iconPath = (): string => join(app.getAppPath(), 'resources/icon.png')

export function buildMenu(): void {
  // Without a packaged app bundle, macOS would show Electron's own name, icon and version here.
  app.setAboutPanelOptions({
    applicationName: app.name,
    applicationVersion: app.getVersion(),
    version: app.getVersion(),
    copyright: 'Spaced-repetition flashcards',
    credits: 'Scheduler ported from Anki and FSRS (fsrs-rs).',
    iconPath: iconPath()
  })
  // the About panel shows the dock icon on macOS
  if (isMac) app.dock?.setIcon(iconPath())

  const template: MenuItemConstructorOptions[] = [
    ...(isMac
      ? [
          {
            label: app.name,
            submenu: [
              { role: 'about' },
              { type: 'separator' },
              { role: 'services' },
              { type: 'separator' },
              { role: 'hide' },
              { role: 'hideOthers' },
              { role: 'unhide' },
              { type: 'separator' },
              { role: 'quit' }
            ]
          } satisfies MenuItemConstructorOptions
        ]
      : []),
    {
      label: 'File',
      submenu: [
        { label: 'New Card', accelerator: 'CmdOrCtrl+N', click: send('add') },
        { label: 'New Deck…', accelerator: 'CmdOrCtrl+Shift+N', click: send('newDeck') },
        { type: 'separator' },
        { label: 'Import Anki Package…', accelerator: 'CmdOrCtrl+Shift+I', click: send('importApkg') },
        { label: 'Import CSV into Current Deck…', accelerator: 'CmdOrCtrl+I', click: send('importCsv') },
        { type: 'separator' },
        { label: 'Export Current Deck as CSV…', accelerator: 'CmdOrCtrl+E', click: send('exportDeck') },
        { label: 'Export All Cards as CSV…', accelerator: 'CmdOrCtrl+Shift+E', click: send('exportAll') },
        { label: 'Back Up Database…', accelerator: 'CmdOrCtrl+Shift+B', click: send('backup') },
        { type: 'separator' },
        isMac ? { role: 'close' } : { role: 'quit' }
      ]
    },
    { role: 'editMenu' },
    {
      label: 'Go',
      submenu: [
        { label: 'Decks', accelerator: 'CmdOrCtrl+1', click: send('decks') },
        { label: 'Study', accelerator: 'CmdOrCtrl+2', click: send('study') },
        { label: 'Add', accelerator: 'CmdOrCtrl+3', click: send('add') },
        { label: 'Browse', accelerator: 'CmdOrCtrl+4', click: send('browse') },
        { label: 'Stats', accelerator: 'CmdOrCtrl+5', click: send('stats') }
      ]
    },
    {
      label: 'View',
      submenu: [
        ...(app.isPackaged
          ? []
          : ([{ role: 'reload' }, { role: 'toggleDevTools' }, { type: 'separator' }] satisfies MenuItemConstructorOptions[])),
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' }
      ]
    },
    { role: 'windowMenu' }
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}
