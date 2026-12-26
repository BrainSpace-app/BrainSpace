import { useMemo, useSyncExternalStore } from 'react'
import { nameOfPluginId } from '../../../shared/spaces'
import type { ExportFormat, ExtensionPoint, ImportFormat, PluginInfo } from '../../../shared/plugins'

/** The installed plug-ins as the main process reports them, kept up to date while something shows them. */
const NOT_LOADED: readonly PluginInfo[] = []
let infos = NOT_LOADED
const listeners = new Set<() => void>()
let stop: (() => void) | null = null
let version = 0

const emit = (): void => {
  for (const listener of [...listeners]) listener()
}

export function setPluginInfos(next: readonly PluginInfo[]): void {
  infos = next
  emit()
}

export const getPluginInfos = (): readonly PluginInfo[] => infos

/** Reads the list again; a slow answer that was overtaken by a newer one is dropped. */
export async function refreshPluginInfos(): Promise<readonly PluginInfo[]> {
  const mine = ++version
  const list = (await window.api.plugins?.()) ?? []
  if (mine === version) setPluginInfos(list)
  return infos
}

function start(): void {
  refreshPluginInfos().catch(() => {})
  stop = window.api.onPluginsChanged?.(() => void refreshPluginInfos().catch(() => {})) ?? null
}

function subscribe(listener: () => void): () => void {
  if (listeners.size === 0) start()
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) {
      stop?.()
      stop = null
    }
  }
}

/** The installed plug-ins; empty until the first answer. */
export const usePlugins = (): readonly PluginInfo[] => useSyncExternalStore(subscribe, getPluginInfos)

export const usePluginLabel = (pluginId: string): string => usePlugins().find((info) => info.id === pluginId)?.name ?? nameOfPluginId(pluginId)

export const useHavePluginsLoaded = (): boolean => usePlugins() !== NOT_LOADED

/** A plug-in that is on and passed its checks: what the app may use. */
export const isUsable = (info: PluginInfo): boolean => info.enabled && info.status === 'ok'

export const providesPoint = (list: readonly PluginInfo[], point: ExtensionPoint): boolean =>
  list.some((info) => isUsable(info) && info.extends.includes(point))

/** Whether a plug-in that is on and passed its checks hooks into this extension point. */
export const usePluginProvides = (point: ExtensionPoint): boolean => providesPoint(usePlugins(), point)

export interface FormatOf<F> {
  pluginId: string
  pluginName: string
  format: F
}

export function formatsOf(list: readonly PluginInfo[]): { imports: FormatOf<ImportFormat>[]; exports: FormatOf<ExportFormat>[] } {
  const usable = list.filter(isUsable)
  const of = <F extends ImportFormat | ExportFormat>(pick: (info: PluginInfo) => F[]): FormatOf<F>[] =>
    usable.flatMap((info) => pick(info).map((format) => ({ pluginId: info.id, pluginName: info.name, format })))
  return { imports: of((i) => i.importFormats), exports: of((i) => i.exportFormats) }
}

/** The import and export formats of the plug-ins that are on and passed their checks. */
export function usePluginFormats(): ReturnType<typeof formatsOf> {
  const list = usePlugins()
  return useMemo(() => formatsOf(list), [list])
}
