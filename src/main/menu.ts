import { ApplicationMenu, type ApplicationMenuItemConfig } from 'electrobun/main'
import { menuItems, type MenuAction } from '../shared/menuItems'

export type { WindowAction } from '../shared/menuItems'

const isMac = process.platform === 'darwin'

type Item = ApplicationMenuItemConfig
const separator: Item = { type: 'separator' }
const role = (name: string): Item => ({ role: name })

/** The item of `action` in shared/menuItems.ts; mac-only and dev-only items are left out elsewhere. */
const item = (action: MenuAction, dev: boolean): Item[] => {
  const { label, accelerator, mac, dev: devOnly } = menuItems[action]
  return (mac && !isMac) || (devOnly && !dev) ? [] : [{ label, action, accelerator }]
}

/**
 * The menu bar. Clicks on items with an action reach `onAction`; the edit items (copy, paste, …) are roles the
 * system handles in the window. Application menus exist on macOS and Windows. Linux has no menu bar (Electrobun
 * does not show one there), so the window handles the menu's shortcuts itself (`shortcutAction` in
 * shared/menuItems.ts, used in App.tsx) and the rest is reachable in the window.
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
              ...item('settings', dev),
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
        ...item('addCards', dev),
        ...item('newDeck', dev),
        separator,
        ...item('importApkg', dev),
        ...item('importCsv', dev),
        separator,
        ...item('exportDeck', dev),
        ...item('exportAll', dev),
        ...item('backup', dev),
        separator,
        ...item('print', dev),
        separator,
        ...(isMac ? [role('close')] : ([...item('settings', dev), role('quit')] as Item[]))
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
        ...item('toggleSidebar', dev),
        separator,
        ...(dev ? [...item('reload', dev), ...item('devTools', dev), separator] : []),
        ...item('resetZoom', dev),
        ...item('zoomIn', dev),
        ...item('zoomOut', dev),
        separator,
        role('toggleFullScreen')
      ]
    },
    {
      label: 'Go',
      submenu: [
        ...item('allDecks', dev),
        ...item('back', dev),
        ...item('forward', dev),
        separator,
        ...item('search', dev),
        ...item('study', dev),
        ...item('talk', dev)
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
