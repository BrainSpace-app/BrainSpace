import { createContext, useContext, useEffect, useState } from 'react'
import { sanitizeBackgroundGroups, type PluginBackgroundGroup } from '../../../shared/pluginBackgrounds'

export function useLoadedBackgrounds(): PluginBackgroundGroup[] {
  const [groups, setGroups] = useState<PluginBackgroundGroup[]>([])
  useEffect(() => {
    let current = true
    const read = (): void => {
      Promise.resolve(window.api.pluginBackgrounds?.())
        .then((raw) => current && setGroups(sanitizeBackgroundGroups(raw)))
        .catch(() => {})
    }
    read()
    const stop = window.api.onPluginsChanged?.(read)
    return () => {
      current = false
      stop?.()
    }
  }, [])
  return groups
}

export const SpaceBackgroundsContext = createContext<readonly PluginBackgroundGroup[]>([])

export const useSpaceBackgrounds = (): readonly PluginBackgroundGroup[] => useContext(SpaceBackgroundsContext)
