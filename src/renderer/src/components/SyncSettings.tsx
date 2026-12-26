import { Info, LogOut } from 'lucide-react'
import { lazy, Suspense, useEffect, useState } from 'react'
import { suggestPassphrase } from '../../../shared/passphrase'
import type { PluginInfo } from '../../../shared/plugins'
import { MIN_SYNC_PASSWORD, type SyncIdentities, type SyncInspect, type SyncInvitation, type SyncLibraryStatus, type SyncPlace, type SyncPlaceStatus, type SyncProvider, type SyncServerInfo, type SyncSession, type SyncStatus, type SyncStorage } from '../../../shared/sync'
import { formatSize } from './DeckFileDialogs'
import styles from '../css/SyncSettings.module.css'
import { useRun } from '../hooks'
import { isMobile } from '../platform'
import { SPACES_END_EVERYWHERE, useSharedSpaces } from '../sharedSpaces'
import type { Notify } from '../util'
import { Alert, AlertDescription } from './shadcn/alert'
import { Button } from './shadcn/button'
import { Input } from './shadcn/input'
import { PasswordInput } from './PasswordInput'
import { Spinner } from './shadcn/spinner'
import { Switch } from './shadcn/switch'
import { ToggleGroup, ToggleGroupItem } from './shadcn/toggle-group'
import { SettingRow, SettingsSection, SettingsSwitch } from './SettingsFields'
import { Modal } from './Modal'

const SyncDetails = lazy(() => import('./SyncProgress').then((m) => ({ default: m.SyncDetails })))

/** 'folder', 'webdav', or `plugin:<plug-in id>/<target id>` for a storage a plug-in provides. */
type Kind = string

const pluginKind = (pluginId: string, targetId: string): Kind => `plugin:${pluginId}/${targetId}`

const UNENCRYPTED =
  'Without a sync password your cards, notes, files and learning progress are stored on the sync target unencrypted: anyone who can open the folder or the server, the cloud provider included, can read and change them.'
const PASSWORD_HINT = `At least ${MIN_SYNC_PASSWORD} characters. A few unrelated words are easy to remember and hard to guess.`

const time = (at: number): string => new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const when = (iso: string): string => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

/** What is asked for after each start on a device without a keychain. */
const askedAfterStart = (status: Pick<SyncPlaceStatus, 'encrypted' | 'target'>): string =>
  [status.encrypted && 'the sync password', status.target?.kind === 'webdav' && 'the WebDAV password'].filter(Boolean).join(' and ')

/** What the status row says, and its color. */
function summary(status: SyncPlaceStatus): { text: string; look: string } {
  if (status.state === 'syncing') return { text: 'Syncing…', look: styles.busy }
  if (status.state === 'error') return { text: 'Not synced', look: styles.failed }
  if (!status.lastSync) return { text: 'Not synced yet', look: '' }
  return { text: status.pending ? `Changes waiting · last sync ${time(status.lastSync)}` : `Up to date · last sync ${time(status.lastSync)}`, look: styles.ok }
}

function connectLabel(exists: boolean, plain: boolean): string {
  if (exists) return plain ? 'Connect without encryption' : 'Connect and merge'
  return plain ? 'Start syncing without encryption' : 'Start syncing'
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
      {isMobile && (
        <Alert role="note">
          <Info aria-hidden />
          <AlertDescription>
            <p className={styles.note}>
              <b>Not synced on this device yet:</b> folders, spaces, notes, PDFs and other files. Decks from your other devices appear here at the top level.
            </p>
          </AlertDescription>
        </Alert>
      )}
      <PlaceSettings place="cloud" status={status.cloud} both={!!status.server.target} onStatus={setStatus} notify={notify} />
      {!isMobile && <PlaceSettings place="server" status={status.server} both={!!status.cloud.target} onStatus={setStatus} notify={notify} />}
      {!isMobile && (status.cloud.target || status.server.target) && <LibrarySettings library={status.library} onStatus={setStatus} notify={notify} />}
    </>
  )
}

const filesNote = ({ files, cloudApp }: SyncLibraryStatus): string => {
  if (!cloudApp) return 'Notes, PDFs with their highlights, and the other files in your notes folder. Folders and spaces are always synced.'
  if (files) return `Your notes folder is also in ${cloudApp}. When both sync the same file, you can get a second copy of it.`
  return `Your notes folder is in ${cloudApp}, which can bring it to your other computers. Turn this on to have your notes on devices without ${cloudApp} too. Folders and spaces are always synced.`
}

