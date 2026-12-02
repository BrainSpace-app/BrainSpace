import { useEffect, useState } from 'react'
import { isThemeValue, isThemeVariable, sanitizeThemeGroups, type PluginThemeGroup, type ThemeColors } from '../../../shared/pluginThemes'

/** The themes plug-ins offer, kept up to date; never trusted: each is checked again here. */
export function usePluginThemes(): PluginThemeGroup[] {
  const [groups, setGroups] = useState<PluginThemeGroup[]>([])
  useEffect(() => {
    let current = true
    const read = (): void => {
      Promise.resolve(window.api.pluginThemes?.())
        .then((raw) => {
          if (current) setGroups(sanitizeThemeGroups(raw))
        })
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

let applied: string[] = []

/** Sets `colors` as inline properties of `root` and takes away those an earlier call set. Only allowed variables are set. */
export function applyThemeVariables(root: HTMLElement, colors: ThemeColors): void {
  for (const name of applied) root.style.removeProperty(name)
  applied = []
  for (const [name, value] of Object.entries(colors)) {
    if (!isThemeVariable(name) || !isThemeValue(name, value)) continue
    root.style.setProperty(name, value)
    applied.push(name)
  }
}
