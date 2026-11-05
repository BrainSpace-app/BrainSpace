import type { MenuCommand } from '../../shared/api'
import { isWindowAction, linuxShortcut, type WindowAction } from '../../shared/shortcuts'

/**
 * Runs the menu's shortcuts on Linux, which has no application menu (see shared/shortcuts.ts). It listens in the
 * capture phase, before the page sees the key: dialogs stop key presses from going further (Modal.tsx), and on the
 * other systems the menu's shortcuts work in dialogs too. Returns the function that stops listening.
 */
export function listenForShortcuts(
  target: Window,
  onWindowAction: (action: WindowAction) => void,
  onMenu: (command: MenuCommand) => void
): () => void {
  const onKey = (e: KeyboardEvent): void => {
    const action = linuxShortcut(e)
    if (!action) return
    e.preventDefault()
    if (isWindowAction(action)) onWindowAction(action)
    else onMenu(action)
  }
  target.addEventListener('keydown', onKey, true)
  return () => target.removeEventListener('keydown', onKey, true)
}
