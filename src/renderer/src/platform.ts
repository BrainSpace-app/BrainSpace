// What differs between macOS and Windows/Linux in the window.

export const isMac = navigator.userAgent.includes('Mac')

/** A shortcut as written on the Mac, e.g. "⇧⌘D", in the form of this system: "Shift+Ctrl+D" off the Mac. */
export const keys = (mac: string): string =>
  isMac ? mac : mac.replace(/⇧/g, 'Shift+').replace(/⌘/g, 'Ctrl+').replace(/⌥/g, 'Alt+').replace(/↵/g, 'Enter')
