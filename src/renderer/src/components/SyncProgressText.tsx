import { useEffect, useState } from 'react'
import type { SyncProgress } from '../../../shared/spaceActivity'
import type { SyncStatus } from '../../../shared/sync'
import { formatIn } from '../util'
import { formatSize } from './DeckFileDialogs'

export function useSyncStatus(): SyncStatus | null {
  const [status, setStatus] = useState<SyncStatus | null>(null)
  useEffect(() => {
    let heard = false
    const stop = window.api.onSyncStatus((next) => {
      heard = true
      setStatus(next)
    })
    window.api.syncStatus().then(
      (next) => !heard && setStatus(next),
      () => {}
    )
    return stop
  }, [])
  return status
}

export function progressText({ done, total, remainingMs }: SyncProgress): string {
  const size = `${formatSize(done)} of ${formatSize(total)}`
  return remainingMs === null ? size : `${size}, about ${formatIn(remainingMs)} left`
}

export function SyncProgressText({ fallback }: { fallback: string }) {
  const progress = useSyncStatus()?.server.progress
  return <>{progress ? `${fallback} ${progressText(progress)}` : fallback}</>
}
