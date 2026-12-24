import { BellRing } from 'lucide-react'
import { isTime, readReminder, REMINDER_SETTING } from '../../../shared/reminders'
import { useRun } from '../hooks'
import { useSetting } from '../settings'
import type { Notify } from '../util'
import styles from '../css/ReminderSettings.module.css'
import { Button } from './shadcn/button'
import { Input } from './shadcn/input'
import { SettingRow, SettingsSection, SettingsSwitch } from './SettingsFields'

export function ReminderSettings({ notify }: { notify: Notify }) {
  const [reminder, setReminder] = useSetting(REMINDER_SETTING, readReminder)
  const run = useRun(notify)
  const switchOn = (enabled: boolean): void => {
    setReminder({ ...reminder, enabled })
    if (enabled) void run(() => window.api.confirmReminder(reminder.time))
  }
  return (
    <SettingsSection title="Reminders">
      <SettingRow label="Daily reminder"
        description="A system notification when cards are ready for review, once a day while BrainSpace is open. If BrainSpace opens later, it reminds you then.">
        <SettingsSwitch checked={reminder.enabled} onCheckedChange={switchOn} />
      </SettingRow>
      {reminder.enabled && (
        <>
          <SettingRow label="Time">
            <Input className={styles.time} type="time" aria-label="Reminder time" value={reminder.time}
              onChange={(e) => isTime(e.target.value) && setReminder({ ...reminder, time: e.target.value })} />
          </SettingRow>
          <SettingRow label="Test" description="If nothing shows up, allow notifications for BrainSpace in your system settings.">
            <Button variant="outline" size="sm" onClick={() => void run(() => window.api.testReminder())}>
              <BellRing />
              Send a test notification
            </Button>
          </SettingRow>
        </>
      )}
    </SettingsSection>
  )
}
