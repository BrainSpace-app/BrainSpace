import type { MenuCommand } from './api'

// The menu's keyboard shortcuts, in one place. macOS and Windows take them from the application menu; Linux has
// none, so there the window catches them itself (linuxShortcut, used by App.tsx).

/** What a menu item does in the main process itself; the other items are passed to the window. */
export type WindowAction = 'reload' | 'devTools' | 'zoomIn' | 'zoomOut' | 'resetZoom' | 'quit'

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
  // only Linux uses this one: macOS has the menu's Quit role (⌘Q, below), Windows quits with Alt+F4 as every app
  quit: 'CommandOrControl+Q'
}

/**
 * The standard macOS shortcuts of the menu's roles (quit, hide, the edit commands, …). Electrobun gives roles no
 * keys of their own, so without these ⌘Q, ⌘W, ⌘C and the rest do nothing. Windows needs none: Alt+F4 quits through
 * the system, and the webview handles Ctrl+C, Ctrl+V, Ctrl+Z and the like itself.
 */
const MAC_ROLE_SHORTCUTS: Record<string, string> = {
  quit: 'Command+Q',
  hide: 'Command+H',
  hideOthers: 'Command+Option+H',
  close: 'Command+W',
  minimize: 'Command+M',
  toggleFullScreen: 'Control+Command+F',
  undo: 'Command+Z',
  redo: 'Command+Shift+Z',
  cut: 'Command+X',
  copy: 'Command+C',
  paste: 'Command+V',
  pasteAndMatchStyle: 'Command+Option+Shift+V',
  selectAll: 'Command+A'
}

/** The shortcut of a menu role on this system, if it has one. */
export const roleShortcut = (role: string, platform: string): string | undefined =>
  platform === 'darwin' ? MAC_ROLE_SHORTCUTS[role] : undefined

export const isWindowAction = (action: string): action is WindowAction =>
  ['reload', 'devTools', 'zoomIn', 'zoomOut', 'resetZoom', 'quit'].includes(action)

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
