import { useEffect, useState } from 'react'
import { suggestPassphrase } from '../../../shared/passphrase'
import { MIN_SYNC_PASSWORD, type SyncInspect, type SyncStatus } from '../../../shared/sync'
import styles from '../css/SyncSettings.module.css'
import { useRun } from '../hooks'
import type { Notify } from '../util'
import { SettingRow, SettingsSection } from './SettingsFields'
import { Segmented } from './ui'

type Kind = 'folder' | 'webdav'

const UNENCRYPTED =
  'Without a sync password your cards, images and learning progress are stored on the sync target unencrypted: anyone who can open the folder or the server, the cloud provider included, can read and change them.'
const PASSWORD_HINT = `At least ${MIN_SYNC_PASSWORD} characters. A few unrelated words are easy to remember and hard to guess.`

const time = (at: number): string => new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

/** What is asked for after each start on a device without a keychain. */
const askedAfterStart = (status: Pick<SyncStatus, 'encrypted' | 'target'>): string =>
  [status.encrypted && 'the sync password', status.target?.kind === 'webdav' && 'the WebDAV password'].filter(Boolean).join(' and ')

/** What the status row says, and its color. */
function summary(status: SyncStatus): { text: string; look: string } {
  if (status.state === 'syncing') return { text: 'Syncing…', look: styles.busy }
  if (status.state === 'error') return { text: 'Not synced', look: styles.failed }
  if (!status.lastSync) return { text: 'Not synced yet', look: '' }
  return { text: status.pending ? `Changes waiting · last sync ${time(status.lastSync)}` : `Up to date · last sync ${time(status.lastSync)}`, look: styles.ok }
}

function connectLabel(exists: boolean, plain: boolean): string {
  if (exists) return plain ? 'Connect without encryption' : 'Connect and merge'
  return plain ? 'Start syncing without encryption' : 'Start syncing'
}

