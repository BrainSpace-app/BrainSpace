import { useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import type { AppleRequest, AppleResult } from '../../../shared/appleCalendar'
import { APPLE_CHANGED } from '../appleCalendar'
import styles from '../css/AppleCalendarSettings.module.css'
import { SettingRow, SettingsSection } from './SettingsFields'
import { Alert, AlertDescription } from './shadcn/alert'
import { Button } from './shadcn/button'
import { Spinner } from './shadcn/spinner'
import { Switch } from './shadcn/switch'

export function AppleCalendarSettings() {
  const [state, setState] = useState<AppleResult>()
  const [busy, setBusy] = useState(true)
  const [problem, setProblem] = useState('')
  const [disconnecting, setDisconnecting] = useState(false)

  async function run(request: AppleRequest): Promise<void> {
    setBusy(true)
    setProblem('')
    try {
      const result = await window.api.appleCalendar(request)
      setState(result)
      if (!result.connected) setDisconnecting(false)
      if (request.op !== 'status' && request.op !== 'privacy') window.dispatchEvent(new Event(APPLE_CHANGED))
    } catch {
      setProblem('Could not reach Apple Calendar. Try again.')
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => { void run({ op: 'status' }) }, [])

  const connected = state?.connected
  const error = problem || state?.error
  return (
    <>
      <SettingsSection title="Apple Calendar" actions={busy && <Spinner />}>
        <SettingRow label="Show in Apple Calendar" description="Connecting copies all your BrainSpace events into a separate calendar called BrainSpace. Changes made to that calendar in Apple Calendar are overwritten on the next update.">
          {connected ? (
            <Button disabled={busy} variant="outline" onClick={() => void run({ op: 'refresh' })}><RefreshCw /> Update now</Button>
          ) : (
            <Button disabled={busy} onClick={() => void run({ op: 'connect' })}>Connect Apple Calendar</Button>
          )}
        </SettingRow>
        {state?.denied ? (
          <SettingRow label="Calendar access is off" description="Allow full access in System Settings under Privacy & Security, then Calendars. Return here and try again.">
            <Button variant="outline" disabled={busy} onClick={() => void run({ op: 'privacy' })}>Open System Settings</Button>
          </SettingRow>
        ) : error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      </SettingsSection>
      {connected && state && (
        <>
          <SettingsSection title="Show from Apple Calendar">
            <p className={styles.hint}>Selected calendars appear read-only on the calendar and start page. Study planning checks them for conflicts. These choices stay on this Mac.</p>
            {state.calendars.map(({ id, name, color }) => (
              <SettingRow key={id} label={name}>
                <span className={styles.dot} style={{ backgroundColor: color }} />
                <Switch
                  aria-label={name}
                  disabled={busy}
                  checked={state.selected.includes(id)}
                  onCheckedChange={(checked) => void run({ op: 'select', ids: checked ? [...state.selected, id] : state.selected.filter((item) => item !== id) })}
                />
              </SettingRow>
            ))}
            {!state.calendars.length && !busy && !error && !state.denied && <p className={styles.hint}>No other calendars found.</p>}
          </SettingsSection>
          <SettingsSection title="Disconnect">
            {disconnecting ? (
              <>
                <p className={styles.hint}>Keep the BrainSpace calendar in Apple Calendar? Removing it deletes its events from Apple Calendar. Your plan stays in BrainSpace.</p>
                <div className={styles.actions}>
                  <Button disabled={busy} variant="outline" onClick={() => setDisconnecting(false)}>Cancel</Button>
                  <Button disabled={busy} variant="destructive" onClick={() => void run({ op: 'disconnect', remove: true })}>Remove calendar</Button>
                  <Button disabled={busy} onClick={() => void run({ op: 'disconnect', remove: false })}>Keep calendar</Button>
                </div>
              </>
            ) : (
              <SettingRow label="Stop updates in both directions">
                <Button disabled={busy} variant="outline" onClick={() => setDisconnecting(true)}>Disconnect</Button>
              </SettingRow>
            )}
          </SettingsSection>
        </>
      )}
    </>
  )
}
