import { ApplicationMenu, type ApplicationMenuItemConfig } from 'electrobun/main'
import type { MenuCommand } from '../shared/api'
import { roleShortcut, SHORTCUTS, type WindowAction } from '../shared/shortcuts'

const isMac = process.platform === 'darwin'

type Item = ApplicationMenuItemConfig
const separator: Item = { type: 'separator' }
const role = (name: string): Item => {
  const accelerator = roleShortcut(name, process.platform)
  return accelerator ? { role: name, accelerator } : { role: name }
}

const item = (label: string, action: MenuCommand | WindowAction): ApplicationMenuItemConfig => ({
  label,
  action,
  accelerator: SHORTCUTS[action]
})

/**
 * The menu bar. Clicks on items with an action reach `onAction`; the edit items (copy, paste, …) are roles the
 * system handles in the window. Application menus exist on macOS and Windows, not on Linux: there the window
 * catches the shortcuts itself, and everything is reachable in the window as well.
 */
export function buildMenu(dev: boolean, onAction: (action: string) => void): void {
  if (process.platform === 'linux') return
  const menu: ApplicationMenuItemConfig[] = [
    ...(isMac
      ? [
          {
            label: 'BrainSpace',
            submenu: [
              role('about'),
              separator,
              item('Settings…', 'settings'),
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
        item('New Cards…', 'addCards'),
        item('New Deck…', 'newDeck'),
        separator,
        item('Import Anki Package…', 'importApkg'),
        item('Import CSV into Current Deck…', 'importCsv'),
        item('Import Deck File…', 'importDeckFile'),
        separator,
        item('Share Current Deck…', 'shareDeck'),
        item('Export Current Deck…', 'exportDeckFile'),
        item('Export Current Deck as CSV…', 'exportDeck'),
        item('Export All Cards as CSV…', 'exportAll'),
        item('Back Up Database…', 'backup'),
        separator,
        item('Print Current Deck as PDF…', 'print'),
        separator,
        ...(isMac ? [role('close')] : ([item('Settings…', 'settings'), role('quit')] as Item[]))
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
        item('Toggle Sidebar', 'toggleSidebar'),
        separator,
        ...(dev ? [item('Reload', 'reload'), item('Developer Tools', 'devTools'), separator] : ([] as Item[])),
        item('Actual Size', 'resetZoom'),
        item('Zoom In', 'zoomIn'),
        item('Zoom Out', 'zoomOut'),
        separator,
        role('toggleFullScreen')
      ]
    },
    {
      label: 'Go',
      submenu: [
        item('All Decks', 'allDecks'),
        item('Back', 'back'),
        item('Forward', 'forward'),
        separator,
        item('Search Decks & Cards', 'search'),
        item('Study Current Deck', 'study'),
        // the dialog mode listens with macOS's speech recognition
        ...(isMac ? [item('Study Current Deck by Voice', 'talk')] : ([] as Item[]))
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
