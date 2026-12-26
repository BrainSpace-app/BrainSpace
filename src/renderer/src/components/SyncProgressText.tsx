import { useEffect, useState } from 'react'
import type { SyncStatus } from '../../../shared/sync'
import { progressText } from '../syncProgress'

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

export function SyncProgressText({ fallback }: { fallback: string }) {
  const progress = useSyncStatus()?.server.progress
  return <>{progress ? `${fallback} ${progressText(progress)}` : fallback}</>
}
