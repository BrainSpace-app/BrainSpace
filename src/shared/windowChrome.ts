// The window's title bar per system. No Electrobun import, so the tests can use it.

/**
 * Whether the app draws the title bar itself: on Linux the top bar takes the place of GTK's title bar, with its
 * own buttons to minimize, maximize and close (see TopBar.tsx). macOS keeps its own buttons in the top left
 * corner, Windows keeps its title bar.
 */
export const ownTitleBar = (platform: string): boolean => platform === 'linux'

/**
 * Electrobun's title bar style: `hiddenInset` shows the content under the title bar on macOS (with the window
 * buttons inset) and, on Linux, a window without the system's title bar that can still be resized.
 */
export const titleBarStyle = (platform: string): 'hiddenInset' | 'default' =>
  platform === 'darwin' || ownTitleBar(platform) ? 'hiddenInset' : 'default'

/**
 * Whether right-click menus and confirmations are the system's own (Electrobun's ContextMenu and message box).
 * Not on Linux, where Electrobun shows no context menus: there the window draws both itself.
 */
export const nativeUi = (platform: string): boolean => platform === 'darwin' || platform === 'win32'
