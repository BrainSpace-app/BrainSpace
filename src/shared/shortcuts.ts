import type { MenuCommand } from './api'

// The menu's keyboard shortcuts, in one place. macOS and Windows take them from the application menu; Linux has
// none, so there the window catches them itself (useLinuxShortcuts in App.tsx).

/** What a menu item does in the main process itself; the other items are passed to the window. */
export type WindowAction = 'reload' | 'devTools' | 'zoomIn' | 'zoomOut' | 'resetZoom'

/** Shortcuts in Electrobun's accelerator form; CommandOrControl is ⌘ on the Mac and Ctrl elsewhere. */
export const SHORTCUTS: Partial<Record<MenuCommand | WindowAction, string>> = {
  settings: 'CommandOrControl+,',
  addCards: 'CommandOrControl+N',
  newDeck: 'CommandOrControl+Shift+N',
  importApkg: 'CommandOrControl+Shift+I',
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

export const isWindowAction = (action: string): action is WindowAction =>
  ['reload', 'devTools', 'zoomIn', 'zoomOut', 'resetZoom'].includes(action)

interface KeyPress {
  key: string
  ctrlKey: boolean
  metaKey: boolean
  shiftKey: boolean
  altKey: boolean
}

/** Whether a key press off the Mac is the shortcut, e.g. Ctrl+Shift+N for "CommandOrControl+Shift+N". */
export function isShortcut(accelerator: string, e: KeyPress): boolean {
  const parts = accelerator.split('+')
  // "CommandOrControl++" would split into empty parts; none of the shortcuts uses + as its key
  const key = parts.pop()!.toLowerCase()
  const has = (mod: string): boolean => parts.includes(mod)
  return (
    e.key.toLowerCase() === key &&
    e.ctrlKey === has('CommandOrControl') &&
    e.shiftKey === has('Shift') &&
    e.altKey === has('Option') &&
    !e.metaKey
  )
}
