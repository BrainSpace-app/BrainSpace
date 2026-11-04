// What differs between macOS and Windows/Linux in the window.

export const isMac = navigator.userAgent.includes('Mac')

/** Linux (WebKitGTK), which has no menu bar: the window handles the menu's shortcuts itself (see App.tsx). */
export const isLinux = navigator.userAgent.includes('Linux') && !navigator.userAgent.includes('Android')

/** A shortcut as written on the Mac, e.g. "⇧⌘D", in the form of this system: "Shift+Ctrl+D" off the Mac. */
export const keys = (mac: string): string =>
  isMac ? mac : mac.replace(/⇧/g, 'Shift+').replace(/⌘/g, 'Ctrl+').replace(/⌥/g, 'Alt+').replace(/↵/g, 'Enter')
