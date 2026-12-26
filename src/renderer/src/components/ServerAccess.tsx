import { Check, Copy } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { suggestPassphrase } from '../../../shared/passphrase'
import { MIN_SYNC_PASSWORD, type SyncInspect, type SyncServerInfo, type SyncStatus } from '../../../shared/sync'
import styles from '../css/ServerAccess.module.css'
import { errorMessage, type Notify } from '../util'
import { PasswordInput } from './PasswordInput'
import { Button } from './shadcn/button'
import { Spinner } from './shadcn/spinner'

type SignInPlace = 'browser' | 'window'

export const hostOf = (url: string): string => url.replace(/^https?:\/\//, '')

export function useWork(): { busy: boolean; error: string; work: (action: () => Promise<unknown>) => void } {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const work = useCallback((action: () => Promise<unknown>): void => {
    setBusy(true)
    setError('')
    action()
      .catch((e: unknown) => setError(errorMessage(e)))
      .finally(() => setBusy(false))
  }, [])
  return { busy, error, work }
}

export function Failure({ children }: { children: string }) {
  return children ? (
    <p role="alert" className={styles.error}>
      {children}
    </p>
  ) : null
}

function SignIn({ label, onSignIn }: { label: string; onSignIn: (how: SignInPlace) => Promise<void> }) {
  const { busy, error, work } = useWork()
  const isWaiting = useRef(false)
  useEffect(
    () => () => {
      if (isWaiting.current) void window.api.syncStopSignIn().catch(() => {})
    },
    []
  )
  const start = (how: SignInPlace): void =>
    work(async () => {
      isWaiting.current = true
      try {
        await onSignIn(how)
      } finally {
        isWaiting.current = false
      }
    })
  if (busy)
    return (
      <div className={styles.actions}>
        <span role="status" className={styles.waiting}>
          <Spinner /> Go on in your browser
        </span>
        <Button type="button" size="sm" variant="outline" onClick={() => void window.api.syncStopSignIn()}>
          Stop waiting
        </Button>
      </div>
    )
  return (
    <>
      <div className={styles.actions}>
        <Button type="button" autoFocus onClick={() => start('browser')}>
          {label}
        </Button>
        <Button type="button" variant="link" size="sm" onClick={() => start('window')}>
          or in a window of BrainSpace
        </Button>
      </div>
      <Failure>{error}</Failure>
    </>
  )
}

const ACCOUNTS: Record<string, string> = {
  open: 'No account yet? Create one there.',
  approval: 'No account yet? Create one there. It works once an administrator lets you in.'
}

const accountHint = (info: SyncServerInfo): string =>
  ACCOUNTS[info.registrationMode ?? (info.registration ? 'open' : '')] ?? 'No account yet? Ask whoever sent you the link.'

function RecoveryKey({ value, notify, onSaved }: { value: string; notify: Notify; onSaved: () => void }) {
  const { error, work } = useWork()
  return (
    <div className={styles.step}>
      <p>
        <b>Save your recovery key.</b> It opens your data if you forget the sync password. It is shown only now.
      </p>
      <code className={`selectable ${styles.key}`}>{value}</code>
      <div className={styles.actions}>
        <Button
          type="button"
          variant="outline"
          onClick={() =>
            work(async () => {
              await window.api.copyText(value)
              notify('Recovery key copied')
            })
          }
        >
          <Copy /> Copy
        </Button>
        <Button type="button" onClick={onSaved}>
          I have saved it
        </Button>
      </div>
      <Failure>{error}</Failure>
    </div>
  )
}

function SyncPassword({ found, onBusy, onOtherAccount, onConnected }: { found: SyncInspect; onBusy: (busy: boolean) => void; onOtherAccount: () => void; onConnected: (recoveryKey: string | null) => void }) {
  const [password, setPassword] = useState('')
  const [repeat, setRepeat] = useState('')
  const [suggested, setSuggested] = useState('')
  const { busy, error, work } = useWork()
  const isNew = !found.exists
  const isReady = isNew ? password.length >= MIN_SYNC_PASSWORD && password === repeat : password !== ''
  useEffect(() => onBusy(busy), [busy, onBusy])
  const submit = (e: FormEvent): void => {
    e.preventDefault()
    if (busy || !isReady) return
    work(async () => onConnected((await window.api.syncConnect({ target: found.target, password })).recoveryKey))
  }
  const suggest = (): void => {
    const phrase = suggestPassphrase()
    setPassword(phrase)
    setRepeat(phrase)
    setSuggested(phrase)
  }
  return (
    <form className={styles.step} onSubmit={submit}>
      {found.target.kind === 'server' && (
        <p className={styles.signedIn}>
          <Check aria-hidden /> Signed in as <b className="selectable">{found.target.user}</b>
          <Button type="button" variant="link" size="sm" disabled={busy} onClick={onOtherAccount}>
            Sign in differently
          </Button>
        </p>
      )}
      <p>
        {isNew ? (
          <>
            <b>Now choose a sync password.</b> It encrypts your data. Do not use the password of your account.
          </>
        ) : (
          <>
            <b>Now enter your sync password</b> from your other device, or your recovery key. It is not the password of your account.
          </>
        )}
      </p>
      <PasswordInput autoFocus value={password} disabled={busy} aria-label="Sync password" placeholder={isNew ? `At least ${MIN_SYNC_PASSWORD} characters` : 'Sync password'} onChange={(e) => setPassword(e.target.value)} />
      {isNew && <PasswordInput value={repeat} disabled={busy} aria-label="Repeat the sync password" placeholder="Repeat it" onChange={(e) => setRepeat(e.target.value)} />}
      {suggested && password === suggested && (
        <p>
          Keep this: <code className="selectable">{suggested}</code>
        </p>
      )}
      <div className={styles.actions}>
        <Button type="submit" disabled={busy || !isReady}>
          {busy && <Spinner />} {busy ? 'Connecting…' : 'Connect'}
        </Button>
        {isNew && !busy && (
          <Button type="button" variant="outline" onClick={suggest}>
            Suggest one
          </Button>
        )}
        {isNew && repeat !== '' && password !== repeat && <span className={styles.hint}>The two differ.</span>}
      </div>
      <Failure>{error}</Failure>
    </form>
  )
}

interface ConnectServerProps {
  url: string
  signedIn: SyncInspect | null
  isAgreed: boolean
  onAgree: () => void
  notify: Notify
  onHold: (held: boolean) => void
  onConnected: () => void
}

export function ConnectServer({ url, signedIn, isAgreed, onAgree, notify, onHold, onConnected }: ConnectServerProps) {
  const [info, setInfo] = useState<SyncServerInfo | null>(null)
  const [found, setFound] = useState(signedIn)
  const [recoveryKey, setRecoveryKey] = useState<string | null>(null)
  const [connecting, setConnecting] = useState(false)
  const { busy, error, work } = useWork()
  const look = useCallback(() => work(async () => setInfo(await window.api.syncServerInfo(url))), [work, url])
  useEffect(() => {
    if (isAgreed) look()
  }, [isAgreed, look])
  useEffect(() => onHold(connecting || recoveryKey !== null), [onHold, connecting, recoveryKey])
  useEffect(() => () => onHold(false), [onHold])

  if (recoveryKey !== null) return <RecoveryKey value={recoveryKey} notify={notify} onSaved={onConnected} />
  if (found) return <SyncPassword found={found} onBusy={setConnecting} onOtherAccount={() => setFound(null)} onConnected={(key) => (key === null ? onConnected() : setRecoveryKey(key))} />
  const place = (
    <p>
      This space is on <b className="selectable">{hostOf(url)}</b>.
    </p>
  )
  if (!isAgreed)
    return (
      <div className={styles.step}>
        {place}
        <div className={styles.actions}>
          <Button type="button" autoFocus onClick={onAgree}>
            Continue
          </Button>
        </div>
      </div>
    )
  if (!info)
    return (
      <div className={styles.step}>
        {place}
        {busy ? (
          <p role="status" className={styles.waiting}>
            <Spinner /> Looking for the server…
          </p>
        ) : (
          <>
            <Failure>{error}</Failure>
            <div className={styles.actions}>
              <Button type="button" variant="outline" onClick={look}>
                Try again
              </Button>
            </div>
          </>
        )}
      </div>
    )
  return (
    <div className={styles.step}>
      {place}
      <p className={styles.hint}>All your decks and notes will sync with it too, encrypted.</p>
      <SignIn label="Sign in…" onSignIn={async (how) => setFound(await window.api.syncSignIn(url, how))} />
      <p className={styles.hint}>{accountHint(info)}</p>
    </div>
  )
}

export function UnlockServer({ status, onUnlocked }: { status: SyncStatus; onUnlocked: () => void }) {
  const [password, setPassword] = useState('')
  const { busy, error, work } = useWork()
  if (status.server.signedOut)
    return (
      <div className={styles.step}>
        <p>You are signed out of the sync server.</p>
        <SignIn
          label="Sign in again…"
          onSignIn={async (how) => {
            await window.api.syncSignInAgain(how)
            onUnlocked()
          }}
        />
      </div>
    )
  return (
    <form
      className={styles.step}
      onSubmit={(e) => {
        e.preventDefault()
        if (busy || !password) return
        work(async () => {
          await window.api.syncUnlock('server', { password, webdavPassword: null })
          onUnlocked()
        })
      }}
    >
      <p>Sync is locked. Enter your sync password or recovery key, not the password of your account.</p>
      <PasswordInput autoFocus value={password} disabled={busy} aria-label="Sync password" placeholder="Sync password" onChange={(e) => setPassword(e.target.value)} />
      <div className={styles.actions}>
        <Button type="submit" disabled={busy || !password}>
          {busy && <Spinner />} Unlock
        </Button>
      </div>
      <Failure>{error}</Failure>
    </form>
  )
}

export function TurnFilesOn({ onDone }: { onDone: () => void }) {
  const { busy, error, work } = useWork()
  return (
    <Step text="Shared spaces need “Sync notes and files”. It is off.">
      <Button
        type="button"
        disabled={busy}
        onClick={() =>
          work(async () => {
            await window.api.syncSetFiles(true)
            onDone()
          })
        }
      >
        {busy && <Spinner />} Turn on
      </Button>
      <Failure>{error}</Failure>
    </Step>
  )
}

export function Step({ text, children }: { text: ReactNode; children?: ReactNode }) {
  return (
    <div className={styles.step}>
      <p>{text}</p>
      {children && <div className={styles.actions}>{children}</div>}
    </div>
  )
}
