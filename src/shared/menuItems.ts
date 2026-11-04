import type { MenuCommand } from './api'

// The application menu's items and their shortcuts, without Electrobun: main/menu.ts builds the menu bar from
// them (macOS and Windows), and on Linux, which has no menu bar, the window matches its keys with `shortcutAction`.

/** What a menu item does in the main process itself; the other items are passed to the window. */
export type WindowAction = 'reload' | 'devTools' | 'zoomIn' | 'zoomOut' | 'resetZoom'

export const WINDOW_ACTIONS: readonly WindowAction[] = ['reload', 'devTools', 'zoomIn', 'zoomOut', 'resetZoom']

export const isWindowAction = (action: string): action is WindowAction => (WINDOW_ACTIONS as readonly string[]).includes(action)

export type MenuAction = MenuCommand | WindowAction

export interface MenuItem {
  label: string
  /** Electrobun's accelerator, e.g. "CommandOrControl+Shift+N". */
  accelerator?: string
  /** Only on macOS. */
  mac?: boolean
  /** Only while developing (not in a packaged app). */
  dev?: boolean
}

/** Every menu item with an action, by action. main/menu.ts places them in the menus. */
export const menuItems: Record<MenuAction, MenuItem> = {
  settings: { label: 'Settings…', accelerator: 'CommandOrControl+,' },
  addCards: { label: 'New Cards…', accelerator: 'CommandOrControl+N' },
  newDeck: { label: 'New Deck…', accelerator: 'CommandOrControl+Shift+N' },
  importApkg: { label: 'Import Anki Package…', accelerator: 'CommandOrControl+Shift+I' },
  importCsv: { label: 'Import CSV into Current Deck…' },
  exportDeck: { label: 'Export Current Deck as CSV…', accelerator: 'CommandOrControl+E' },
  exportAll: { label: 'Export All Cards as CSV…', accelerator: 'CommandOrControl+Shift+E' },
  backup: { label: 'Back Up Database…', accelerator: 'CommandOrControl+Shift+B' },
  print: { label: 'Print Current Deck as PDF…', accelerator: 'CommandOrControl+P' },
  toggleSidebar: { label: 'Toggle Sidebar', accelerator: 'CommandOrControl+\\' },
  reload: { label: 'Reload', accelerator: 'CommandOrControl+R', dev: true },
  devTools: { label: 'Developer Tools', accelerator: 'CommandOrControl+Option+I', dev: true },
  resetZoom: { label: 'Actual Size', accelerator: 'CommandOrControl+0' },
  zoomIn: { label: 'Zoom In', accelerator: 'CommandOrControl+=' },
  zoomOut: { label: 'Zoom Out', accelerator: 'CommandOrControl+-' },
  allDecks: { label: 'All Decks', accelerator: 'CommandOrControl+Shift+H' },
  back: { label: 'Back', accelerator: 'CommandOrControl+[' },
  forward: { label: 'Forward', accelerator: 'CommandOrControl+]' },
  search: { label: 'Search Decks & Cards', accelerator: 'CommandOrControl+K' },
  study: { label: 'Study Current Deck', accelerator: 'CommandOrControl+Shift+S' },
  // the dialog mode listens with macOS's speech recognition
  talk: { label: 'Study Current Deck by Voice', accelerator: 'CommandOrControl+Shift+D', mac: true }
}

/** The parts of a keyboard event a shortcut is matched on. */
export interface ShortcutEvent {
  key: string
  ctrlKey: boolean
  metaKey: boolean
  shiftKey: boolean
  altKey: boolean
}

interface Keys {
  key: string
  ctrl: boolean
  meta: boolean
  shift: boolean
  alt: boolean
}

/** An accelerator as the keys to press on this system. */
function parseAccelerator(accelerator: string, mac: boolean): Keys {
  const parts = accelerator.split('+')
  // "CommandOrControl++" ends in an empty part for the + key
  const key = parts.pop() || '+'
  const keys: Keys = { key: key.toLowerCase(), ctrl: false, meta: false, shift: false, alt: false }
  for (const part of parts.filter(Boolean)) {
    const modifier = part.toLowerCase()
    if (modifier === 'commandorcontrol' || modifier === 'cmdorctrl') keys[mac ? 'meta' : 'ctrl'] = true
    else if (modifier === 'command' || modifier === 'cmd') keys.meta = true
    else if (modifier === 'control' || modifier === 'ctrl') keys.ctrl = true
    else if (modifier === 'shift') keys.shift = true
    else if (modifier === 'alt' || modifier === 'option') keys.alt = true
  }
  return keys
}

const matches = (keys: Keys, event: ShortcutEvent): boolean => {
  const key = event.key.toLowerCase()
  if (event.ctrlKey !== keys.ctrl || event.metaKey !== keys.meta || event.altKey !== keys.alt) return false
  // Zoom In: "+" is Shift+= on many layouts, and a key of its own on others (and the keypad)
  if (keys.key === '=' && !keys.shift && key === '+') return true
  return key === keys.key && event.shiftKey === keys.shift
}

/**
 * The menu item a key press is the shortcut of, or null. `mac`: CommandOrControl is ⌘ (else Ctrl), and mac-only
 * items count; `dev`: the developing-only items count.
 */
export function shortcutAction(event: ShortcutEvent, { mac, dev }: { mac: boolean; dev: boolean }): MenuAction | null {
  for (const [action, item] of Object.entries(menuItems) as [MenuAction, MenuItem][]) {
    if (!item.accelerator || (item.mac && !mac) || (item.dev && !dev)) continue
    if (matches(parseAccelerator(item.accelerator, mac), event)) return action
  }
  return null
}
