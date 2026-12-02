// What differs between macOS, Windows/Linux and the mobile app in the window.

export interface Platform {
  mac: boolean
  linux: boolean
  /** The mobile app (Android, iOS; see src/mobile): no menu bar, no window buttons, touch first. */
  mobile: boolean
}

/**
 * The system the window runs on. iOS's user agent names "Mac OS X" and Android's names "Linux": in the mobile app
 * (`mobileBuild`, or a phone's user agent) neither counts as the desktop system.
 */
export function detectPlatform(userAgent: string, mobileBuild: boolean): Platform {
  const mobile = mobileBuild || /Android|iPhone|iPad|iPod/.test(userAgent)
  const mac = !mobile && userAgent.includes('Mac')
  return { mobile, mac, linux: !mobile && !mac && userAgent.includes('Linux') }
}

const detected = detectPlatform(navigator.userAgent, import.meta.env.MODE === 'mobile')
export const isMobile = detected.mobile
export const isMac = detected.mac
/** Linux has no application menu: the window handles the menu's shortcuts itself. */
export const isLinux = detected.linux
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

/** A shortcut as written on the Mac, e.g. "⇧⌘D", in the form of this system: "Shift+Ctrl+D" off the Mac. */
export const keys = (mac: string): string =>
  isMac ? mac : mac.replace(/⇧/g, 'Shift+').replace(/⌘/g, 'Ctrl+').replace(/⌥/g, 'Alt+').replace(/↵/g, 'Enter')