function countsOf(files: number, decks: number, cards: number): string {
  const parts = [
    files && `${files} notes and files`,
    decks && `${decks} ${decks === 1 ? 'deck' : 'decks'}`,
    cards && `${cards} ${cards === 1 ? 'card' : 'cards'}`
  ].filter((part) => typeof part === 'string')
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : (parts[0] ?? '')
}

function LibrarySettings({ library, onStatus, notify }: { library: SyncLibraryStatus; onStatus: (status: SyncStatus) => void; notify: Notify }) {
  const run = useRun(notify)
  const { files, folderMissing, left, emptied, heldBack } = library
  return (
    <SettingsSection title="Notes and files">
      <SettingRow label="Sync notes and files" description={filesNote(library)}>
        <SettingsSwitch checked={files} onCheckedChange={(on) => void run(async () => onStatus(await window.api.syncSetFiles(on)))} />
      </SettingRow>
      {folderMissing && (
        <Alert variant="destructive" className={styles.notice}>
          <Info aria-hidden />
          <AlertDescription>
            <p className={styles.note}>
              Your notes folder cannot be found, so folders, spaces, notes and files are not synced. Nothing is deleted on your other devices. Connect the
              disk it is on, or choose the folder again in the settings.
            </p>
          </AlertDescription>
        </Alert>
      )}
      {heldBack && heldBack.length > 0 && (
        <Alert className={styles.notice}>
          <Info aria-hidden />
          <AlertDescription className={styles.held}>
            <p className={styles.note}>
              Your cloud storage is not encrypted, so what you kept from {heldBack.join(', ')} is not sent there. Until you decide, your learning progress is not sent there either.
            </p>
            <Button variant="outline" size="sm" onClick={() => void run(async () => onStatus(await window.api.syncSendHeldBack()))}>
              Send without encryption
            </Button>
          </AlertDescription>
        </Alert>
      )}
      {emptied?.map(({ path, files, decks = 0, cards = 0 }) => (
        <Alert key={path} className={styles.notice}>
          <Info aria-hidden />
          <AlertDescription>
            <p className={styles.note}>
              {countsOf(files, decks, cards)} disappeared from the shared space {path}. They are in the Trash of this computer.
              {decks + cards > 0 ? ' Import the deck files there to bring decks back.' : ''}
            </p>
          </AlertDescription>
        </Alert>
      ))}
      {left.length > 0 && (
        <details className={`muted small ${styles.left}`}>
          <summary>
            {left.length} {left.length === 1 ? 'item is' : 'items are'} not synced. The rest is.
          </summary>
          <ul className={`selectable ${styles.skipped}`}>
            {left.map(({ path, reason }) => (
              <li key={`${path} ${reason}`}>
                {path}: {reason}
              </li>
            ))}
          </ul>
        </details>
      )}
    </SettingsSection>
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
  const { spaces } = useSharedSpaces()
  const spacesWarning = both && spaces.length ? ` ${SPACES_END_EVERYWHERE}` : ''
  const title = place === 'server' ? 'Sync server' : 'Sync'
  const [kind, setKind] = useState<Kind>('folder')
  const [plugins, setPlugins] = useState<PluginInfo[]>([])
  const [found, setFound] = useState<SyncInspect | null>(null)
  const [webdav, setWebdav] = useState({ url: '', user: '', password: '' })
  const [address, setAddress] = useState('')
  const [serverInfo, setServerInfo] = useState<SyncServerInfo | null>(null)
  const [signingIn, setSigningIn] = useState(false)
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
  const [signingOut, setSigningOut] = useState(false)
  const run = useRun(notify)

  useEffect(() => {
    if (place !== 'cloud') return
    const load = (): void => void window.api.plugins().then(setPlugins, () => {})
    load()
    return window.api.onPluginsChanged(load)
  }, [place])

  const pluginTargets = plugins.filter((p) => p.status === 'ok').flatMap((p) => p.syncTargets.map((target) => ({ plugin: p, target, kind: pluginKind(p.id, target.id) })))
  const chosenPlugin = pluginTargets.find((entry) => entry.kind === kind)

  /** Runs an action that takes a while, with the buttons disabled meanwhile. */
  const work = (action: () => Promise<unknown>): void => {
    setBusy(true)
    void run(action).finally(() => setBusy(false))
  }

  const signInAgain = (how: 'window' | 'browser'): void => {
    setSigningIn(true)
    work(async () => {
      try {
        setStatus(await window.api.syncSignInAgain(how))
      } finally {
        setSigningIn(false)
      }
    })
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
      <Button variant="outline" size="sm" onClick={suggest}>
        Suggest one
      </Button>
      {suggested && (
        <span className="small">
          Suggested: <code className={`selectable ${styles.path}`}>{suggested}</code> Note it down or keep it in a password manager:
          your other devices need it. You can also type one of your own.
        </span>
      )}
    </>
  )

  const recovery = recoveryKey && (
    <Alert className={styles.recovery}>
      <AlertDescription className={styles.recoveryBody}>
        <p>
          <b>Your recovery key.</b> It opens your synced data if you forget the sync password. Keep it somewhere safe: it is
          shown only now, and without the password and this key the data on the sync target cannot be read by anyone.
        </p>
        <code className={`selectable ${styles.key}`}>{recoveryKey}</code>
        <div className={styles.actions}>
        <Button
          variant="outline"
          size="sm"
          onClick={() =>
            void run(async () => {
              await window.api.copyText(recoveryKey)
              notify('Recovery key copied')
            })
          }
        >
          Copy
        </Button>
        <Button variant="outline" size="sm" onClick={() => setRecoveryKey(null)}>
          I have saved it
        </Button>
        </div>
      </AlertDescription>
    </Alert>
  )

  if (status.target) {
    const { text, look } = summary(status)
    const signsOut = place === 'server' && !status.signedOut
    const leaveLabel = signsOut ? 'Sign out' : 'Stop syncing'
    const confirmLeave = (
      <>
        <span className="muted small">
          {place === 'server'
            ? `This device signs out of the server${both ? ' and keeps syncing through your cloud storage' : ' and stops syncing'}. Your data here and on the server stays.${spacesWarning}`
            : `This device stops syncing here${both ? ' and keeps syncing with the server' : ''}. Your data here and on the sync target stays.`}
        </span>
        <Button
          variant="destructive"
          size="sm"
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
          {leaveLabel}
        </Button>
        <Button variant="outline" size="sm" onClick={() => setLeaving(false)}>
          Cancel
        </Button>
      </>
    )
    const askToLeave = (
      <Button className={signsOut ? styles.headerAction : undefined} variant="outline" size="sm" disabled={busy || leaving} onClick={() => setLeaving(true)}>
        {signsOut && <LogOut aria-hidden="true" />}
        {leaveLabel}…
      </Button>
    )
    const leave = leaving ? confirmLeave : askToLeave
    return (
      <SettingsSection title={title} actions={signsOut && askToLeave}>
        {signsOut && leaving && <div className={`${styles.actions} ${styles.footer}`}>{confirmLeave}</div>}
        {recovery}
        {status.locked && (
          <Alert className={styles.locked}>
            <AlertDescription className={styles.recoveryBody}>
              <p>
                {status.asksAfterStart
                  ? 'BrainSpace keeps no passwords on this device, as it has no keychain to use.'
                  : 'The keychain did not give BrainSpace the sync’s keys.'}{' '}
                Enter{' '}
                {[status.locked.syncPassword && 'the sync password (or the recovery key)', status.locked.webdavPassword && 'the WebDAV password']
                  .filter(Boolean)
                  .join(' and ')}{' '}
                to sync again.
              </p>
              <div className={styles.actions}>
                {status.locked.syncPassword && (
                  <PasswordInput className={styles.input} value={password} placeholder="Sync password or recovery key" onChange={(e) => setPassword(e.target.value)} />
                )}
                {status.locked.webdavPassword && (
                  <PasswordInput className={styles.input} value={webdavAgain} placeholder="WebDAV password" onChange={(e) => setWebdavAgain(e.target.value)} />
                )}
                <Button
                  size="sm"
                  disabled={busy || (status.locked.syncPassword && !password) || (status.locked.webdavPassword && !webdavAgain)}
                  onClick={() =>
                    work(async () => {
                      setStatus(await window.api.syncUnlock(place, { password: password || null, webdavPassword: webdavAgain || null }))
                      setPassword('')
                      setWebdavAgain('')
                    })
                  }
                >
                  {busy && <Spinner />}
                  Unlock
                </Button>
              </div>
            </AlertDescription>
          </Alert>
        )}
        {status.signedOut && (
          <Alert className={styles.locked}>
            <AlertDescription className={styles.recoveryBody}>
              <p>This device is signed out of the sync server. Sign in again to keep syncing: your data and the sync password stay as they are.</p>
              <div className={styles.actions}>
                {signingIn ? (
                  <>
                    <span className={`${styles.state} ${styles.busy}`}>Waiting for you to sign in…</span>
                    <Button variant="outline" size="sm" onClick={() => void window.api.syncStopSignIn()}>
                      Cancel
                    </Button>
                  </>
                ) : (
                  <>
                    <Button size="sm" disabled={busy} onClick={() => signInAgain('browser')}>
                      Sign in again…
                    </Button>
                    <Button
                      variant="link"
                      size="sm"
                      disabled={busy}
                      onClick={() => signInAgain('window')}
                      title="If the browser cannot reach this computer's address, e.g. in a locked-down browser"
                    >
                      or in a window of BrainSpace
                    </Button>
                  </>
                )}
              </div>
            </AlertDescription>
          </Alert>
        )}
        {status.target.kind === 'plugin' && status.target.problem && (
          <Alert variant="destructive">
            <AlertDescription className={styles.error}>{status.target.problem}</AlertDescription>
          </Alert>
        )}
        <SettingRow label={status.target.kind === 'folder' ? 'Folder' : status.target.kind === 'webdav' ? 'WebDAV' : status.target.kind === 'server' ? 'Server' : 'Sync target'}>
          <code className={`selectable ${styles.path}`}>
            {status.target.kind === 'folder'
              ? (status.target.label ?? status.target.path)
              : status.target.kind === 'plugin'
                ? `${status.target.label} (plug-in ${status.target.pluginName})`
                : `${status.target.url} (${status.target.user})`}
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
          {!status.encrypted && <span className="muted small">Anyone who can open the folder or server can read and change your cards.</span>}
          {status.encrypted && !changing && (
            <Button variant="outline" size="sm" onClick={() => setChanging(true)}>
              Change password
            </Button>
          )}
        </SettingRow>
        {changing && (
          <SettingRow label="New password">
            <PasswordInput className={styles.input} value={password} placeholder="New sync password" onChange={(e) => choose(e.target.value)} />
            <PasswordInput className={styles.input} value={repeat} placeholder="Repeat it" onChange={(e) => setRepeat(e.target.value)} />
            <Button
              variant="outline"
              size="sm"
              disabled={busy || password.length < MIN_SYNC_PASSWORD || password !== repeat}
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
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setChanging(false)
                reset()
              }}
            >
              Cancel
            </Button>
            {suggestion}
            <span className="muted small">
              {PASSWORD_HINT} The data stays encrypted with the same key: the recovery key and your other devices keep working,
              and someone who already got that key with the old password can still read it. If that is the worry, disconnect and
              start a new sync instead.
            </span>
          </SettingRow>
        )}
        <SettingRow label="Status">
          <span className={`${styles.state} ${look} ${status.progress ? styles.measured : ''}`}>{status.progress ? <Suspense fallback={text}><SyncDetails progress={status.progress} /></Suspense> : text}</span>
          <Button variant="outline" size="sm" disabled={busy || status.state === 'syncing'} onClick={() => work(async () => setStatus(await window.api.syncNow()))}>
            Sync now
          </Button>
        </SettingRow>
        {place === 'server' && status.target?.kind === 'server' && <SignIns unlocked={!status.locked} notify={notify} />}
        {place === 'server' && status.target?.kind === 'server' && <Invitations status={status} notify={notify} />}
        {place === 'server' && status.target?.kind === 'server' && <SignInMethods address={status.target.url} unlocked={!status.locked} notify={notify} />}
        {place === 'server' && status.target?.kind === 'server' && <ServerAccount address={status.target.url} unlocked={!status.locked} notify={notify} />}
        {status.error && !status.signedOut && status.error !== (status.target.kind === 'plugin' ? status.target.problem : null) && (
          <Alert variant="destructive">
            <AlertDescription className={styles.error}>{status.error}</AlertDescription>
          </Alert>
        )}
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
        <div className={`${styles.actions} ${styles.footer}`}>
          {!signsOut && leave}
          {place === 'server' && status.target?.kind === 'server' &&
            (signingOut ? (
              <>
                <span className="muted small">
                  Signs you out of the server on every device, this one too, and stops the sync with it here. Your data here and on the server
                  stays.{spacesWarning}
                </span>
                <Button
                  variant="destructive"
                  size="sm"
                  disabled={busy}
                  onClick={() =>
                    work(async () => {
                      setStatus(await window.api.syncSignOutEverywhere())
                      setSigningOut(false)
                      setLeaving(false)
                      setRecoveryKey(null)
                      reset()
                    })
                  }
                >
                  Sign out everywhere
                </Button>
                <Button variant="outline" size="sm" onClick={() => setSigningOut(false)}>
                  Cancel
                </Button>
              </>
            ) : (
              <Button variant="outline" size="sm" disabled={busy} onClick={() => setSigningOut(true)}>
                Sign out everywhere…
              </Button>
            ))}
        </div>
      </SettingsSection>
    )
  }

  // a new target with a password to choose: a server is always encrypted, a folder or WebDAV when wanted
  const creating = !!found && !found.exists && (encrypt || found.target.kind === 'server')
  const mismatch = creating && password !== repeat
  const tooShort = creating && password.length < MIN_SYNC_PASSWORD
  const needsPassword = found?.encrypted || creating
  const plain = !!found && !needsPassword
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
    <SettingsSection title={title}>
      <p className={`muted small ${styles.intro}`}>
        {place === 'server'
          ? `A BrainSpace sync server keeps your decks, cards, learning progress, spaces and notes the same on all your devices, and lets you share decks with other people. Everything is encrypted on this device before it goes there. ${
              both ? 'It gets everything your cloud storage gets; the two are kept the same.' : 'You can use it on its own or together with the sync through a folder, WebDAV or a plug-in’s storage: then both get everything.'
            }`
          : `Keeps your decks, cards, ${isMobile ? 'images and learning progress' : 'learning progress, spaces and notes'} the same on all your devices, through a folder that a cloud service keeps in sync (iCloud Drive, Dropbox, OneDrive, Syncthing, …)${
              isMobile ? ' or a WebDAV server such as Nextcloud' : ', a WebDAV server such as Nextcloud, or a storage a plug-in provides'
            }. BrainSpace works as before without it.`}
      </p>
      {place === 'cloud' && (
        <SettingRow label="Sync through">
          <ToggleGroup
            type="single"
            value={kind}
            aria-label="Sync through"
            onValueChange={(next) => {
              // a click on the chosen one would choose none
              if (!next) return
              setKind(next)
              reset()
            }}
          >
            <ToggleGroupItem value="folder">A folder</ToggleGroupItem>
            <ToggleGroupItem value="webdav">WebDAV</ToggleGroupItem>
            {pluginTargets.map((entry) => (
              <ToggleGroupItem key={entry.kind} value={entry.kind} title={`Provided by the plug-in ${entry.plugin.name}`}>
                {entry.target.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </SettingRow>
      )}

      {place === 'server' ? null : kind.startsWith('plugin:') ? (
        <SettingRow label={chosenPlugin?.target.label ?? 'Sync target'}>
          {chosenPlugin ? (
            <>
              <span className="muted small">
                Provided by the plug-in {chosenPlugin.plugin.name}. Set it up in the plug-in’s own settings (Settings, Plug-ins), then check it here.
              </span>
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() =>
                  work(async () => {
                    reset()
                    setFound(await window.api.syncInspect({ kind: 'plugin', pluginId: chosenPlugin.plugin.id, targetId: chosenPlugin.target.id }))
                  })
                }
              >
                Check
              </Button>
            </>
          ) : (
            <span className="muted small">This sync target’s plug-in is not running.</span>
          )}
        </SettingRow>
      ) : kind === 'folder' ? (
        <SettingRow label="Folder">
          {found && found.target.kind === 'folder' && <code className={`selectable ${styles.path}`}>{found.target.label ?? found.target.path}</code>}
          <Button
            variant="outline"
              size="sm"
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
          </Button>
        </SettingRow>
      ) : null}
      {place === 'server' ? (
        <>
          <SettingRow label="Address">
            <Input
              className={styles.input}
              type="url"
              value={address}
              placeholder="https://sync.example.org"
              // a check or sign-in under way answers for this address
              disabled={busy}
              onChange={(e) => {
                setAddress(e.target.value)
                setServerInfo(null)
                reset()
              }}
            />
            <Button variant="outline" size="sm" disabled={busy || !address.trim()} onClick={() => work(async () => setServerInfo(await window.api.syncServerInfo(address)))}>
              Check
            </Button>
          </SettingRow>
          {serverInfo && !found && (
            <SettingRow label="Account">
              {signingIn ? (
                <>
                  <span className={`${styles.state} ${styles.busy}`}>Waiting for you to sign in…</span>
                  <Button variant="outline" size="sm" onClick={() => void window.api.syncStopSignIn()}>
                    Cancel
                  </Button>
                </>
              ) : (
                <>
                  <Button size="sm" disabled={busy} onClick={() => signIn('browser')}>
                    Sign in…
                  </Button>
                  <Button variant="link" size="sm" disabled={busy} onClick={() => signIn('window')} title="If the browser cannot reach this computer's address, e.g. in a locked-down browser">
                    or in a window of BrainSpace
                  </Button>
                  <span className="muted small">
                    {[
                      serverInfo.local && (serverInfo.registration ? 'with your email and password, or create an account' : 'with your email and password'),
                      ...serverInfo.providers.map((p) => `through ${p.name}${p.available ? '' : ' (the server cannot reach it just now)'}`)
                    ]
                      .filter(Boolean)
                      .join(', ')}
                  </span>
                </>
              )}
            </SettingRow>
          )}
          {serverInfo?.registrationMode === 'invite' && (
            <p className={`muted small ${styles.note}`}>This server makes accounts only with an invite link from an administrator.</p>
          )}
          {serverInfo?.registrationMode === 'approval' && (
            <p className={`muted small ${styles.note}`}>
              Anyone may create an account here, but it signs in only once an administrator approves it.
            </p>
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
            <Input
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
            <Input
              className={styles.input}
              value={webdav.user}
              autoComplete="off"
              onChange={(e) => {
                setWebdav({ ...webdav, user: e.target.value })
                reset()
              }}
            />
          </SettingRow>
          <SettingRow label="Password">
            <PasswordInput
              className={styles.input}
              value={webdav.password}
              placeholder="An app password, if your server offers them"
              onChange={(e) => {
                setWebdav({ ...webdav, password: e.target.value })
                reset()
              }}
            />
            <Button
              variant="outline"
              size="sm"
              disabled={busy || !webdav.url.trim()}
              onClick={() =>
                work(async () => {
                  reset()
                  setFound(await window.api.syncInspect({ kind: 'webdav', ...webdav }))
                })
              }
            >
              Check
            </Button>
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
                : 'There is BrainSpace data here, and it is not encrypted. It is merged with what is on this device; a copy of your database is kept first.'
              : 'Nothing is here yet: this device starts the sync. Then connect your other devices to the same place.'}
          </p>
          {!found.exists && found.target.kind !== 'server' && (
            <SettingRow label="Encryption">
              <label className={styles.toggle}>
                <Switch checked={encrypt} onCheckedChange={setEncrypt} />
                {encrypt ? 'Encrypt with a password' : 'Off'}
              </label>
              <span className="muted small">Then nobody who can see the folder or server can read your cards.</span>
            </SettingRow>
          )}
          {needsPassword && (
            <SettingRow label="Sync password">
              <PasswordInput
                className={styles.input}
                value={password}
                placeholder={creating ? 'Choose a sync password' : 'Sync password or recovery key'}
                onChange={(e) => choose(e.target.value)}
              />
              {creating && <PasswordInput className={styles.input} value={repeat} placeholder="Repeat it" onChange={(e) => setRepeat(e.target.value)} />}
              {creating && suggestion}
              {creating && <span className="muted small">{PASSWORD_HINT}</span>}
            </SettingRow>
          )}
          {plain && <p className={`small ${styles.warning}`}>{UNENCRYPTED}</p>}
          {creating && (
            <p className={`muted small ${styles.note}`}>
              You need this password on each device. If you lose it and the recovery key shown next, the data on the sync target
              cannot be read any more; what is on your devices stays.
            </p>
          )}
          <div className={styles.actions}>
            <Button
              disabled={busy || (needsPassword && !password) || mismatch || tooShort}
              onClick={() =>
                work(async () => {
                  const target = found.target.kind === 'webdav' ? { ...found.target, password: webdav.password } : found.target
                  const connected = await window.api.syncConnect(needsPassword ? { target, password } : { target, password: null, unencrypted: true })
                  setStatus(connected.status)
                  setRecoveryKey(connected.recoveryKey)
                  reset()
                })
              }
            >
              {busy && <Spinner />}
              {busy ? 'Connecting…' : connectLabel(found.exists, plain)}
            </Button>
            {mismatch && <span className="muted small">The two passwords differ.</span>}
          </div>
        </>
      )}
    </SettingsSection>
  )
}

/** The decks offered to this account on the server: accept or decline, and block the one who offered. */
function Invitations({ status, notify }: { status: SyncPlaceStatus; notify: Notify }) {
  const [open, setOpen] = useState(false)
  const [list, setList] = useState<SyncInvitation[] | null>(null)
  const [blocked, setBlocked] = useState<string[]>([])
  const run = useRun(notify)
  useEffect(() => {
    void run(async () => {
      setList(await window.api.syncInvitations())
      setBlocked(await window.api.syncBlocked())
    })
  }, [run, status])
  if (!list) return null
  const role = (r: string): string => (r === 'write' ? 'can edit' : r === 'read' ? 'can read' : 'take over')
  return (
    <SettingRow label="Invitations">
      {list.length + blocked.length === 0 ? (
        <span className="muted small">None waiting.</span>
      ) : (
        <>
          <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
            {list.length > 0 ? `${list.length} waiting…` : `${blocked.length} blocked…`}
          </Button>
          {open && (
            <Modal
              title="Invitations"
              onClose={() => setOpen(false)}
              footer={
                <>
                  <span className="spacer" />
                  <Button variant="outline" onClick={() => setOpen(false)}>
                    Done
                  </Button>
                </>
              }
            >
              {list.length === 0 && blocked.length === 0 ? (
                <span className="muted small">None waiting.</span>
              ) : (
                <ul className={styles.sessions}>
          {list.map((i) => (
            <li key={`${i.owner}/${i.doc}`} className={styles.session}>
              <span className={styles.sessionInfo}>
                <span>{i.deckName ? `“${i.deckName}” from ${i.owner}` : `A deck from ${i.owner}`}</span>
                <span className="muted small">
                  {role(i.role)}, offered {when(new Date(i.invitedAt).toISOString())}
                </span>
              </span>
              <span className={styles.actions}>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    void run(async () => {
                      setList(await window.api.syncAcceptInvitation(i.owner, i.doc))
                      notify(`Accepted ${i.deckName ? `“${i.deckName}” ` : 'the deck '}from ${i.owner}. It syncs now.`)
                    })
                  }
                >
                  Accept
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void run(async () => setList(await window.api.syncDeclineInvitation(i.owner, i.doc)))}
                >
                  Decline
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  title={`They then answer like a name without an account when they look you up, invite or share with you`}
                  onClick={() =>
                    void run(async () => {
                      setBlocked(await window.api.syncBlockUser(i.owner))
                      setList(await window.api.syncInvitations())
                      notify(`Blocked ${i.owner}`)
                    })
                  }
                >
                  Block
                </Button>
              </span>
            </li>
          ))}
          {blocked.map((name) => (
            <li key={name} className={styles.session}>
              <span className={styles.sessionInfo}>
                <span>{name}</span>
                <span className="muted small">blocked</span>
              </span>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void run(async () => setBlocked(await window.api.syncUnblockUser(name)))}
              >
                Unblock
              </Button>
            </li>
          ))}
                </ul>
              )}
            </Modal>
          )}
        </>
      )}
    </SettingRow>
  )
}

