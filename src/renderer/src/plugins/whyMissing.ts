import { useSyncExternalStore } from 'react'
import type { PluginInfo } from '../../../shared/plugins'
import { useHavePluginsLoaded, usePlugins } from './info'
import { registry } from './registry'

export function useWhyMissing(pluginId: string, part: string): string | null {
  const info = usePlugins().find((plugin) => plugin.id === pluginId)
  const hasLoaded = useSyncExternalStore(registry.subscribe, () => registry.loaded(pluginId) !== undefined)
  return useHavePluginsLoaded() ? reasonFor(info, hasLoaded, part) : null
}

function reasonFor(info: PluginInfo | undefined, hasLoaded: boolean, part: string): string | null {
  if (!info) return 'This plug-in is not installed here.'
  if (info.status === 'checking') return null
  if (info.status === 'waiting') return info.waitingReason ?? 'This plug-in waits for another one.'
  if (info.status === 'failed') return 'This plug-in failed its check.'
  if (!info.enabled || info.status === 'disabled') return 'This plug-in is turned off.'
  return info.hasUi && !hasLoaded ? null : `This version of the plug-in does not have this ${part}.`
}
