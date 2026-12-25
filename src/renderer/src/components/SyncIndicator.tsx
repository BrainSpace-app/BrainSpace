import { CloudAlert, CloudCheck, CloudUpload, Lock, RefreshCw } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { SyncPlaceStatus, SyncStatus } from '../../../shared/sync'
import styles from '../css/SyncIndicator.module.css'

type State = 'syncing' | 'failed' | 'locked' | 'waiting' | 'partial' | 'synced'

export function syncState(status: SyncStatus): State | null {
  const places: SyncPlaceStatus[] = [status.cloud, status.server].filter((p) => p.target)
  if (places.length === 0) return null
  if (places.some((p) => p.state === 'syncing')) return 'syncing'
  if (places.some((p) => p.state === 'error')) return 'failed'
  if (places.some((p) => p.locked)) return 'locked'
  if (places.some((p) => p.pending || p.lastSync === null || p.unreadable > 0)) return 'waiting'
  if (status.library.folderMissing || places.some((p) => p.skipped.length > 0)) return 'partial'
  return 'synced'
}

const LOOK: Record<State, { text: string; Icon: typeof RefreshCw }> = {
  syncing: { text: 'Syncing…', Icon: RefreshCw },
  failed: { text: 'Sync failed', Icon: CloudAlert },
  locked: { text: 'Sync locked', Icon: Lock },
  waiting: { text: 'Waiting to sync', Icon: CloudUpload },
  partial: { text: 'Partly synced', Icon: CloudAlert },
  synced: { text: 'Synced', Icon: CloudCheck }
}

/** Sync health at a glance, in the sidebar; opens the sync settings. Nothing shows while sync is not set up. */
export function SyncIndicator({ onOpen }: { onOpen: () => void }) {
  const [status, setStatus] = useState<SyncStatus | null>(null)
  useEffect(() => {
    // a window without sync (a test, the start check) shows nothing
    if (typeof window.api.syncStatus !== 'function') return
    window.api.syncStatus().then(setStatus, () => {})
    return window.api.onSyncStatus(setStatus)
  }, [])
  const state = status && syncState(status)
  if (!state) return null
  const { text, Icon } = LOOK[state]
  return (
    <button type="button" className={`${styles.indicator} ${styles[state]}`} onClick={onOpen} title="Open the sync settings">
      <Icon size={15} aria-hidden="true" />
      <span role="status">{text}</span>
    </button>
  )
}
