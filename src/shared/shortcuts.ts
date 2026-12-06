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
  allSpaces: 'CommandOrControl+Shift+J',
  back: 'CommandOrControl+[',
  forward: 'CommandOrControl+]',
  search: 'CommandOrControl+K',
  study: 'CommandOrControl+Shift+S',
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
  shareDeck: 'Share Current Deck…',
  exportDeckFile: 'Export Current Deck…',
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
  allSpaces: 'All Spaces',
  back: 'Back',
  forward: 'Forward',
  search: 'Search Decks & Cards',
  study: 'Study Current Deck',
  help: 'BrainSpace Help',
  quit: 'Quit BrainSpace',
  close: 'Close Window',
  fullScreen: 'Toggle Full Screen'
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

/** Every shortcut the app or the system takes, on any platform. */
export const coreAccelerators = (): string[] => [
  ...Object.values(SHORTCUTS),
  ...Object.values(MAC_SHORTCUTS),
  ...Object.values(OFF_MAC_SHORTCUTS.win32),
  ...Object.values(OFF_MAC_SHORTCUTS.linux),
  ...Object.values(MAC_ROLE_SHORTCUTS)
]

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
 * none.
 */
export function windowShortcut(e: KeyPress, platform: string): MenuCommand | WindowAction | null {
  if (platform !== 'win32' && platform !== 'linux') return null
  const shortcuts = { ...(platform === 'linux' ? SHORTCUTS : {}), ...OFF_MAC_SHORTCUTS[platform] }
  const hit = Object.entries(shortcuts).find(([, accelerator]) => isShortcut(accelerator, e))
  return hit ? (hit[0] as MenuCommand | WindowAction) : null
}

/** What undoes the last change outside text fields, until another shortcut is set in the settings. */
export const DEFAULT_UNDO_SHORTCUT = 'CommandOrControl+Z'

/**
 * The key of a press as an accelerator names it: "Z", "F5", "[", "Plus". With ⌥ the Mac types another character
 * ("Ω" for Z), so then the key's place counts.
 */
function acceleratorKey(e: KeyPress & { code?: string }): string {
  const place = e.altKey ? /^(?:Key([A-Z])|Digit(\d))$/.exec(e.code ?? '') : null
  const key = place ? (place[1] ?? place[2]) : e.key
  return key === '+' ? 'Plus' : key.length === 1 ? key.toUpperCase() : key
}

/** Whether a key press is the accelerator, with ⌘ on the Mac and Ctrl elsewhere for CommandOrControl. */
export function matchesShortcut(accelerator: string, e: KeyPress & { code?: string }, mac: boolean): boolean {
  const parts = accelerator.split('+')
  const key = parts.pop()!
  const has = (mod: string): boolean => parts.includes(mod)
  return (
    acceleratorKey(e).toLowerCase() === key.toLowerCase() &&
    (mac ? e.metaKey : e.ctrlKey) === has('CommandOrControl') &&
    !(mac ? e.ctrlKey : e.metaKey) &&
    e.shiftKey === has('Shift') &&
    e.altKey === has('Option')
  )
}

/** The accelerator a key press makes when a shortcut is set; null until it holds ⌘ (Ctrl) and a key, or is F1–F24. */
export function acceleratorOf(e: KeyPress & { code?: string }, mac: boolean): string | null {
  if (['Meta', 'Control', 'Shift', 'Alt', 'OS', 'Dead'].includes(e.key)) return null
  const command = mac ? e.metaKey : e.ctrlKey
  if (!command && !/^F\d{1,2}$/.test(e.key)) return null
  return [command && 'CommandOrControl', e.shiftKey && 'Shift', e.altKey && 'Option', acceleratorKey(e)].filter(Boolean).join('+')
}

const sameAccelerator = (a: string, b: string): boolean => {
  const norm = (acc: string): string => {
    const parts = acc.replace(/^Command\+/, 'CommandOrControl+').split('+')
    const key = parts.pop()!.toLowerCase()
    return [...parts.sort(), key].join('+')
  }
  return norm(a) === norm(b)
}

/** What a shortcut is used for already (a menu item, or the system's quit, copy, …), so it cannot undo; else null. */
export function shortcutTaken(accelerator: string, mac: boolean): string | null {
  for (const action of Object.keys(SHORTCUTS) as (MenuCommand | WindowAction)[]) {
    const own = shortcutFor(action, mac)
    if (own && sameAccelerator(own, accelerator)) return MENU_LABELS[action].replace(/…$/, '')
  }
  const roles = Object.entries(MAC_ROLE_SHORTCUTS).filter(([role]) => role !== 'undo' && role !== 'redo')
  const role = roles.find(([, own]) => sameAccelerator(own, accelerator))
  return role ? role[0].replace(/([A-Z])/g, ' $1').toLowerCase().replace(/^./, (c) => c.toUpperCase()) : null
}