/** The account on the sync server: how much its decks hold there, and the account page in the browser. */
function ServerAccount({ address, unlocked, notify }: { address: string; unlocked: boolean; notify: Notify }) {
  const [store, setStore] = useState<SyncStorage | null>(null)
  const run = useRun(notify)
  useEffect(() => {
    if (unlocked) void run(async () => setStore(await window.api.syncStorage()))
  }, [run, unlocked])
  return (
    <>
      <SettingRow label="Storage on the server">
        <span>{store ? `${formatSize(store.usedBytes)}${store.quotaBytes ? ` of ${formatSize(store.quotaBytes)}` : ' (no limit)'}` : '…'}</span>
      </SettingRow>
      <SettingRow label="Account page">
        <Button variant="outline" size="sm" onClick={() => void window.api.openExternal(`${address}/account`)}>
          Manage account…
        </Button>
        <span className="muted small">Opens {address}/account in the browser: profile, devices, sign-in methods, storage and decks.</span>
      </SettingRow>
    </>
  )
}

/** The account's ways to sign in on the server: the password, the linked providers, and links to change them. */
function SignInMethods({ address, unlocked, notify }: { address: string; unlocked: boolean; notify: Notify }) {
  const [ways, setWays] = useState<SyncIdentities | null>(null)
  const [providers, setProviders] = useState<SyncProvider[]>([])
  const [changing, setChanging] = useState(false)
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [repeat, setRepeat] = useState('')
  const run = useRun(notify)
  useEffect(() => {
    if (!unlocked) return
    void run(async () => {
      setWays(await window.api.syncIdentities())
      setProviders((await window.api.syncServerInfo(address)).providers)
    })
    // setting a password and linking or unlinking a provider finish in the browser: coming back shows the result
    const reload = (): void => void window.api.syncIdentities().then(setWays, () => {})
    window.addEventListener('focus', reload)
    return () => window.removeEventListener('focus', reload)
  }, [run, address, unlocked])
  if (!ways) return null
  const linked = new Set(ways.identities.map((i) => i.provider))
  return (
    <SettingRow label="Sign-in methods">
      <ul className={styles.sessions}>
        <li className={styles.session}>
          <span className={styles.sessionInfo}>
            <span>Password</span>
            <span className="muted small">{ways.password ? 'set' : 'not set yet'}</span>
          </span>
          {ways.password ? (
            changing ? (
              <span className={styles.actions}>
                <PasswordInput className={styles.input} value={current} placeholder="Current password" onChange={(e) => setCurrent(e.target.value)} />
                <PasswordInput className={styles.input} value={next} placeholder="New password" onChange={(e) => setNext(e.target.value)} />
                <PasswordInput className={styles.input} value={repeat} placeholder="Repeat it" onChange={(e) => setRepeat(e.target.value)} />
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!current || next.length < MIN_SYNC_PASSWORD || next !== repeat}
                  onClick={() =>
                    void run(async () => {
                      await window.api.syncChangeAccountPassword(current, next)
                      setWays(await window.api.syncIdentities())
                      setChanging(false)
                      setCurrent('')
                      setNext('')
                      setRepeat('')
                      notify('Password changed. Your other devices were signed out.')
                    })
                  }
                >
                  Save
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setChanging(false)
                    setCurrent('')
                    setNext('')
                    setRepeat('')
                  }}
                >
                  Cancel
                </Button>
              </span>
            ) : (
              <Button variant="outline" size="sm" onClick={() => setChanging(true)}>
                Change password…
              </Button>
            )
          ) : (
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                void run(async () => {
                  await window.api.syncPasswordLink()
                  notify('Opened in the browser: set a password there.')
                })
              }
            >
              Set password…
            </Button>
          )}
        </li>
        {ways.identities.map((i) => (
          <li key={i.id} className={styles.session}>
            <span className={styles.sessionInfo}>
              <span>{i.name}</span>
              <span className="muted small">linked through {i.provider || 'a provider the server no longer has'}</span>
            </span>
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                void run(async () => {
                  await window.api.syncUnlinkIdentity(i.id)
                  notify('Opened in the browser: unlink it there.')
                })
              }
            >
              Unlink…
            </Button>
          </li>
        ))}
        {providers
          .filter((p) => p.available && !linked.has(p.id))
          .map((p) => (
            <li key={p.id} className={styles.session}>
              <span className={styles.sessionInfo}>
                <span>{p.name}</span>
                <span className="muted small">not linked yet</span>
              </span>
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  void run(async () => {
                    await window.api.syncLinkIdentity(p.id)
                    notify('Opened in the browser: sign in there to link it.')
                  })
                }
              >
                Link…
              </Button>
            </li>
          ))}
      </ul>
    </SettingRow>
  )
}

