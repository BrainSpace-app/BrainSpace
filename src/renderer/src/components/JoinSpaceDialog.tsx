import { Copy } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { foldersIn } from '../../../shared/notes'
import { sharedSpaceOf, type SharedSpaceInvite } from '../../../shared/sharedSpaces'
import type { SyncStatus } from '../../../shared/sync'
import styles from '../css/JoinSpaceDialog.module.css'
import { ROLE_LABELS, spaceName, useSharedSpaces } from '../sharedSpaces'
import { errorMessage, type Notify } from '../util'
import { HelpLink } from './HelpLink'
import { Modal } from './Modal'
import { Button } from './shadcn/button'
import { Input } from './shadcn/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './shadcn/select'
import { Spinner } from './shadcn/spinner'

const TOP = '/'

const connection = ({ server }: SyncStatus): string => JSON.stringify([server.target, server.locked, server.signedOut])

function Steps({ invite, notify }: { invite: SharedSpaceInvite; notify: Notify }) {
  const address = (
    <span className={styles.address}>
      <code className="selectable">{invite.serverUrl}</code>
      <Button
        size="xs"
        variant="outline"
        aria-label="Copy address"
        onClick={() => void window.api.copyText(invite.serverUrl).then(() => notify('Address copied'), (e: unknown) => notify(errorMessage(e), 'error'))}
      >
        <Copy /> Copy
      </Button>
    </span>
  )
  if (invite.next === 'unlock')
    return (
      <>
        <p>Sync is locked on this device.</p>
        <ol className={styles.steps}>
          <li>
            Open the sync settings and go to <b>Sync server</b>.
          </li>
          <li>
            Sign in again if it asks, or enter your sync password and click <b>Unlock</b>.
          </li>
        </ol>
      </>
    )
  return (
    <>
      <p>{invite.next === 'other-server' ? `This space is on another server than yours (${invite.connectedTo}).` : 'Connect to the server of this space first.'}</p>
      <ol className={styles.steps}>
        {invite.next === 'other-server' && (
          <li>
            Open the sync settings and click <b>Stop syncing…</b> under <b>Sync server</b>. Your data stays.
          </li>
        )}
        <li>
          Under <b>Sync server</b>, enter this address: {address}
        </li>
        <li>
          Click <b>Check</b>, then <b>Sign in…</b>
        </li>
        <li>
          Choose a sync password and click <b>Start syncing</b>.
        </li>
      </ol>
    </>
  )
}

export function JoinSpaceDialog({
  notify,
  onSettings,
  onJoined,
  onOpen,
  onClose
}: {
  notify: Notify
  onSettings: () => void
  onJoined: (path: string, folder: string) => Promise<string>
  onOpen: (path: string) => void
  onClose: () => void
}) {
  const { spaces } = useSharedSpaces()
  const [url, setUrl] = useState('')
  const [invite, setInvite] = useState<SharedSpaceInvite | null>(null)
  const [folders, setFolders] = useState<string[]>([])
  const [folder, setFolder] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const connected = useRef<string | null>(null)

  const work = useCallback((action: () => Promise<unknown>): void => {
    setBusy(true)
    setError('')
    action()
      .catch((e: unknown) => setError(errorMessage(e)))
      .finally(() => setBusy(false))
  }, [])
  const look = useCallback(() => work(async () => setInvite(await window.api.sharedSpaceOpenLink(url.trim()))), [work, url])

  const waiting = invite !== null && ['connect', 'other-server', 'unlock'].includes(invite.next)
  useEffect(() => {
    if (!waiting) return
    let current = true
    const see = (status: SyncStatus): void => {
      const now = connection(status)
      const before = connected.current
      connected.current = now
      if (current && before !== null && before !== now) look()
    }
    connected.current = null
    window.api.syncStatus().then((status) => connected.current ?? see(status), () => {})
    const stop = window.api.onSyncStatus(see)
    return () => {
      current = false
      stop()
    }
  }, [waiting, look])

  const joining = invite?.next === 'join'
  useEffect(() => {
    if (!joining) return
    let current = true
    window.api.noteTree().then(
      (tree) => {
        const paths = foldersIn(tree).map((entry) => entry.path)
        if (current) setFolders(paths.filter((path) => !sharedSpaceOf(spaces, path)))
      },
      () => {}
    )
    return () => {
      current = false
    }
  }, [joining, spaces])

  const join = (): void =>
    work(async () => {
      const { path } = await window.api.sharedSpaceJoin(url.trim())
      const at = await onJoined(path, folder)
      onClose()
      onOpen(at)
    })

  const submit = (): void => {
    if (busy || !url.trim()) return
    if (!invite || waiting) look()
    else if (invite.next === 'open' && invite.path) {
      onClose()
      onOpen(invite.path)
    } else join()
  }

  const name = invite?.name ?? 'Shared space'
  const step = (): ReactNode => {
    if (!invite) return null
    if (waiting) return <Steps invite={invite} notify={notify} />
    if (invite.next === 'open') return <p>You are already in “{invite.path ? spaceName(invite.path) : name}”.</p>
    return (
      <>
        <div className={styles.found}>
          <h3>{name}</h3>
          <p>{[invite.owner && `by ${invite.owner}`, invite.role && ROLE_LABELS[invite.role]].filter(Boolean).join(' · ')}</p>
        </div>
        <label className={styles.field}>
          Location
          <Select value={folder || TOP} onValueChange={(next) => setFolder(next === TOP ? '' : next)} disabled={busy}>
            <SelectTrigger aria-label="Location" className={styles.location}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent position="popper">
              <SelectItem value={TOP}>Top level</SelectItem>
              {folders.map((path) => (
                <SelectItem key={path} value={path}>
                  {path}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </label>
      </>
    )
  }
  const action = !invite ? 'Continue' : waiting ? 'Check again' : invite.next === 'open' ? 'Open space' : 'Join space'
  return (
    <Modal
      title="Join a shared space"
      onClose={onClose}
      keepOpen={busy}
      actions={<HelpLink to="shared-spaces#joining-a-space" label="Help about joining" />}
      footer={
        <>
          <span className="spacer" />
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          {waiting && <Button onClick={onSettings}>Open sync settings</Button>}
          <Button type="submit" form="join-space" variant={waiting ? 'outline' : 'default'} disabled={busy || !url.trim()}>
            {busy && <Spinner />} {action}
          </Button>
        </>
      }
    >
      <form
        id="join-space"
        className={styles.form}
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <label className={styles.field}>
          Link
          <Input
            autoFocus
            value={url}
            placeholder="https://sync.example.org/join/…"
            autoComplete="off"
            spellCheck={false}
            disabled={busy}
            onChange={(e) => {
              setUrl(e.target.value)
              setInvite(null)
              setError('')
            }}
          />
        </label>
        <div aria-live="polite" className={styles.step}>
          {step()}
        </div>
        {error && (
          <p role="alert" className={styles.error}>
            {error}
          </p>
        )}
      </form>
    </Modal>
  )
}
