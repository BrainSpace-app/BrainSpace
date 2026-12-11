import { execFileSync } from 'node:child_process'
import { ownTitleBar } from '../shared/windowChrome'
import type { Emit, Handlers } from './handlers'

// The window buttons of the app's own title bar (Linux, see shared/windowChrome.ts), and a double click on the top bar.
// No Electrobun import here, so the tests can use it with a fake window.

/** The part of Electrobun's BrowserWindow the buttons use. */
export interface ControlledWindow {
  minimize(): unknown
  maximize(): unknown
  unmaximize(): unknown
  isMaximized(): boolean
  close(): unknown
}

/** macOS's "Double-click a window's title bar to" setting: Maximize, Minimize or None; null when never changed. */
export function readMacDoubleClickSetting(): string | null {
  try {
    return execFileSync('defaults', ['read', '-g', 'AppleActionOnDoubleClick'], { encoding: 'utf8', timeout: 2_000, stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return null
  }
}

/**
 * `window:*` handlers for the window `getWindow` returns (null before it is open), on the system `platform`.
 * `macDoubleClickSetting` reads macOS's "Double-click a window's title bar to" setting (`AppleActionOnDoubleClick`).
 */
export function windowHandlers(
  getWindow: () => ControlledWindow | null,
  platform: string,
  macDoubleClickSetting: () => string | null = () => null
): Handlers {
  const toggleMaximize = (): boolean => {
    const win = getWindow()
    if (!win) return false
    if (win.isMaximized()) win.unmaximize()
    else win.maximize()
    return !!win.isMaximized()
  }
  return {
    /**
     * Whether the top bar is the title bar with its own window buttons. The main process says so, as it chose the
     * title bar: the webview's user agent does not reliably name the system (WebKitGTK's need not say "Linux").
     */
    'window:ownTitleBar': (): boolean => ownTitleBar(platform),
    'window:minimize': () => {
      getWindow()?.minimize()
    },
    /** Maximizes the window, or restores it if it is maximized; returns whether it is maximized now. */
    'window:toggleMaximize': toggleMaximize,
    /**
     * As a double click on the system's title bar: Electrobun moves the window on every press in a drag region, so
     * macOS never sees the double click.
     */
    'window:titleBarDoubleClick': () => {
      const action = platform === 'darwin' ? macDoubleClickSetting() : null
      if (action === 'None') return
      if (action === 'Minimize') getWindow()?.minimize()
      else toggleMaximize()
    },
    'window:isMaximized': (): boolean => getWindow()?.isMaximized() ?? false,
    // as the system's close button: the last window closing quits the app
    'window:close': () => {
      getWindow()?.close()
    }
  }
}

/**
 * Returns a resize handler that tells the window when it was maximized or restored, also by the system (a keyboard
 * shortcut, dragging it to the edge of the screen), so the maximize button can show the right icon.
 */
export function maximizedWatcher(getWindow: () => ControlledWindow | null, emit: Emit): () => void {
  let last: boolean | null = null
  return () => {
    const maximized = getWindow()?.isMaximized() ?? false
    if (maximized === last) return
    last = maximized
    emit('window:maximized', maximized)
  }
}
