import type { MenuCommand } from './api'

// The menu's keyboard shortcuts, in one place. macOS and Windows take them from the application menu; Linux has
// none, so there the window catches them itself (linuxShortcut, used by App.tsx).

/** What a menu item does in the main process itself; the other items are passed to the window. */
export type WindowAction = 'reload' | 'devTools' | 'zoomIn' | 'zoomOut' | 'resetZoom'

/** Shortcuts in Electrobun's accelerator form; CommandOrControl is ⌘ on the Mac and Ctrl elsewhere. */
export const SHORTCUTS: Partial<Record<MenuCommand | WindowAction, string>> = {
  settings: 'CommandOrControl+,',
  addCards: 'CommandOrControl+N',
  newDeck: 'CommandOrControl+Shift+N',
  importApkg: 'CommandOrControl+Shift+I',
  importDeckFile: 'CommandOrControl+O',
  exportDeck: 'CommandOrControl+E',
  exportAll: 'CommandOrControl+Shift+E',
  backup: 'CommandOrControl+Shift+B',
  print: 'CommandOrControl+P',
  toggleSidebar: 'CommandOrControl+\\',
  reload: 'CommandOrControl+R',
  devTools: 'CommandOrControl+Option+I',
  resetZoom: 'CommandOrControl+0',
  zoomIn: 'CommandOrControl+=',
  zoomOut: 'CommandOrControl+-',
  allDecks: 'CommandOrControl+Shift+H',
  back: 'CommandOrControl+[',
  forward: 'CommandOrControl+]',
  search: 'CommandOrControl+K',
  study: 'CommandOrControl+Shift+S',
  talk: 'CommandOrControl+Shift+D',
  help: 'F1'
}

/** Where the Mac has its own convention: ⌘? opens the help. */
const MAC_SHORTCUTS: Partial<Record<MenuCommand | WindowAction, string>> = { help: 'CommandOrControl+?' }

/** The shortcut of a menu item on the Mac or elsewhere. */
export const shortcutFor = (action: MenuCommand | WindowAction, mac: boolean): string | undefined =>
  (mac && MAC_SHORTCUTS[action]) || SHORTCUTS[action]

/** The menu items' names, in the menu bar and in the help's list of shortcuts. */
export const MENU_LABELS: Record<MenuCommand | WindowAction, string> = {
  settings: 'Settings…',
  addCards: 'New Cards…',
  newDeck: 'New Deck…',
  importApkg: 'Import Anki Package…',
  importCsv: 'Import CSV into Current Deck…',
  importDeckFile: 'Import Deck File…',
  exportDeckFile: 'Share Current Deck…',
  exportDeck: 'Export Current Deck as CSV…',
  exportAll: 'Export All Cards as CSV…',
  backup: 'Back Up Database…',
  print: 'Print Current Deck as PDF…',
  toggleSidebar: 'Toggle Sidebar',
  reload: 'Reload',
  devTools: 'Developer Tools',
  resetZoom: 'Actual Size',
  zoomIn: 'Zoom In',
  zoomOut: 'Zoom Out',
  allDecks: 'All Decks',
  back: 'Back',
  forward: 'Forward',
  search: 'Search Decks & Cards',
  study: 'Study Current Deck',
  talk: 'Study Current Deck by Voice',
  help: 'BrainSpace Help'
}

/** An accelerator as the system writes it: "⇧⌘N" on the Mac, "Ctrl+Shift+N" elsewhere. */
export function acceleratorLabel(accelerator: string, mac: boolean): string {
  const parts = accelerator.split('+')
  const key = parts.pop()!.toUpperCase()
  const has = (mod: string): boolean => parts.includes(mod)
  // the Mac's order is ⌥⇧⌘
  if (mac) return (has('Option') ? '⌥' : '') + (has('Shift') ? '⇧' : '') + (has('CommandOrControl') ? '⌘' : '') + key
  return [has('CommandOrControl') && 'Ctrl', has('Shift') && 'Shift', has('Option') && 'Alt', key].filter(Boolean).join('+')
}

export const isWindowAction = (action: string): action is WindowAction =>
  ['reload', 'devTools', 'zoomIn', 'zoomOut', 'resetZoom'].includes(action)

/** Whether the window may ask for this action: reloading and the developer tools are for development only. */
export const allowedWindowAction = (action: string, dev: boolean): action is WindowAction =>
  isWindowAction(action) && (dev || (action !== 'reload' && action !== 'devTools'))

interface KeyPress {
  key: string
  ctrlKey: boolean
  metaKey: boolean
  shiftKey: boolean
  altKey: boolean
}

/** Keys that also count as the accelerator's key: + zooms in like =, from the number pad or a German keyboard. */
const SAME_KEYS: Record<string, string[]> = { '=': ['=', '+'] }

/** Whether a key press off the Mac is the shortcut, e.g. Ctrl+Shift+N for "CommandOrControl+Shift+N". */
export function isShortcut(accelerator: string, e: KeyPress): boolean {
  const parts = accelerator.split('+')
  // "CommandOrControl++" would split into empty parts; none of the shortcuts uses + as its key
  const key = parts.pop()!.toLowerCase()
  const has = (mod: string): boolean => parts.includes(mod)
  // Shift only tells letter shortcuts apart; on other layouts a sign may need Shift to type at all (= on QWERTZ)
  const letter = /^[a-z]$/.test(key)
  return (
    (SAME_KEYS[key] ?? [key]).includes(e.key.toLowerCase()) &&
    e.ctrlKey === has('CommandOrControl') &&
    (!letter || e.shiftKey === has('Shift')) &&
    e.altKey === has('Option') &&
    !e.metaKey
  )
}

/** The menu item a key press on Linux stands for, or null; the dialog mode is macOS only, so it has none. */
export function linuxShortcut(e: KeyPress): MenuCommand | WindowAction | null {
  const hit = Object.entries(SHORTCUTS).find(([, accelerator]) => isShortcut(accelerator, e))
  if (!hit || hit[0] === 'talk') return null
  return hit[0] as MenuCommand | WindowAction
}
