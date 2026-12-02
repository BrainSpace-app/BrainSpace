import type { PluginInfo } from '../shared/plugins'

// The Plug-ins menu of the application menu (macOS and Windows), as plain descriptors: menu.ts, which imports Electrobun, puts them into the menu bar.

export type PluginMenuEntry = { type: 'separator' } | { label: string; action?: string; accelerator?: string; enabled?: boolean }

const PREFIX = 'plugin:'

/** The `action` of an item; plug-in and item ids have no ":" in them. */
export const pluginMenuAction = (pluginId: string, itemId: string): string => `${PREFIX}${pluginId}:${itemId}`

export function parsePluginMenuAction(action: string): { pluginId: string; itemId: string } | null {
  const [prefix, pluginId, itemId, ...rest] = action.split(':')
  return prefix === 'plugin' && pluginId && itemId && rest.length === 0 ? { pluginId, itemId } : null
}

/** The items of the plug-ins that are on and working, one group per plug-in under its name; null when there are none. */
export function pluginMenu(infos: readonly PluginInfo[]): { label: string; submenu: PluginMenuEntry[] } | null {
  const groups = infos.filter((info) => info.enabled && info.status === 'ok' && info.menuItems.length > 0)
  if (groups.length === 0) return null
  const submenu = groups.flatMap((info, i): PluginMenuEntry[] => [
    ...(i > 0 ? [{ type: 'separator' } as const] : []),
    { label: info.name, enabled: false },
    ...info.menuItems.map((item): PluginMenuEntry => ({
      label: item.label,
      action: pluginMenuAction(info.id, item.id),
      ...(item.shortcut ? { accelerator: item.shortcut } : {})
    }))
  ])
  return { label: 'Plug-ins', submenu }
}