/** The account's sign-ins on the sync server: each device with when it began and was last used, and how to end one. */
function SignIns({ unlocked, notify }: { unlocked: boolean; notify: Notify }) {
  const [open, setOpen] = useState(false)
  const [list, setList] = useState<SyncSession[] | null>(null)
  const run = useRun(notify)
  useEffect(() => {
    if (unlocked) void run(async () => setList(await window.api.syncSessions()))
  }, [run, unlocked])
  if (!list) return null
  return (
    <SettingRow label="Sign-ins">
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        {list.length} {list.length === 1 ? 'device' : 'devices'}…
      </Button>
      {open && (
        <Modal
          title="Sign-ins"
          onClose={() => setOpen(false)}
          footer={
            <>
              <span className="spacer" />
              <Button variant="outline" onClick={() => setOpen(false)}>
                Done
              </Button>
            </>
          }
        >
          <ul className={styles.sessions}>
            {list.map((s) => (
              <li key={s.id} className={styles.session}>
                <span className={styles.sessionInfo}>
                  <span>{s.name || 'Unnamed device'}</span>
                  {s.current && <span className={styles.current}>This device</span>}
                  <span className="muted small">
                    began {s.createdAt ? when(s.createdAt) : 'a while ago'}, last used {s.lastUsedAt ? when(s.lastUsedAt) : 'a while ago'}
                  </span>
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    void run(async () => {
                      setList(await window.api.syncEndSession(s.id))
                      notify(s.current ? 'This device was signed out. Sign in again to sync with the server.' : `Signed out ${s.name || 'that device'}.`)
                    })
                  }
                >
                  Sign out
                </Button>
              </li>
            ))}
          </ul>
        </Modal>
      )}
    </SettingRow>
  )
}
