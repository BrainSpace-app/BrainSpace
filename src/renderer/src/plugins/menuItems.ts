import { useCallback } from 'react'
import type { PluginInfo } from '../../../shared/plugins'
import type { PluginHost } from '../../../shared/pluginUi'
import type { Notify } from '../util'
import { useHostFor, useHostNotify } from './host'
import { isUsable } from './info'
import { registry, type Registry } from './registry'
import { pluginName } from './report'
import { attempt } from './slots'

/** A shortcut of a plug-in's menu item that the window catches itself (Linux), accepted ones of working plug-ins only. */
export interface PluginShortcut {
  pluginId: string
  itemId: string
  shortcut: string
}

export const shortcutsOf = (infos: readonly PluginInfo[]): PluginShortcut[] =>
  infos.filter(isUsable).flatMap((info) =>
    info.menuItems.flatMap((item) => (item.shortcut ? [{ pluginId: info.id, itemId: item.id, shortcut: item.shortcut }] : []))
  )

/** Runs the handler a plug-in registered for one of its declared menu items; a missing handler or an error becomes a notice. */
export function runMenuItem(pluginId: string, itemId: string, host: PluginHost, notify: Notify, target: Registry = registry): void {
  const handler = target.get('menuItem').find((c) => c.pluginId === pluginId && c.item.id === itemId)
  if (!handler) return notify(`${pluginName(pluginId)} has no action for this item`)
  attempt(pluginId, notify, () => handler.item.run(host))
}

/** Runs a menu item with the plug-in's host, for buttons inside the app's providers. */
export function useRunMenuItem(): (pluginId: string, itemId: string) => void {
  const hostFor = useHostFor()
  const notify = useHostNotify()
  return useCallback((pluginId, itemId) => runMenuItem(pluginId, itemId, hostFor(pluginId), notify), [hostFor, notify])
}
