import { useEffect, useState } from 'react'
import type { ImportProgress } from '../../../shared/api'
import { ProgressSteps } from './ProgressSteps'

const PHASES: Exclude<ImportProgress['phase'], 'done'>[] = ['reading', 'images', 'cards']
const STEPS = [
  { label: 'Reading the package', weight: 10 },
  { label: 'Copying images', weight: 50 },
  { label: 'Adding cards', weight: 40 }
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
  return (
    <ProgressSteps
      title="Importing Anki package"
      steps={STEPS}
      current={PHASES.indexOf(progress.phase as (typeof PHASES)[number])}
      done={progress.done}
      // a step with a total of 0 or 1 has nothing to count, but still moves on when it is done
      total={Math.max(progress.total, 1)}
      note="Large packages take a few seconds. Please keep the app open."
    />
  )
}
