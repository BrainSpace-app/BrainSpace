import { useEffect, useState } from 'react'
import type { SubdeckMigrationProgress } from '../../../shared/api'
import { notesChanged } from '../noteSession'
import { ProgressSteps } from './ProgressSteps'

// TODO(remove after v0.4): with Service.foldersFromSubdecks, which this shows the progress of.

const STEPS = [
  { label: 'Making folders for the decks with subdecks', weight: 80 },
  { label: 'Moving the decks into them', weight: 20 }
]

/** Blocks the app while the decks with subdecks become folders, which runs once after an update. */
export function SubdeckMigrationOverlay() {
  const [progress, setProgress] = useState<SubdeckMigrationProgress | null>(null)

  useEffect(() => {
    let live = true
    // it may have started before the window listened
    void window.api.subdeckMigration().then((now) => live && now && setProgress((p) => p ?? now))
    const stop = window.api.onSubdeckMigration((p) => {
      setProgress(p.phase === 'done' ? null : p)
      if (p.phase === 'done') notesChanged()
    })
    return () => {
      live = false
      stop()
    }
  }, [])

  if (!progress) return null
  return (
    <ProgressSteps
      title="Turning subdecks into folders"
      steps={STEPS}
      current={progress.phase === 'folders' ? 0 : 1}
      done={progress.done}
      total={progress.total}
      note="This happens once after the update. Your cards and their history stay as they are; a copy of the database is kept in the backups folder."
    />
  )
}
