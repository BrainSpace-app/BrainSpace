import type { PluginInfo } from '../../../shared/plugins'
import { nameOfPluginId } from '../../../shared/spaces'
import styles from '../css/MissingPlugin.module.css'
import { useHavePluginsLoaded, usePlugins } from '../plugins/info'
import { registry } from '../plugins/registry'
import { Button } from './shadcn/button'

function reasonFor(info: PluginInfo | undefined): string | null {
  if (!info) return 'This plug-in is not installed here.'
  if (info.status === 'checking') return null
  if (info.status === 'waiting') return info.waitingReason ?? 'This plug-in waits for another one.'
  if (info.status === 'failed') return 'This plug-in failed its check.'
  if (!info.enabled || info.status === 'disabled') return 'This plug-in is turned off.'
  return registry.loaded(info.id) === undefined ? null : 'This version of the plug-in does not have this widget.'
}

export function MissingPlugin({ pluginId, pluginName, onOpenPlugins }: { pluginId: string; pluginName?: string; onOpenPlugins?: () => void }) {
  const info = usePlugins().find((plugin) => plugin.id === pluginId)
  const reason = useHavePluginsLoaded() ? reasonFor(info) : null
  if (reason === null) return null
  return (
    <div className={styles.missing}>
      <p title={pluginId}>
        <b>{info?.name ?? pluginName ?? nameOfPluginId(pluginId)}</b>
        <span>{reason}</span>
      </p>
      {onOpenPlugins && (
        <Button variant="outline" size="sm" onClick={onOpenPlugins}>
          Open plug-ins
        </Button>
      )}
    </div>
  )
}
