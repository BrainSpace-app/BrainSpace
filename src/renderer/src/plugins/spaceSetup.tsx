import { useCallback, type Dispatch, type SetStateAction } from 'react'
import type { PluginHost } from '../../../shared/pluginUi'
import styles from '../css/PluginSlots.module.css'
import type { Notify } from '../util'
import { useHostFor } from './host'
import { PluginView } from './PluginBoundary'
import { PluginPopups } from './PluginPopups'
import { registry, useContributions, type Contribution, type Registry } from './registry'
import { attempt } from './slots'

export type SpaceSetupValues = Readonly<Record<string, unknown>>

type SetupContribution = Contribution<'spaceSetup'>

const keyOf = ({ pluginId, item }: SetupContribution): string => `${pluginId}/${item.id}`

interface SetupsProps {
  name: string
  values: SpaceSetupValues
  onChange: Dispatch<SetStateAction<SpaceSetupValues>>
}

function SpaceSetup({ setup, name, values, onChange }: SetupsProps & { setup: SetupContribution }) {
  const { pluginId, item } = setup
  const key = keyOf(setup)
  const host = useHostFor()(pluginId)
  const change = useCallback((value: unknown) => onChange((all) => ({ ...all, [key]: value })), [key, onChange])
  return (
    <section className={styles.setup}>
      <h3>{item.title}</h3>
      <PluginView pluginId={pluginId} render={item.render} props={{ host, name, value: values[key], onChange: change }} onFail={() => change(undefined)} />
    </section>
  )
}

export function PluginSpaceSetups({ disabled, onEscape, ...props }: SetupsProps & { disabled: boolean; onEscape: () => void }) {
  return (
    <PluginPopups onEscape={onEscape}>
      <fieldset className={styles.setups} disabled={disabled} aria-label="Plug-ins">
        {useContributions('spaceSetup').map((setup) => (
          <SpaceSetup key={keyOf(setup)} setup={setup} {...props} />
        ))}
      </fieldset>
    </PluginPopups>
  )
}

export function finishSpaceSetups(path: string, values: SpaceSetupValues, hostFor: (pluginId: string) => PluginHost, notify: Notify, target: Registry = registry): void {
  for (const setup of target.get('spaceSetup')) {
    const value = values[keyOf(setup)]
    if (value === undefined) continue
    attempt(setup.pluginId, notify, () => setup.item.onCreated({ path, value }, hostFor(setup.pluginId)))
  }
}
