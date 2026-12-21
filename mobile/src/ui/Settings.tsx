import { CloudCog, FileDown, Info } from 'lucide-react'
import { useEffect, useState, type RefObject } from 'react'
import type { DeckInfo, VersionInfo } from '../../../src/shared/api'
import type { SyncStatus } from '../../../src/shared/sync'
import { SyncSettings } from '../../../src/renderer/src/components/SyncSettings'
import type { Notify } from '../../../src/renderer/src/util'
import styles from './css/Settings.module.css'
import { useImport } from './importDeck'
import { Group, Page, Pushed, Row } from './parts'

/** What the sync row says: whether it is set up, and when it last synced. */
function syncDetail(status: SyncStatus | null): string {
  const places = status ? Object.values(status).filter((p) => p.target) : []
  if (places.length === 0) return 'Off'
  if (places.some((p) => p.state === 'error')) return 'Needs attention'
  if (places.some((p) => p.state === 'syncing')) return 'Syncing…'
  const last = Math.max(0, ...places.map((p) => p.lastSync ?? 0))
  return last ? `Synced ${new Date(last).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}` : 'On'
}

/** The Settings tab: sync with the desktop, importing decks, and the app's version. Sync opens on its own screen. */
export function Settings({
  decks,
  onImported,
  notify,
  closeTop
}: {
  decks: DeckInfo[]
  onImported: () => Promise<void>
  notify: Notify
  closeTop: RefObject<(() => void) | null>
}) {
  const [syncOpen, setSyncOpen] = useState(false)
  const [status, setStatus] = useState<SyncStatus | null>(null)
  const [version, setVersion] = useState<VersionInfo | null>(null)
  const { importDeck, dialog } = useImport(decks, notify, onImported)

  useEffect(() => {
    void window.api.syncStatus().then(setStatus)
    void window.api.appInfo().then(setVersion)
    return window.api.onSyncStatus(setStatus)
  }, [])

  useEffect(() => {
    closeTop.current = syncOpen ? () => setSyncOpen(false) : null
    return () => {
      closeTop.current = null
    }
  }, [syncOpen, closeTop])

  return (
    <Page title="Settings">
      <Group heading="Your cards" note="Sync keeps the decks on this phone and on your computer the same.">
        <Row icon={<CloudCog size={18} />} label="Sync" end={syncDetail(status)} onClick={() => setSyncOpen(true)} />
        <Row icon={<FileDown size={18} />} label="Import a deck" detail="BrainSpace or Anki (.apkg)" onClick={importDeck} />
      </Group>
      <Group>
        <Row icon={<Info size={18} />} label="Version" end={version?.version ?? ''} />
      </Group>
      {syncOpen && (
        <Pushed title="Sync" back="Settings" onBack={() => setSyncOpen(false)}>
          <div className={styles.sync}>
            <SyncSettings notify={notify} />
          </div>
        </Pushed>
      )}
      {dialog}
    </Page>
  )
}
