import { useEffect, useState } from 'react'
import type { FsrsFitStatus } from '../../../shared/api'
import { useRun } from '../hooks'
import type { Notify } from '../util'
import { HelpLink } from './HelpLink'
import { SettingRow } from './ui'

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
    <section className="panel settings">
      <h2>
        Scheduling <HelpLink to="studying#fitting-fsrs-to-your-answers" label="About fitting FSRS" />
      </h2>
      <p className="muted small">
        FSRS can learn from your answers how fast you forget, and set the intervals from that instead of from the
        average learner. A deck with its own FSRS parameters keeps them.
      </p>
      <SettingRow label="Fit to my answers">
        <label className="switch">
          <input
            type="checkbox"
            checked={status.enabled}
            onChange={(e) => void run(async () => setStatus(await window.api.setFsrsFitEnabled(e.target.checked)))}
          />
          <span className="switch-track" />
          {status.enabled ? 'On' : 'Off'}
        </label>
        {status.enabled && status.last && (
          <button
            onClick={() =>
              void run(async () => {
                setStatus(await window.api.resetFsrsFit())
                notify('Back to the default parameters until the next fit')
              })
            }
          >
            Reset
          </button>
        )}
      </SettingRow>
      <p className="muted small">{describe(status)}</p>
    </section>
  )
}