/** The Settings section for syncing across devices: choose a folder or a WebDAV server, see the status, disconnect. */
export function SyncSettings({ notify }: { notify: Notify }) {
  const [status, setStatus] = useState<SyncStatus | null>(null)
  const [kind, setKind] = useState<Kind>('folder')
  const [found, setFound] = useState<SyncInspect | null>(null)
  const [webdav, setWebdav] = useState({ url: '', user: '', password: '' })
  const [encrypt, setEncrypt] = useState(false)
  const [password, setPassword] = useState('')
  const [repeat, setRepeat] = useState('')
  /** A password BrainSpace suggested, shown in clear so it can be noted. */
  const [suggested, setSuggested] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [recoveryKey, setRecoveryKey] = useState<string | null>(null)
  const [changing, setChanging] = useState(false)
  const [webdavAgain, setWebdavAgain] = useState('')
  const [leaving, setLeaving] = useState(false)
  const run = useRun(notify)

  useEffect(() => {
    void run(async () => setStatus(await window.api.syncStatus()))
    return window.api.onSyncStatus(setStatus)
  }, [run])

  /** Runs an action that takes a while, with the buttons disabled meanwhile. */
  const work = (action: () => Promise<unknown>): void => {
    setBusy(true)
    void run(action).finally(() => setBusy(false))
  }

  const reset = (): void => {
    setFound(null)
    setPassword('')
    setRepeat('')
    setSuggested(null)
    setEncrypt(false)
  }

  const choose = (value: string): void => {
    setPassword(value)
    setSuggested(null)
  }

  const suggest = (): void => {
    const passphrase = suggestPassphrase()
    setPassword(passphrase)
    setRepeat(passphrase)
    setSuggested(passphrase)
  }

  const suggestion = (
    <>
      <button className="small-button" onClick={suggest}>
        Suggest one
      </button>
      {suggested && (
        <span className="small">
          Suggested: <code className={`selectable ${styles.path}`}>{suggested}</code> Note it down or keep it in a password manager:
          your other devices need it. You can also type one of your own.
        </span>
      )}
    </>
  )

  if (!status) return null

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
      <SettingsSection title="Sync">
        {recovery}
        {status.locked && (
          <div className={styles.locked}>
            <p className="small">
              BrainSpace keeps no passwords on this device, as it has no keychain to use. Enter{' '}
              {[status.locked.syncPassword && 'the sync password (or the recovery key)', status.locked.webdavPassword && 'the WebDAV password']
                .filter(Boolean)
                .join(' and ')}{' '}
              to sync again.
            </p>
            <div className={styles.actions}>
              {status.locked.syncPassword && (
                <input className={styles.input} type="password" value={password} placeholder="Sync password or recovery key" onChange={(e) => setPassword(e.target.value)} />
              )}
              {status.locked.webdavPassword && (
                <input className={styles.input} type="password" value={webdavAgain} placeholder="WebDAV password" onChange={(e) => setWebdavAgain(e.target.value)} />
              )}
              <button
                className="primary"
                disabled={busy || (status.locked.syncPassword && !password) || (status.locked.webdavPassword && !webdavAgain)}
                onClick={() =>
                  work(async () => {
                    setStatus(await window.api.syncUnlock({ password: password || null, webdavPassword: webdavAgain || null }))
                    setPassword('')
                    setWebdavAgain('')
                  })
                }
              >
                Unlock
              </button>
            </div>
          </div>
        )}
        <SettingRow label={status.target.kind === 'folder' ? 'Folder' : 'WebDAV'}>
          <code className={`selectable ${styles.path}`}>
            {status.target.kind === 'folder' ? status.target.path : `${status.target.url} (${status.target.user})`}
          </code>
        </SettingRow>
        <SettingRow label="Encryption">
          <span>{status.encrypted ? 'Encrypted with your sync password' : 'Not encrypted'}</span>
          {!status.encrypted && <span className="muted small">Anyone who can open the folder or server can read and change your cards.</span>}
          {status.encrypted && !changing && (
            <button className="small-button" onClick={() => setChanging(true)}>
              Change password
            </button>
          )}
        </SettingRow>
        {changing && (
          <SettingRow label="New password">
            <input className={styles.input} type="password" value={password} placeholder="New sync password" onChange={(e) => choose(e.target.value)} />
            <input className={styles.input} type="password" value={repeat} placeholder="Repeat it" onChange={(e) => setRepeat(e.target.value)} />
            <button
              className="small-button"
              disabled={busy || password.length < MIN_SYNC_PASSWORD || password !== repeat}
              onClick={() =>
                work(async () => {
                  setStatus(await window.api.syncChangePassword(password))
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
            {suggestion}
            <span className="muted small">{PASSWORD_HINT}</span>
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
        {status.asksAfterStart && !status.locked && (
          <p className={`muted small ${styles.note}`}>
            This device has no keychain that BrainSpace can use, and BrainSpace keeps passwords and keys nowhere else: after each start
            it asks for {askedAfterStart(status)} again. On Linux, a keychain such as GNOME Keyring or KWallet keeps them for you.
          </p>
        )}
        {status.skipped.length > 0 && (
          <details className={`muted small ${styles.note}`}>
            <summary>
              {status.skipped.length} {status.skipped.length === 1 ? 'entry' : 'entries'} from your other devices could not be used
              here and {status.skipped.length === 1 ? 'was' : 'were'} left out. The rest is synced.
            </summary>
            <ul className={`selectable ${styles.skipped}`}>
              {status.skipped.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </details>
        )}
        <div className={styles.actions}>
          {leaving ? (
            <>
              <span className="muted small">This device stops syncing. Your data here and on the sync target stays.</span>
              <button
                className="small-button danger"
                disabled={busy}
                onClick={() =>
                  work(async () => {
                    setStatus(await window.api.syncDisconnect())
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
      </SettingsSection>
    )
  }

  const creating = !found?.exists && encrypt
  const mismatch = creating && password !== repeat
  const tooShort = creating && password.length < MIN_SYNC_PASSWORD
  const needsPassword = found?.encrypted || creating
  const plain = !!found && !needsPassword
  return (
    <SettingsSection title="Sync">
      <p className={`muted small ${styles.intro}`}>
        Keeps your decks, cards, images and learning progress the same on all your devices, through a folder that a
        cloud service keeps in sync (iCloud Drive, Dropbox, OneDrive, Syncthing, …) or a WebDAV server such as Nextcloud.
        BrainSpace works as before without it. Settings and assistant conversations are not synced.
      </p>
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

      {kind === 'folder' ? (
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
      ) : (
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
            {found.exists
              ? found.encrypted
                ? 'There is encrypted BrainSpace data here. Enter its sync password or recovery key to join; it is merged with what is on this device.'
                : 'There is BrainSpace data here, and it is not encrypted. It is merged with what is on this device; a copy of your database is kept first.'
              : 'Nothing is here yet: this device starts the sync. Then connect your other devices to the same place.'}
          </p>
          {!found.exists && (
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
                placeholder={found.encrypted ? 'Sync password or recovery key' : 'Choose a sync password'}
                onChange={(e) => choose(e.target.value)}
              />
              {!found.exists && <input className={styles.input} type="password" value={repeat} placeholder="Repeat it" onChange={(e) => setRepeat(e.target.value)} />}
              {!found.exists && suggestion}
              {!found.exists && <span className="muted small">{PASSWORD_HINT}</span>}
            </SettingRow>
          )}
          {plain && <p className={`small ${styles.warning}`}>{UNENCRYPTED}</p>}
          {!found.exists && encrypt && (
            <p className={`muted small ${styles.note}`}>
              You need this password on each device. If you lose it and the recovery key shown next, the data on the sync target
              cannot be read any more; what is on your devices stays.
            </p>
          )}
          <div className={styles.actions}>
            <button
              className="primary"
              disabled={busy || (needsPassword && !password) || mismatch || tooShort}
              onClick={() =>
                work(async () => {
                  const target = kind === 'webdav' && found.target.kind === 'webdav' ? { ...found.target, password: webdav.password } : found.target
                  const connected = await window.api.syncConnect(needsPassword ? { target, password } : { target, password: null, unencrypted: true })
                  setStatus(connected.status)
                  setRecoveryKey(connected.recoveryKey)
                  reset()
                })
              }
            >
              {busy ? 'Connecting…' : connectLabel(found.exists, plain)}
            </button>
            {mismatch && <span className="muted small">The two passwords differ.</span>}
          </div>
        </>
      )}
    </SettingsSection>
  )
}
