import { UPDATE_CHECK_SETTING } from '../../../shared/version'
import { useSetting } from '../settings'
import { SettingRow, SettingsSection, SettingsSwitch } from './SettingsFields'

export function UpdateSettings() {
  const [on, setOn] = useSetting(UPDATE_CHECK_SETTING, (stored) => stored !== false)
  return (
    <SettingsSection title="Updates">
      <SettingRow label="Check for updates"
        description="Once a day at most, BrainSpace checks GitHub for releases with breaking changes or security fixes. No deck or card data is sent.">
        <SettingsSwitch checked={on} onCheckedChange={setOn} />
      </SettingRow>
    </SettingsSection>
  )
}
