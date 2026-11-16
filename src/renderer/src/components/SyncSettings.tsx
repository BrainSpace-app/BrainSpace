import { useEffect, useState } from 'react'
import type { SyncInspect, SyncPlace, SyncPlaceStatus, SyncServerInfo, SyncStatus } from '../../../shared/sync'
import styles from '../css/SyncSettings.module.css'
import { useRun } from '../hooks'
import type { Notify } from '../util'
import { Segmented, SettingRow } from './ui'

type Kind = 'folder' | 'webdav'

const time = (at: number): string => new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

/** What the status row says, and its color. */
function summary(status: SyncPlaceStatus): { text: string; look: string } {
  if (status.state === 'syncing') return { text: 'Syncing…', look: styles.busy }
  if (status.state === 'error') return { text: 'Not synced', look: styles.failed }
  if (!status.lastSync) return { text: 'Not synced yet', look: '' }
  return { text: status.pending ? `Changes waiting · last sync ${time(status.lastSync)}` : `Up to date · last sync ${time(status.lastSync)}`, look: styles.ok }
}

/**
 * The Settings sections for syncing across devices. There are two places to sync with, each set up on its own:
 * cloud storage (a folder or a WebDAV server) and a BrainSpace sync server. With both, both get everything.
 */
export function SyncSettings({ notify }: { notify: Notify }) {
  const [status, setStatus] = useState<SyncStatus | null>(null)
  const run = useRun(notify)

  useEffect(() => {
    void run(async () => setStatus(await window.api.syncStatus()))
    return window.api.onSyncStatus(setStatus)
  }, [run])

  if (!status) return null
  return (
    <>
      <PlaceSettings place="cloud" status={status.cloud} both={!!status.server.target} onStatus={setStatus} notify={notify} />
      <PlaceSettings place="server" status={status.server} both={!!status.cloud.target} onStatus={setStatus} notify={notify} />
    </>
  )
}

interface PlaceProps {
  place: SyncPlace
  status: SyncPlaceStatus
  /** Whether the other place is set up as well. */
  both: boolean
  onStatus: (status: SyncStatus) => void
  notify: Notify
}

