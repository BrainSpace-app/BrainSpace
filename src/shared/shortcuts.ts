import type { MenuCommand } from './api'

// The keyboard shortcuts, in one place. macOS and Windows take the app's from the application menu; Linux has
// none, so there the window catches them itself (windowShortcut, used by App.tsx). Each system's own shortcuts
// (quit, close, full screen) follow its conventions: the menu's roles on macOS, the window off the Mac.

/** What a menu item or shortcut does in the main process itself; the other items are passed to the window. */
export type WindowAction = 'reload' | 'devTools' | 'zoomIn' | 'zoomOut' | 'resetZoom' | 'quit' | 'close' | 'fullScreen'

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
  talk: 'CommandOrControl+Shift+D'
}

/**
 * The system's own shortcuts off the Mac, which the window catches: macOS has them as menu roles (below). Windows
 * quits and closes with Alt+F4 through the system, so it needs only full screen; Linux apps also quit with Ctrl+Q
 * and close their window with Ctrl+W.
 */
const OFF_MAC_SHORTCUTS: Record<'win32' | 'linux', Partial<Record<WindowAction, string>>> = {
  win32: { fullScreen: 'F11' },
  linux: { fullScreen: 'F11', quit: 'CommandOrControl+Q', close: 'CommandOrControl+W' }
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
  ['reload', 'devTools', 'zoomIn', 'zoomOut', 'resetZoom', 'quit', 'close', 'fullScreen'].includes(action)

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

/**
 * The menu item or window action a key press stands for, on a system where the window catches shortcuts: on Linux
 * all of the menu's (it has no menu) and its own, on Windows only its own (the menu handles the rest), on macOS
 * none. The dialog mode is macOS only, so it has none either.
 */
export function windowShortcut(e: KeyPress, platform: string): MenuCommand | WindowAction | null {
  if (platform !== 'win32' && platform !== 'linux') return null
  const shortcuts = { ...(platform === 'linux' ? SHORTCUTS : {}), ...OFF_MAC_SHORTCUTS[platform] }
  const hit = Object.entries(shortcuts).find(([action, accelerator]) => action !== 'talk' && isShortcut(accelerator, e))
  return hit ? (hit[0] as MenuCommand | WindowAction) : null
}
