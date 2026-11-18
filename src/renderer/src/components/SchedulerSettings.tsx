import styles from '../css/SettingsFields.module.css'
import { Button } from './shadcn/button'
import { useEffect, useState } from 'react'
import type { FsrsFitStatus } from '../../../shared/api'
import { useRun } from '../hooks'
import type { Notify } from '../util'
import { HelpLink } from './HelpLink'
import { SettingRow, SettingsSection, SettingsSwitch } from './SettingsFields'

/** What the last fit did, in one line. */
function describe({ enabled, last }: FsrsFitStatus): string {
  if (!enabled) return 'Every deck uses the default FSRS parameters.'
  if (!last) return 'Not fitted yet. BrainSpace fits FSRS once you have given a few hundred answers.'
  const when = new Date(last.fittedAt).toLocaleDateString(undefined, { dateStyle: 'medium' })
  const answers = last.answers.toLocaleString()
  return last.used
    ? `Fitted to ${answers} answers on ${when}.`
    : `Checked against ${answers} answers on ${when}: the default parameters predicted them as well, so they are still used.`
}

/** The Settings section for fitting FSRS to the user's answers: what the fit did, a switch, and a reset. */
export function SchedulerSettings({ notify }: { notify: Notify }) {
  const [status, setStatus] = useState<FsrsFitStatus | null>(null)
  const run = useRun(notify)

  useEffect(() => {
    void run(async () => setStatus(await window.api.fsrsFit()))
  }, [run])

  if (!status) return null

  return (
    <SettingsSection title="Personalized intervals" actions={<HelpLink to="studying#fitting-fsrs-to-your-answers" label="About fitting FSRS" />}>
      <SettingRow label="Fit to my answers" description="Learn from your review history to schedule cards around how you remember. Decks with custom FSRS parameters keep them.">
        <SettingsSwitch checked={status.enabled}
          onCheckedChange={(enabled) => void run(async () => setStatus(await window.api.setFsrsFitEnabled(enabled)))} />
        {status.enabled && status.last && (
          <Button variant="outline" size="sm"
            onClick={() =>
              void run(async () => {
                setStatus(await window.api.resetFsrsFit())
                notify('Back to the default parameters until the next fit')
              })
            }
          >
            Reset
          </Button>
        )}
      </SettingRow>
      <p className={styles.statusNote}>{describe(status)}</p>
      <p className={styles.description}>Decks with their own FSRS parameters keep those settings.</p>
    </SettingsSection>
  )
}
