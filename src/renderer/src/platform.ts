// What differs between macOS and Windows/Linux in the window.

export const isMac = navigator.userAgent.includes('Mac')
/** Linux has no application menu: the window handles the menu's shortcuts itself. */
export const isLinux = !isMac && navigator.userAgent.includes('Linux')
/** The system as the main process names it, for the shortcuts the window catches (shared/shortcuts.ts). */
export const platform = isMac ? 'darwin' : isLinux ? 'linux' : 'win32'

/**
 * Whether the top bar is the window's title bar, with its own window buttons (Linux). The main process says so
 * before the window renders (main.tsx), see shared/windowChrome.ts.
 */
export let hasOwnTitleBar = false
export const setOwnTitleBar = (own: boolean): void => {
  hasOwnTitleBar = own
}

/**
 * Whether right-click menus and confirmations are the system's own (macOS and Windows). The main process says so
 * before the window renders (main.tsx), see shared/windowChrome.ts.
 */
export let hasNativeUi = false
export const setNativeUi = (native: boolean): void => {
  hasNativeUi = native
}

/** A shortcut as written on the Mac, e.g. "⇧⌘D", in the form of this system: "Shift+Ctrl+D" off the Mac. */
export const keys = (mac: string): string =>
  isMac ? mac : mac.replace(/⇧/g, 'Shift+').replace(/⌘/g, 'Ctrl+').replace(/⌥/g, 'Alt+').replace(/↵/g, 'Enter')
