import type { MenuCommand } from '../../shared/api'
import { isShortcut, isWindowAction, windowShortcut, type WindowAction } from '../../shared/shortcuts'
import type { PluginShortcut } from './plugins/menuItems'

/**
 * Runs the shortcuts the window catches itself off the Mac (see shared/shortcuts.ts): on Linux, which has no
 * application menu, all of the menu's and the system's own; on Windows only the system's own, as full screen. It
 * listens in the capture phase, before the page sees the key: dialogs stop key presses from going further
 * (Modal.tsx), and the menu's shortcuts work in dialogs too. On Linux, after the core's, it also catches the
 * shortcuts of plug-ins' menu items (`plugin`; Windows has them in its menu). Returns the function that stops listening.
 */
export function listenForShortcuts(
  target: Window,
  platform: string,
  onWindowAction: (action: WindowAction) => void,
  onMenu: (command: MenuCommand) => void,
  plugin?: { shortcuts: () => readonly PluginShortcut[]; run: (pluginId: string, itemId: string) => void }
): () => void {
  const onKey = (e: KeyboardEvent): void => {
    const action = windowShortcut(e, platform)
    if (!action) {
      const item = platform === 'linux' ? plugin?.shortcuts().find((p) => isShortcut(p.shortcut, e)) : undefined
      if (!item) return
      e.preventDefault()
      return plugin!.run(item.pluginId, item.itemId)
    }
    e.preventDefault()
    if (isWindowAction(action)) onWindowAction(action)
    else onMenu(action)
  }
  target.addEventListener('keydown', onKey, true)
  return () => target.removeEventListener('keydown', onKey, true)
}
