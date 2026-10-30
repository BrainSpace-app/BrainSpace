import { app, BrowserWindow, Menu, type MenuItemConstructorOptions } from 'electron'
import { join } from 'node:path'
import type { MenuCommand } from '../shared/api'

const isMac = process.platform === 'darwin'

/** Forwards a menu click to the UI, which knows the open deck and page. */
const send = (command: MenuCommand) => (): void => {
  const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
  win?.webContents.send('menu', command)
}

const item = (label: string, command: MenuCommand, accelerator?: string): MenuItemConstructorOptions => ({
  label,
  accelerator,
  click: send(command)
})

/** The app icon; inside the packaged app it is part of the bundle as well. */
export const iconPath = (): string => join(app.getAppPath(), 'resources/icon.png')

/** The menu bar, and the About window's contents. */
export function buildMenu(): void {
  app.setAboutPanelOptions({
    applicationName: app.name,
    applicationVersion: app.getVersion(),
    version: app.getVersion(),
    copyright: 'Spaced-repetition flashcards',
    credits: 'Scheduler ported from Anki and FSRS (fsrs-rs).',
    iconPath: iconPath()
  })
  // run from the project, macOS would show Electron's own icon in the Dock and the About window
  if (isMac && !app.isPackaged) app.dock?.setIcon(iconPath())

  const template: MenuItemConstructorOptions[] = [
    ...(isMac
      ? [
          {
            label: app.name,
            submenu: [
              { role: 'about' },
              { type: 'separator' },
              item('Settings…', 'settings', 'CmdOrCtrl+,'),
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
        item('New Cards…', 'addCards', 'CmdOrCtrl+N'),
        item('New Deck…', 'newDeck', 'CmdOrCtrl+Shift+N'),
        { type: 'separator' },
        item('Import Anki Package…', 'importApkg', 'CmdOrCtrl+Shift+I'),
        item('Import CSV into Current Deck…', 'importCsv'),
        { type: 'separator' },
        item('Export Current Deck as CSV…', 'exportDeck', 'CmdOrCtrl+E'),
        item('Export All Cards as CSV…', 'exportAll', 'CmdOrCtrl+Shift+E'),
        item('Back Up Database…', 'backup', 'CmdOrCtrl+Shift+B'),
        { type: 'separator' },
        item('Print Current Deck as PDF…', 'print', 'CmdOrCtrl+P'),
        { type: 'separator' },
        ...((isMac ? [{ role: 'close' }] : [item('Settings…', 'settings', 'Ctrl+,'), { role: 'quit' }]) as MenuItemConstructorOptions[])
      ]
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        item('Toggle Sidebar', 'toggleSidebar', 'CmdOrCtrl+\\'),
        { type: 'separator' },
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
    {
      label: 'Go',
      submenu: [
        item('All Decks', 'allDecks', 'CmdOrCtrl+Shift+H'),
        item('Back', 'back', 'CmdOrCtrl+['),
        item('Forward', 'forward', 'CmdOrCtrl+]'),
        { type: 'separator' },
        item('Search Decks & Cards', 'search', 'CmdOrCtrl+K'),
        item('Study Current Deck', 'study', 'CmdOrCtrl+Shift+S'),
        // the dialog mode listens with macOS's speech recognition
        ...(isMac ? [item('Study Current Deck by Voice', 'talk', 'CmdOrCtrl+Shift+D')] : [])
      ]
    },
    { role: 'windowMenu' }
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}
