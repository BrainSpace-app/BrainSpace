import { errorMessage } from '../util'
import { registry } from './registry'
import { getPluginInfos } from './info'

/** A part that throws right after its plug-in loaded counts as the plug-in failing its window check. */
export const FIRST_RENDER_MS = 5000

const reported = new Map<string, number>()

export const pluginName = (pluginId: string): string => getPluginInfos().find((i) => i.id === pluginId)?.name ?? pluginId

/** Whether a part of the plug-in already failed since it was loaded (and told the main process). */
export function hasReportedFailure(pluginId: string): boolean {
  const at = registry.loaded(pluginId)
  return at !== undefined && reported.get(pluginId) === at
}

/** Logs an error of one of a plug-in's parts and, if it came right after loading, tells the main process once. */
export function reportPartError(pluginId: string, error: unknown, now = Date.now()): void {
  console.error(`Plug-in ${pluginId} failed`, error)
  const at = registry.loaded(pluginId)
  if (at === undefined || now - at > FIRST_RENDER_MS || reported.get(pluginId) === at) return
  reported.set(pluginId, at)
  window.api
    .pluginUiReport(pluginId, false, `A part of the plug-in failed to show: ${errorMessage(error)}`)
    .catch(() => {})
}
