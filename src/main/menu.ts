import { spaceMenu, type MenuSpace, type SpaceMenuItem } from '../shared/menuSpaces'
import { ApplicationMenu, type ApplicationMenuItemConfig } from 'electrobun/main'
import type { MenuCommand } from '../shared/api'
import { pluginMenu } from './pluginMenu'
import type { PluginInfo } from '../shared/plugins'
import { MENU_LABELS, roleShortcut, shortcutFor, type WindowAction } from '../shared/shortcuts'

const isMac = process.platform === 'darwin'

type Item = ApplicationMenuItemConfig
const separator: Item = { type: 'separator' }
const role = (name: string): Item => {
  const accelerator = roleShortcut(name, process.platform)
  return accelerator ? { role: name, accelerator } : { role: name }
}

// the names and shortcuts are shared with the help's list of shortcuts
const item = (action: MenuCommand | WindowAction): ApplicationMenuItemConfig => ({
  label: MENU_LABELS[action],
  action,
  accelerator: shortcutFor(action, isMac)
})

/** The action of a space's item in the Spaces menu; the window opens the space. */
export const SPACE_ACTION = 'space:'

let built: boolean | null = null
let spaces: MenuSpace[] = []
let plugins: readonly PluginInfo[] = []

/**
 * The menu bar. Clicks on items with an action reach `onAction`; the edit items (copy, paste, …) are roles the
 * system handles in the window. Application menus exist on macOS and Windows, not on Linux: there the window
 * catches the shortcuts itself, and everything is reachable in the window as well.
 */
export function buildMenu(dev: boolean, onAction: (action: string) => void): void {
  if (process.platform === 'linux') return
  built = dev
  setMenu()
  ApplicationMenu.on('application-menu-clicked', (event) => {
    const action = (event as { data?: { action?: string } }).data?.action
    if (action) onAction(action)
  })
}

/** Shows the spaces in the Spaces menu: the favorites, then all, by the folders they are in. */
export function setMenuSpaces(list: readonly MenuSpace[]): void {
  spaces = list.slice(0, 300).map((s) => ({ path: String(s.path), name: String(s.name), favorite: s.favorite === true }))
  if (built !== null && process.platform !== 'linux') setMenu()
}

/** Shows the Plug-ins menu of the plug-ins that are working; called again when they change. */
export function setMenuPlugins(list: readonly PluginInfo[]): void {
  plugins = list
  if (built !== null && process.platform !== 'linux') setMenu()
}

const toItem = (entry: SpaceMenuItem): Item =>
  'submenu' in entry ? { label: entry.label, submenu: entry.submenu.map(toItem) } : { label: entry.label, action: `${SPACE_ACTION}${entry.path}` }

/** What follows "All Spaces": the favorites, then the spaces by the folders above them. */
function spaceItems(): Item[] {
  const { favorites, others } = spaceMenu(spaces)
  return [...(favorites.length ? [separator, ...favorites.map(toItem)] : []), ...(others.length ? [separator, ...others.map(toItem)] : [])]
}

function setMenu(): void {
  const dev = built === true
  const pluginsMenu = pluginMenu(plugins)
  const menu: ApplicationMenuItemConfig[] = [
    ...(isMac
      ? [
          {
            label: 'BrainSpace',
            submenu: [
              role('about'),
              separator,
              item('settings'),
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
        item('addCards'),
        item('newDeck'),
        separator,
        item('importApkg'),
        item('importCsv'),
        item('importDeckFile'),
        separator,
        item('shareDeck'),
        item('exportDeckFile'),
        item('exportDeck'),
        item('exportAll'),
        item('backup'),
        separator,
        item('print'),
        separator,
        ...(isMac ? [role('close')] : ([item('settings'), role('quit')] as Item[]))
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
        item('toggleSidebar'),
        separator,
        ...(dev ? [item('reload'), item('devTools'), separator] : ([] as Item[])),
        item('resetZoom'),
        item('zoomIn'),
        item('zoomOut'),
        separator,
        role('toggleFullScreen')
      ]
    },
    {
      label: 'Go',
      submenu: [
        item('allDecks'),
        item('back'),
        item('forward'),
        separator,
        item('search'),
        item('study')
      ]
    },
    ...(pluginsMenu ? [pluginsMenu] : ([] as Item[])),
    {
      label: 'Spaces',
      submenu: [
        item('allSpaces'),
        ...spaceItems()
      ]
    },
    {
      label: 'Window',
      submenu: [role('minimize'), role('zoom'), separator, role('bringAllToFront')]
    },
    {
      label: 'Help',
      submenu: [item('help')]
    }
  ]
  ApplicationMenu.setApplicationMenu(menu)
}
