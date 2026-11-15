import type { MenuCommand } from '../../shared/api'
import { isWindowAction, windowShortcut, type WindowAction } from '../../shared/shortcuts'

/**
 * Runs the shortcuts the window catches itself off the Mac (see shared/shortcuts.ts): on Linux, which has no
 * application menu, all of the menu's and the system's own; on Windows only the system's own, as full screen. It
 * listens in the capture phase, before the page sees the key: dialogs stop key presses from going further
 * (Modal.tsx), and the menu's shortcuts work in dialogs too. Returns the function that stops listening.
 */
export function listenForShortcuts(
  target: Window,
  platform: string,
  onWindowAction: (action: WindowAction) => void,
  onMenu: (command: MenuCommand) => void
): () => void {
  const onKey = (e: KeyboardEvent): void => {
    const action = windowShortcut(e, platform)
    if (!action) return
    e.preventDefault()
    if (isWindowAction(action)) onWindowAction(action)
    else onMenu(action)
  }
  target.addEventListener('keydown', onKey, true)
  return () => target.removeEventListener('keydown', onKey, true)
}