/** One of the two places: set it up, see its status, disconnect it. */
function PlaceSettings({ place, status, both, onStatus: setStatus, notify }: PlaceProps) {
  const title = place === 'server' ? 'Sync server' : 'Sync'
  const [kind, setKind] = useState<Kind>('folder')
  const [found, setFound] = useState<SyncInspect | null>(null)
  const [webdav, setWebdav] = useState({ url: '', user: '', password: '' })
  const [address, setAddress] = useState('')
  const [serverInfo, setServerInfo] = useState<SyncServerInfo | null>(null)
  const [signingIn, setSigningIn] = useState(false)
  const [encrypt, setEncrypt] = useState(false)
  const [password, setPassword] = useState('')
  const [repeat, setRepeat] = useState('')
  const [busy, setBusy] = useState(false)
  const [recoveryKey, setRecoveryKey] = useState<string | null>(null)
  const [changing, setChanging] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const run = useRun(notify)

  /** Runs an action that takes a while, with the buttons disabled meanwhile. */
  const work = (action: () => Promise<unknown>): void => {
    setBusy(true)
    void run(action).finally(() => setBusy(false))
  }

  const reset = (): void => {
    setFound(null)
    setPassword('')
    setRepeat('')
    setEncrypt(false)
  }

  const recovery = recoveryKey && (
    <div className={styles.recovery}>
      <p>
        <b>Your recovery key.</b> It opens your synced data if you forget the sync password. Keep it somewhere safe: it is
        shown only now, and without the password and this key the data on the sync target cannot be read by anyone.
      </p>
      <code className={`selectable ${styles.key}`}>{recoveryKey}</code>
      <div className={styles.actions}>
        <button
          className="small-button"
          onClick={() =>
            void run(async () => {
              await window.api.copyText(recoveryKey)
              notify('Recovery key copied')
            })
          }
        >
          Copy
        </button>
        <button className="small-button" onClick={() => setRecoveryKey(null)}>
          I have saved it
        </button>
      </div>
    </div>
  )

  if (status.target) {
    const { text, look } = summary(status)
    return (
      <section className="panel settings">
        <h2>{title}</h2>
        {recovery}
        <SettingRow label={status.target.kind === 'folder' ? 'Folder' : status.target.kind === 'webdav' ? 'WebDAV' : 'Server'}>
          <code className={`selectable ${styles.path}`}>
            {status.target.kind === 'folder' ? status.target.path : `${status.target.url} (${status.target.user})`}
          </code>
        </SettingRow>
        {status.fingerprint && (
          <SettingRow label="Your key">
            <code className={`selectable ${styles.path}`}>{status.fingerprint}</code>
            <span className="muted small">Someone who shares a deck with you can compare this code.</span>
          </SettingRow>
        )}
        <SettingRow label="Encryption">
          <span>{status.encrypted ? 'Encrypted with your sync password' : 'Not encrypted'}</span>
          {status.encrypted && !changing && (
            <button className="small-button" onClick={() => setChanging(true)}>
              Change password
            </button>
          )}
        </SettingRow>
        {changing && (
          <SettingRow label="New password">
            <input className={styles.input} type="password" value={password} placeholder="New sync password" onChange={(e) => setPassword(e.target.value)} />
            <input className={styles.input} type="password" value={repeat} placeholder="Repeat it" onChange={(e) => setRepeat(e.target.value)} />
            <button
              className="small-button"
              disabled={busy || !password || password !== repeat}
              onClick={() =>
                work(async () => {
                  setStatus(await window.api.syncChangePassword(place, password))
                  setChanging(false)
                  reset()
                  notify('Sync password changed. Your other devices and the recovery key keep working.')
                })
              }
            >
              Save
            </button>
            <button
              className="small-button"
              onClick={() => {
                setChanging(false)
                reset()
              }}
            >
              Cancel
            </button>
          </SettingRow>
        )}
        <SettingRow label="Status">
          <span className={`${styles.state} ${look}`}>{text}</span>
          <button className="small-button" disabled={busy || status.state === 'syncing'} onClick={() => work(async () => setStatus(await window.api.syncNow()))}>
            Sync now
          </button>
        </SettingRow>
        {status.error && <p className={styles.error}>{status.error}</p>}
        {status.unreadable > 0 && (
          <p className={`muted small ${styles.note}`}>
            {status.unreadable} {status.unreadable === 1 ? 'file' : 'files'} on the sync target could not be read yet. This is usual
            while the folder is still being synced; they are tried again.
          </p>
        )}
        <div className={styles.actions}>
          {leaving ? (
            <>
              <span className="muted small">
                {place === 'server'
                  ? `This device signs out of the server${both ? ' and keeps syncing through your cloud storage' : ' and stops syncing'}. Your data here and on the server stays.`
                  : `This device stops syncing here${both ? ' and keeps syncing with the server' : ''}. Your data here and on the sync target stays.`}
              </span>
              <button
                className="small-button danger"
                disabled={busy}
                onClick={() =>
                  work(async () => {
                    setStatus(await window.api.syncDisconnect(place))
                    setLeaving(false)
                    setRecoveryKey(null)
                    reset()
                  })
                }
              >
                Disconnect
              </button>
              <button className="small-button" onClick={() => setLeaving(false)}>
                Cancel
              </button>
            </>
          ) : (
            <button className="small-button" onClick={() => setLeaving(true)}>
              Disconnect…
            </button>
          )}
        </div>
      </section>
    )
  }

  // a new target with a password to choose: a server is always encrypted, a folder or WebDAV when wanted
  const creating = !!found && !found.exists && (encrypt || found.target.kind === 'server')
  const mismatch = creating && password !== repeat
  const needsPassword = found?.encrypted || creating
  const signIn = (how: 'window' | 'browser'): void => {
    setSigningIn(true)
    work(async () => {
      try {
        reset()
        setFound(await window.api.syncSignIn(address, how))
      } finally {
        setSigningIn(false)
      }
    })
  }
  return (
    <section className="panel settings">
      <h2>{title}</h2>
      <p className={`muted small ${styles.intro}`}>
        {place === 'server'
          ? `A BrainSpace sync server keeps your decks, cards, images and learning progress the same on all your devices, and lets you share decks with other people. Everything is encrypted on this device before it goes there. ${
              both ? 'It gets everything your cloud storage gets; the two are kept the same.' : 'You can use it on its own or together with the sync through a folder or WebDAV: then both get everything.'
            }`
          : 'Keeps your decks, cards, images and learning progress the same on all your devices, through a folder that a cloud service keeps in sync (iCloud Drive, Dropbox, OneDrive, Syncthing, …) or a WebDAV server such as Nextcloud. BrainSpace works as before without it. Settings and assistant conversations are not synced.'}
      </p>
      {place === 'cloud' && (
        <SettingRow label="Sync through">
          <Segmented
            value={kind}
            options={[
              ['folder', 'A folder'],
              ['webdav', 'WebDAV']
            ]}
            onChange={(next) => {
              setKind(next)
              reset()
            }}
          />
        </SettingRow>
      )}

      {place === 'server' ? null : kind === 'folder' ? (
        <SettingRow label="Folder">
          {found && found.target.kind === 'folder' && <code className={`selectable ${styles.path}`}>{found.target.path}</code>}
          <button
            className="small-button"
            disabled={busy}
            onClick={() =>
              work(async () => {
                const chosen = await window.api.syncChooseFolder()
                if (chosen) {
                  reset()
                  setFound(chosen)
                }
              })
            }
          >
            {found ? 'Choose another…' : 'Choose folder…'}
          </button>
        </SettingRow>
      ) : null}
      {place === 'server' ? (
        <>
          <SettingRow label="Address">
            <input
              className={styles.input}
              type="url"
              value={address}
              placeholder="https://sync.example.org"
              onChange={(e) => {
                setAddress(e.target.value)
                setServerInfo(null)
                reset()
              }}
            />
            <button className="small-button" disabled={busy || !address.trim()} onClick={() => work(async () => setServerInfo(await window.api.syncServerInfo(address)))}>
              Check
            </button>
          </SettingRow>
          {serverInfo && !found && (
            <SettingRow label="Account">
              {signingIn ? (
                <>
                  <span className={`${styles.state} ${styles.busy}`}>Waiting for you to sign in…</span>
                  <button className="small-button" onClick={() => void window.api.syncStopSignIn()}>
                    Cancel
                  </button>
                </>
              ) : (
                <>
                  <button className="small-button" disabled={busy} onClick={() => signIn('window')}>
                    Sign in…
                  </button>
                  <button className="small-button" disabled={busy} onClick={() => signIn('browser')} title="For providers that do not allow signing in inside an app, and for password managers">
                    Sign in with the browser
                  </button>
                  <span className="muted small">
                    {[
                      serverInfo.local && (serverInfo.registration ? 'with your email and password, or create an account' : 'with your email and password'),
                      ...serverInfo.providers.map((name) => `through ${name}`)
                    ]
                      .filter(Boolean)
                      .join(', ')}
                  </span>
                </>
              )}
            </SettingRow>
          )}
          {found && found.target.kind === 'server' && (
            <SettingRow label="Account">
              <code className={`selectable ${styles.path}`}>{found.target.user}</code>
            </SettingRow>
          )}
        </>
      ) : kind === 'folder' ? null : (
        <>
          <SettingRow label="Address">
            <input
              className={styles.input}
              type="url"
              value={webdav.url}
              placeholder="https://cloud.example.org/remote.php/dav/files/you/BrainSpace"
              onChange={(e) => {
                setWebdav({ ...webdav, url: e.target.value })
                reset()
              }}
            />
          </SettingRow>
          <SettingRow label="User">
            <input className={styles.input} value={webdav.user} autoComplete="off" onChange={(e) => setWebdav({ ...webdav, user: e.target.value })} />
          </SettingRow>
          <SettingRow label="Password">
            <input
              className={styles.input}
              type="password"
              value={webdav.password}
              placeholder="An app password, if your server offers them"
              onChange={(e) => setWebdav({ ...webdav, password: e.target.value })}
            />
            <button
              className="small-button"
              disabled={busy || !webdav.url.trim()}
              onClick={() =>
                work(async () => {
                  reset()
                  setFound(await window.api.syncInspect({ kind: 'webdav', ...webdav }))
                })
              }
            >
              Check
            </button>
          </SettingRow>
        </>
      )}

      {found && (
        <>
          <p className={`muted small ${styles.note}`}>
            {found.target.kind === 'server'
              ? found.exists
                ? 'This account has synced data. Enter its sync password or recovery key; the data is merged with what is on this device.'
                : 'Choose a sync password. Everything is encrypted with it on this device before it goes to the server, which cannot read it. It is not the password of your account.'
              : found.exists
              ? found.encrypted
                ? 'There is encrypted BrainSpace data here. Enter its sync password or recovery key to join; it is merged with what is on this device.'
                : 'There is BrainSpace data here. It is merged with what is on this device; a copy of your database is kept first.'
              : 'Nothing is here yet: this device starts the sync. Then connect your other devices to the same place.'}
          </p>
          {!found.exists && found.target.kind !== 'server' && (
            <SettingRow label="Encryption">
              <label className="switch">
                <input type="checkbox" checked={encrypt} onChange={(e) => setEncrypt(e.target.checked)} />
                <span className="switch-track" />
                {encrypt ? 'Encrypt with a password' : 'Off'}
              </label>
              <span className="muted small">Then nobody who can see the folder or server can read your cards.</span>
            </SettingRow>
          )}
          {needsPassword && (
            <SettingRow label="Sync password">
              <input
                className={styles.input}
                type="password"
                value={password}
                placeholder={creating ? 'Choose a sync password' : 'Sync password or recovery key'}
                onChange={(e) => setPassword(e.target.value)}
              />
              {creating && <input className={styles.input} type="password" value={repeat} placeholder="Repeat it" onChange={(e) => setRepeat(e.target.value)} />}
            </SettingRow>
          )}
          {creating && (
            <p className={`muted small ${styles.note}`}>
              You need this password on each device. If you lose it and the recovery key shown next, the data on the sync target
              cannot be read any more; what is on your devices stays.
            </p>
          )}
          <div className={styles.actions}>
            <button
              className="primary"
              disabled={busy || (needsPassword && !password) || mismatch}
              onClick={() =>
                work(async () => {
                  const target = found.target.kind === 'webdav' ? { ...found.target, password: webdav.password } : found.target
                  const connected = await window.api.syncConnect({ target, password: needsPassword ? password : null })
                  setStatus(connected.status)
                  setRecoveryKey(connected.recoveryKey)
                  reset()
                })
              }
            >
              {busy ? 'Connecting…' : found.exists ? 'Connect and merge' : 'Start syncing'}
            </button>
            {mismatch && <span className="muted small">The two passwords differ.</span>}
          </div>
        </>
      )}
    </section>
  )
}
