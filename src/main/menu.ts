import { ApplicationMenu, type ApplicationMenuItemConfig } from 'electrobun/main'
import type { MenuCommand } from '../shared/api'

const isMac = process.platform === 'darwin'

/** What a menu item does in the main process itself; the other items are passed to the window. */
export type WindowAction = 'reload' | 'devTools' | 'zoomIn' | 'zoomOut' | 'resetZoom'

type Item = ApplicationMenuItemConfig
const separator: Item = { type: 'separator' }
const role = (name: string): Item => ({ role: name })

const item = (label: string, action: MenuCommand | WindowAction, accelerator?: string): ApplicationMenuItemConfig => ({
  label,
  action,
  accelerator
})

/**
 * The menu bar. Clicks on items with an action reach `onAction`; the edit items (copy, paste, …) are roles the
 * system handles in the window. Application menus exist on macOS and Windows, not on Linux, where everything is
 * reachable in the window as well.
 */
export function buildMenu(dev: boolean, onAction: (action: string) => void): void {
  const menu: ApplicationMenuItemConfig[] = [
    ...(isMac
      ? [
          {
            label: 'BrainSpace',
            submenu: [
              role('about'),
              separator,
              item('Settings…', 'settings', 'CommandOrControl+,'),
              separator,
              role('hide'),
              role('hideOthers'),
              role('showAll'),
              separator,
              role('quit')
            ]
          } satisfies Item
        ]
      : ([] as Item[])),
    {
      label: 'File',
      submenu: [
        item('New Cards…', 'addCards', 'CommandOrControl+N'),
        item('New Deck…', 'newDeck', 'CommandOrControl+Shift+N'),
        separator,
        item('Import Anki Package…', 'importApkg', 'CommandOrControl+Shift+I'),
        item('Import CSV into Current Deck…', 'importCsv'),
        item('Import Deck File…', 'importDeckFile', 'CommandOrControl+O'),
        separator,
        item('Share Current Deck…', 'exportDeckFile'),
        item('Export Current Deck as CSV…', 'exportDeck', 'CommandOrControl+E'),
        item('Export All Cards as CSV…', 'exportAll', 'CommandOrControl+Shift+E'),
        item('Back Up Database…', 'backup', 'CommandOrControl+Shift+B'),
        separator,
        item('Print Current Deck as PDF…', 'print', 'CommandOrControl+P'),
        separator,
        ...(isMac ? [role('close')] : ([item('Settings…', 'settings', 'Control+,'), role('quit')] as Item[]))
      ]
    },
    {
      label: 'Edit',
      submenu: [
        role('undo'),
        role('redo'),
        separator,
        role('cut'),
        role('copy'),
        role('paste'),
        role('pasteAndMatchStyle'),
        role('delete'),
        role('selectAll')
      ]
    },
    {
      label: 'View',
      submenu: [
        item('Toggle Sidebar', 'toggleSidebar', 'CommandOrControl+\\'),
        separator,
        ...(dev ? [item('Reload', 'reload', 'CommandOrControl+R'), item('Developer Tools', 'devTools', 'CommandOrControl+Option+I'), separator] : ([] as Item[])),
        item('Actual Size', 'resetZoom', 'CommandOrControl+0'),
        item('Zoom In', 'zoomIn', 'CommandOrControl+='),
        item('Zoom Out', 'zoomOut', 'CommandOrControl+-'),
        separator,
        role('toggleFullScreen')
      ]
    },
    {
      label: 'Go',
      submenu: [
        item('All Decks', 'allDecks', 'CommandOrControl+Shift+H'),
        item('Back', 'back', 'CommandOrControl+['),
        item('Forward', 'forward', 'CommandOrControl+]'),
        separator,
        item('Search Decks & Cards', 'search', 'CommandOrControl+K'),
        item('Study Current Deck', 'study', 'CommandOrControl+Shift+S'),
        // the dialog mode listens with macOS's speech recognition
        ...(isMac ? [item('Study Current Deck by Voice', 'talk', 'CommandOrControl+Shift+D')] : ([] as Item[]))
      ]
    },
    {
      label: 'Window',
      submenu: [role('minimize'), role('zoom'), separator, role('bringAllToFront')]
    }
  ]
  ApplicationMenu.setApplicationMenu(menu)
  ApplicationMenu.on('application-menu-clicked', (event) => {
    const action = (event as { data?: { action?: string } }).data?.action
    if (action) onAction(action)
  })
}
