import { UPDATE_CHECK_SETTING } from '../../../shared/version'
import { useSetting } from '../settings'
import { SettingRow } from './ui'

export function UpdateSettings() {
  const [on, setOn] = useSetting(UPDATE_CHECK_SETTING, (stored) => stored !== false)
  return (
    <section className="panel settings">
      <h2>Updates</h2>
      <p className="muted small">
        Once a day at most, BrainSpace asks GitHub for the latest release and tells you about one that has breaking
        changes or a security fix. Nothing from your decks or cards is sent.
      </p>
      <SettingRow label="Check for updates">
        <label className="switch">
          <input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} />
          <span className="switch-track" />
          {on ? 'On' : 'Off'}
        </label>
      </SettingRow>
    </section>
  )
}
