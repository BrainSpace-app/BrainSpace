import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { foldersIn } from '../../../shared/notes'
import { findJoinLink, sharedSpaceOf, type LostSharedSpace, type SharedSpaceInvite, type SharedSpaceMount } from '../../../shared/sharedSpaces'
import type { SyncStatus } from '../../../shared/sync'
import styles from '../css/JoinSpaceDialog.module.css'
import { ROLE_LABELS, spaceName, SPACES_END_EVERYWHERE, useSharedSpaces } from '../sharedSpaces'
import { errorMessage, type Notify } from '../util'
import { HelpLink } from './HelpLink'
import { Modal } from './Modal'
import { ConnectServer, Failure, hostOf, Step, UnlockServer, useWork } from './ServerAccess'
import { Button } from './shadcn/button'
import { Input } from './shadcn/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './shadcn/select'
import { Spinner } from './shadcn/spinner'
import { SyncProgressText } from './SyncProgressText'

const TOP = '/'

interface Found {
  invite: SharedSpaceInvite
  status: SyncStatus
}

async function lookAt(url: string): Promise<Found> {
  try {
    const invite = await window.api.sharedSpaceOpenLink(url)
    return { invite, status: await window.api.syncStatus() }
  } catch (e) {
    const status = await window.api.syncStatus()
    const { target, signedOut } = status.server
    if (!signedOut || target?.kind !== 'server') throw e
    return { status, invite: { serverUrl: target.url, connectedTo: target.url, next: 'unlock', name: null, owner: null, role: null, path: null } }
  }
}

function JoiningProgress() {
  return (
    <p role="status" className={styles.hint}>
      <SyncProgressText fallback="Getting the space…" />
    </p>
  )
}

function LostSpaces({ disabled, onTake }: { disabled: boolean; onTake: (space: LostSharedSpace) => void }) {
  const [lost, setLost] = useState<LostSharedSpace[]>([])
  useEffect(() => {
    let current = true
    window.api.sharedSpacesLost().then((found) => current && setLost(found), () => {})
    return () => {
      current = false
    }
  }, [])
  if (!lost.length) return null
  return (
    <section className={styles.lost} aria-label="Spaces you are still in">
      <h3>Spaces you are still in</h3>
      <p className={styles.hint}>They stopped syncing here when the sync server was disconnected.</p>
      <ul>
        {lost.map((space) => (
          <li key={space.doc}>
            <span>
              {space.name ?? 'Shared space'} <span className={styles.hint}>by {space.owner}</span>
            </span>
            <Button type="button" variant="outline" size="sm" disabled={disabled} aria-label={`Get back “${space.name ?? 'Shared space'}”`} onClick={() => onTake(space)}>
              Get back
            </Button>
          </li>
        ))}
      </ul>
    </section>
  )
}

function OtherServer({ invite, status, onLeft }: { invite: SharedSpaceInvite; status: SyncStatus; onLeft: () => void }) {
  const { spaces } = useSharedSpaces()
  const { busy, error, work } = useWork()
  const now = hostOf(invite.connectedTo ?? '')
  return (
    <>
      <Step
        text={
          <>
            This space is on <b className="selectable">{hostOf(invite.serverUrl)}</b>. You sync with <b className="selectable">{now}</b>, and BrainSpace uses one server at a time.
          </>
        }
      />
      <Step text={`If you switch, your data stays on this device. Spaces and decks shared on ${now} get nothing new here.${status.cloud.target && spaces.length ? ` ${SPACES_END_EVERYWHERE}` : ''}`}>
        <Button
          type="button"
          disabled={busy}
          onClick={() =>
            work(async () => {
              await window.api.syncDisconnect('server')
              onLeft()
            })
          }
        >
          {busy && <Spinner />} Switch server
        </Button>
      </Step>
      <Failure>{error}</Failure>
    </>
  )
}

interface JoinSpaceProps {
  link: string | null
  opening: number
  notify: Notify
  onArrived: (path: string) => Promise<void>
  onJoined: (path: string, folder: string) => Promise<void>
  onClose: () => void
}

interface Progress {
  link: string | null
  held: boolean
}

export function JoinSpaceDialog({ link, opening, ...props }: JoinSpaceProps) {
  const [shown, setShown] = useState({ link, opening })
  const progress = useRef<Progress>({ link: null, held: false })
  const waiting = useRef<{ link: string; opening: number } | null>(null)
  const hold = useCallback((held: boolean): void => {
    progress.current.held = held
    if (held || !waiting.current) return
    setShown(waiting.current)
    waiting.current = null
  }, [])
  useEffect(() => {
    const { link: current, held } = progress.current
    if (link === null) return
    const next = link === current ? null : { link, opening }
    waiting.current = held ? next : null
    if (next && !held) setShown(next)
  }, [link, opening])
  return <JoinSteps key={shown.opening} link={shown.link} progress={progress} onHold={hold} {...props} />
}

type JoinStepsProps = Omit<JoinSpaceProps, 'opening'> & { progress: RefObject<Progress>; onHold: (held: boolean) => void }

