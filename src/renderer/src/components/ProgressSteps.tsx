import { createPortal } from 'react-dom'

export interface ProgressStep {
  label: string
  /** Its share of the bar; the shares add up to 100. */
  weight: number
}

/**
 * A blocking progress dialog for work that takes a while (importing a package, printing a deck): a bar, and the
 * steps with the current one marked. `done` / `total` is how far the current step is, shown when it counts
 * something; without a total, the current step moves in the bar without telling how far it is.
 */
export function ProgressSteps({
  title,
  steps,
  current,
  done = 0,
  total = 0,
  note
}: {
  title: string
  steps: ProgressStep[]
  current: number
  done?: number
  total?: number
  note: string
}) {
  const before = steps.slice(0, current).reduce((sum, s) => sum + s.weight, 0)
  const percent = Math.round(before + steps[current].weight * (total ? done / total : 0))
  const waiting = total === 0

  return createPortal(
    <div className="backdrop">
      <div className="modal import-progress" role="dialog" aria-label={title} aria-busy="true">
        <div className="modal-head">
          <h2>{title}</h2>
        </div>
        <div className="modal-body">
          <div className="import-bar" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
            <div style={{ width: `${percent}%` }} />
            {waiting && <div className="import-bar-wait" style={{ left: `${before}%`, width: `${steps[current].weight}%` }} />}
          </div>
          <ol className="import-steps">
            {steps.map((step, i) => (
              <li key={step.label} className={i < current ? 'step-done' : i === current ? 'step-active' : ''}>
                <span className="step-mark">{i < current ? '✓' : i === current ? <span className="spinner" /> : ''}</span>
                <span className="step-label">{step.label}</span>
                {i === current && total > 1 && (
                  <span className="muted small step-count">
                    {done.toLocaleString()} / {total.toLocaleString()}
                  </span>
                )}
              </li>
            ))}
          </ol>
          <p className="muted small">{note}</p>
        </div>
      </div>
    </div>,
    document.body
  )
}
