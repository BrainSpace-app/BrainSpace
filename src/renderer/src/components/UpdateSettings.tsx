import { useState } from 'react'
import type { UpdateInfo } from '../../../shared/api'
import { UPDATE_CHECK_SETTING } from '../../../shared/version'
import { useSetting } from '../settings'
import { RestartToUpdate } from './RestartToUpdate'
import { SettingRow, SettingsSection, SettingsSwitch } from './SettingsFields'
import { Button } from './shadcn/button'

type Check = { state: 'idle' | 'checking' | 'current' | 'failed' } | { state: 'found'; update: UpdateInfo }

function describe(check: Check): string {
  switch (check.state) {
    case 'idle':
      return 'Look for a newer release now.'
    case 'checking':
      return 'Checking, and downloading a newer release if there is one…'
    case 'current':
      return 'You have the latest version.'
    case 'failed':
      return 'Could not check for updates. Check your internet connection and try again.'
    case 'found':
      return `BrainSpace ${check.update.version} is ${check.update.ready ? 'ready to install' : 'available'}.`
  }
}

export function UpdateSettings() {
  const [on, setOn] = useSetting(UPDATE_CHECK_SETTING, (stored) => stored !== false)
  const [check, setCheck] = useState<Check>({ state: 'idle' })

  const checkNow = () => {
    setCheck({ state: 'checking' })
    window.api
      .checkForUpdateNow()
      .then((update) => setCheck(update ? { state: 'found', update } : { state: 'current' }))
      .catch(() => setCheck({ state: 'failed' }))
  }

  return (
    <SettingsSection title="Updates">
      <SettingRow label="Automatic updates"
        description="Once a day at most, BrainSpace checks GitHub for a newer release and downloads it. You choose when to restart. The .deb, the AppImage and the Windows .zip only tell you about important releases. No deck or card data is sent.">
        <SettingsSwitch checked={on} onCheckedChange={setOn} />
      </SettingRow>
      <SettingRow label="Check for updates" description={describe(check)}>
        {check.state !== 'found' ? (
          <Button size="sm" variant="outline" disabled={check.state === 'checking'} onClick={checkNow}>
            {check.state === 'checking' ? 'Checking…' : 'Check now'}
          </Button>
        ) : check.update.ready ? (
          <RestartToUpdate />
        ) : (
          <Button size="sm" variant="outline" onClick={() => void window.api.openExternal(check.update.url).catch(() => {})}>
            View release
          </Button>
        )}
      </SettingRow>
    </SettingsSection>
  )
}