function JoinSteps({ link, progress, onHold, notify, onArrived, onJoined, onClose }: JoinStepsProps) {
  const { spaces } = useSharedSpaces()
  const [url, setUrl] = useState(link ?? '')
  const [isFromClipboard, setFromClipboard] = useState(false)
  const [found, setFound] = useState<Found | null>(null)
  const [folders, setFolders] = useState<string[]>([])
  const [folder, setFolder] = useState('')
  const [joining, setJoining] = useState(false)
  const [held, setHeld] = useState(false)
  const [isServerAgreed, setServerAgreed] = useState(link === null)
  const agreeToServer = useCallback(() => setServerAgreed(true), [])
  const hold = useCallback(
    (next: boolean): void => {
      setHeld(next)
      onHold(next)
    },
    [onHold]
  )
  const { busy, error, work } = useWork()
  const typed = useRef(link !== null)

  const look = useCallback(
    (address: string): void =>
      work(async () => {
        progress.current.link = address.trim()
        setFound(null)
        try {
          setFound(await lookAt(address.trim()))
        } catch (e) {
          progress.current.link = null
          throw e
        }
      }),
    [work, progress]
  )
  const enter = (value: string): void => {
    typed.current = true
    progress.current.link = null
    agreeToServer()
    setUrl(value)
    setFromClipboard(false)
    setFound(null)
  }
  useEffect(() => {
    if (link !== null) return look(link)
    let current = true
    window.api.sharedSpaceClipboardLink().then(
      (copied) => {
        if (!current || !copied || typed.current) return
        setUrl(copied)
        setFromClipboard(true)
      },
      () => {}
    )
    return () => {
      current = false
    }
  }, [link, look])

  const invite = found?.invite ?? null
  const canJoin = invite?.next === 'join'
  useEffect(() => {
    if (!canJoin) return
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
  }, [canJoin, spaces])

  const before = useRef<ReadonlySet<string> | null>(null)
  const arrived = useRef(false)
  const closed = useRef(false)
  useEffect(() => {
    closed.current = false
    return () => {
      closed.current = true
    }
  }, [])
  useEffect(() => {
    const known = before.current
    const space = known && spaces.find(({ doc }) => !known.has(doc))
    if (!space || arrived.current) return
    arrived.current = true
    void onArrived(space.path)
  }, [spaces, onArrived])

  const arrive = (get: () => Promise<SharedSpaceMount>): void =>
    work(async () => {
      before.current = new Set(spaces.map((space) => space.doc))
      setJoining(true)
      try {
        const { path } = await get()
        if (closed.current && !arrived.current) {
          await onJoined(path, folder)
          return notify(`You joined “${spaceName(path)}”`)
        }
        if (!arrived.current) {
          arrived.current = true
          await onArrived(path)
        }
        await onJoined(path, folder)
      } catch (e) {
        if (closed.current) notify(errorMessage(e), 'error')
        else throw e
      } finally {
        before.current = null
        setJoining(false)
      }
    })

  const join = (): void =>
    arrive(async () => {
      if (!found?.status.library.files) await window.api.syncSetFiles(true)
      return window.api.sharedSpaceJoin(url.trim())
    })
  const takeBack = (space: LostSharedSpace): void => arrive(() => window.api.sharedSpaceTakeBack(space.doc))

  const isLinkStep = !invite || canJoin || invite.next === 'open'
  const again = useCallback(() => look(url), [look, url])
  const leftServer = (): void => {
    agreeToServer()
    again()
  }
  const submit = (): void => {
    if (busy || !url.trim()) return
    if (!invite) look(url)
    else if (invite.next === 'open' && invite.path) void onArrived(invite.path)
    else if (canJoin) join()
  }

  const name = invite?.name ?? 'Shared space'
  const joinStep = (): ReactNode => {
    if (!invite || !found) return null
    if (invite.next === 'open') return <p>You are already in “{invite.path ? spaceName(invite.path) : name}”.</p>
    if (!canJoin) return null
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
        {!found.status.library.files && <p className={styles.hint}>This also turns on “Sync notes and files”. Shared spaces need it.</p>}
        {joining && <JoiningProgress />}
      </>
    )
  }
  const serverStep = (): ReactNode => {
    if (!invite || !found) return null
    if (invite.next === 'connect') return <ConnectServer url={invite.serverUrl} signedIn={invite.signedIn ?? null} isAgreed={isServerAgreed} onAgree={agreeToServer} notify={notify} onHold={hold} onConnected={again} />
    if (invite.next === 'other-server') return <OtherServer invite={invite} status={found.status} onLeft={leftServer} />
    return invite.next === 'unlock' ? <UnlockServer status={found.status} onUnlocked={again} /> : null
  }
  const close = (): void => {
    if (!held) onClose()
  }
  return (
    <Modal
      title="Join a shared space"
      onClose={close}
      keepOpen={busy || held || !isLinkStep}
      actions={<HelpLink to="shared-spaces#joining-a-space" label="Help about joining" />}
      footer={
        <>
          <span className="spacer" />
          <Button variant="outline" disabled={held} onClick={close}>
            {joining ? 'Close' : 'Cancel'}
          </Button>
          {isLinkStep && (
            <Button type="submit" form="join-space" disabled={busy || !url.trim()}>
              {busy && <Spinner />} {canJoin ? 'Join space' : invite ? 'Open space' : 'Continue'}
            </Button>
          )}
        </>
      }
    >
      <div className={styles.form}>
        {isLinkStep && (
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
                onPaste={(e) => {
                  const pasted = findJoinLink(e.clipboardData.getData('text/plain'))
                  if (!pasted) return
                  e.preventDefault()
                  enter(pasted)
                  look(pasted)
                }}
                onChange={(e) => enter(e.target.value)}
              />
              {isFromClipboard && !invite && <span className={styles.hint}>From your clipboard</span>}
            </label>
            <div aria-live="polite" className={styles.step}>
              {joinStep()}
            </div>
          </form>
        )}
        {!invite && link === null && <LostSpaces disabled={busy} onTake={takeBack} />}
        {!invite && joining && <JoiningProgress />}
        {serverStep()}
        <Failure>{error}</Failure>
      </div>
    </Modal>
  )
}
