import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import type { ImportProgress } from '../../../shared/api'

const STEPS: { phase: Exclude<ImportProgress['phase'], 'done'>; label: string; weight: number }[] = [
  { phase: 'reading', label: 'Reading the package', weight: 10 },
  { phase: 'images', label: 'Copying images', weight: 50 },
  { phase: 'cards', label: 'Adding cards', weight: 40 }
]

/**
 * Shows the progress of an Anki package import, which can take a while for large packages.
 * It appears with the first progress message and blocks the app until the import is done.
 */
export function ImportProgressOverlay() {
  const [progress, setProgress] = useState<ImportProgress | null>(null)

  useEffect(
    () => window.api.onImportProgress((p) => setProgress(p.phase === 'done' ? null : p)),
    []
  )

  if (!progress) return null
  const current = STEPS.findIndex((s) => s.phase === progress.phase)
  const share = progress.total ? progress.done / progress.total : 0
  const percent = Math.round(
    STEPS.slice(0, current).reduce((sum, s) => sum + s.weight, 0) + STEPS[current].weight * share
  )

  return createPortal(
    <div className="backdrop">
      <div className="modal import-progress" role="dialog" aria-label="Importing Anki package" aria-busy="true">
        <h2>Importing Anki package</h2>
        <div className="modal-body">
          <div className="import-bar" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
            <div style={{ width: `${percent}%` }} />
          </div>
          <ol className="import-steps">
            {STEPS.map((step, i) => (
              <li key={step.phase} className={i < current ? 'step-done' : i === current ? 'step-active' : ''}>
                <span className="step-mark">{i < current ? '✓' : i === current ? <span className="spinner" /> : ''}</span>
                <span className="step-label">{step.label}</span>
                {i === current && progress.total > 1 && (
                  <span className="muted small step-count">
                    {progress.done.toLocaleString()} / {progress.total.toLocaleString()}
                  </span>
                )}
              </li>
            ))}
          </ol>
          <p className="muted small">Large packages take a few seconds. Please keep the app open.</p>
        </div>
      </div>
    </div>,
    document.body
  )
}
