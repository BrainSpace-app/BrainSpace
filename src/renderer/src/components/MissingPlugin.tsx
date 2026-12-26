import { nameOfPluginId } from '../../../shared/spaces'
import styles from '../css/MissingPlugin.module.css'
import { usePlugins } from '../plugins/info'
import { useWhyMissing } from '../plugins/whyMissing'
import { Button } from './shadcn/button'

export function MissingPlugin({ pluginId, pluginName, onOpenPlugins }: { pluginId: string; pluginName?: string; onOpenPlugins?: () => void }) {
  const installedName = usePlugins().find((plugin) => plugin.id === pluginId)?.name
  const reason = useWhyMissing(pluginId, 'widget')
  if (reason === null) return null
  return (
    <div className={styles.missing}>
      <p title={pluginId}>
        <b>{installedName ?? pluginName ?? nameOfPluginId(pluginId)}</b>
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
