import { Check, Copy, Ellipsis, Link2, MessageSquareText, ShieldCheck, Trash2 } from 'lucide-react'
import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import type { MemberRole, SharedSpaceInfo, SharedSpaceLink, SharedSpaceMember, SharedSpaceObstacle } from '../../../shared/sharedSpaces'
import { progressOf, type SyncPerson } from '../../../shared/sync'
import styles from '../css/ShareSpaceDialog.module.css'
import { useRun } from '../hooks'
import { invitationText, isUsable } from '../invitation'
import { ONLY_FOR_ME, ROLE_LABELS, spaceName, useSharedSpaces } from '../sharedSpaces'
import { errorMessage, plural, type Notify } from '../util'
import { HelpLink } from './HelpLink'
import { HintButton } from './HintButton'
import { MemberAvatar } from './MemberAvatars'
import { Modal } from './Modal'
import { Step, TurnFilesOn, UnlockServer } from './ServerAccess'
import { SettingsSection } from './SettingsFields'
import { Alert, AlertDescription } from './shadcn/alert'
import { Button } from './shadcn/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './shadcn/collapsible'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from './shadcn/dropdown-menu'
import { Input } from './shadcn/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './shadcn/select'
import { Spinner } from './shadcn/spinner'
import { useSyncStatus } from './SyncProgressText'

type Work = (action: () => Promise<unknown>) => void

interface SharingPlace {
  path: string
  notify: Notify
  onSettings: () => void
  onShowSpace: (path: string) => void
  onShowDeck: (deck: string) => void
  onClose: () => void
}

const InSettings = createContext(false)

const NEVER = 'never'
const EXPIRY: [string, string][] = [['1', '1 day'], ['7', '7 days'], ['30', '30 days'], [NEVER, 'Never']]
const USES: [string, string][] = [['1', '1 person'], ['5', '5 people'], ['25', '25 people'], [NEVER, 'Anyone']]
const ROLES: [MemberRole, string][] = [['write', ROLE_LABELS.write], ['read', ROLE_LABELS.read]]

const day = (at: number): string => new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
const amount = (value: string): number | null => (value === NEVER ? null : Number(value))

const linkText = (link: SharedSpaceLink): string =>
  [ROLE_LABELS[link.role], link.expiresAt === null ? 'no end' : `until ${day(link.expiresAt)}`, link.usesLeft !== null && `${plural(link.usesLeft, 'use')} left`]
    .filter(Boolean)
    .join(' · ')

function obstacleText(obstacle: SharedSpaceObstacle): string {
  switch (obstacle.kind) {
    case 'no-server':
      return 'Sharing needs a sync server that all of you can reach. Connect to it first.'
    case 'signed-out':
      return 'You are signed out of the sync server.'
    case 'server-too-old':
      return 'Your sync server is too old to share spaces. Ask whoever runs it to update it.'
    case 'files-off':
      return 'Shared spaces need “Sync notes and files”. It is off.'
    case 'inside-shared':
      return `This is already shared, as part of “${spaceName(obstacle.path)}”.`
    case 'contains-shared':
      return `“${spaceName(obstacle.path)}” in here is shared already. Move it out or stop sharing it first.`
    case 'deck-shared':
      return `The deck “${obstacle.deck}” is shared on its own. Stop sharing it first.`
    case 'error':
      return obstacle.message
  }
}

function Part({ title, children }: { title: string; children: ReactNode }) {
  const id = useId()
  if (useContext(InSettings))
    return (
      <SettingsSection title={title}>
        <div className={styles.card}>{children}</div>
      </SettingsSection>
    )
  return (
    <section className={styles.section} aria-labelledby={id}>
      <h3 id={id}>{title}</h3>
      {children}
    </section>
  )
}

function Obstacle({ obstacle, onSettings, onShowSpace, onShowDeck, onAgain }: Pick<SharingPlace, 'onSettings' | 'onShowSpace' | 'onShowDeck'> & { obstacle: SharedSpaceObstacle; onAgain: () => void }) {
  const status = useSyncStatus()
  if (status?.server.target && (status.server.locked || status.server.signedOut)) return <UnlockServer status={status} onUnlocked={onAgain} />
  if (obstacle.kind === 'files-off') return <TurnFilesOn onDone={onAgain} />
  const action = (): ReactNode => {
    switch (obstacle.kind) {
      case 'no-server':
      case 'signed-out':
        return <Button onClick={onSettings}>Open sync settings</Button>
      case 'inside-shared':
      case 'contains-shared':
        return (
          <Button variant="outline" onClick={() => onShowSpace(obstacle.path)}>
            Show “{spaceName(obstacle.path)}”
          </Button>
        )
      case 'deck-shared':
        return (
          <Button variant="outline" onClick={() => onShowDeck(obstacle.deck)}>
            Show “{obstacle.deck}”
          </Button>
        )
      default:
        return (
          <Button variant="outline" onClick={onAgain}>
            Try again
          </Button>
        )
    }
  }
  return (
    <Step text={obstacleText(obstacle)}>
      {action()}
      {obstacle.kind === 'no-server' && <HelpLink to="shared-spaces#running-the-server" label="How to get a sync server" />}
    </Step>
  )
}

function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (value: T) => void }) {
  return (
    <Select value={value} onValueChange={(next) => onChange(next as T)}>
      <SelectTrigger size="sm" aria-label={label} className={styles.choice}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent position="popper">
        {options.map(([id, text]) => (
          <SelectItem key={id} value={id}>
            {text}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

function Question({ text, action, busy, onConfirm, onCancel }: { text: string; action: string; busy: boolean; onConfirm: () => void; onCancel: () => void }) {
  return (
    <div role="group" aria-label={action} className={styles.question}>
      <span>{text}</span>
      <Button size="sm" variant="outline" autoFocus onClick={onCancel}>
        Cancel
      </Button>
      <Button size="sm" variant="destructive" disabled={busy} onClick={onConfirm}>
        {action}
      </Button>
    </div>
  )
}

interface LinkChoice {
  role: MemberRole
  expires: string
  uses: string
}

const DEFAULT_LINK: LinkChoice = { role: 'write', expires: '7', uses: NEVER }

function choiceText({ role, expires, uses }: LinkChoice): string {
  const who = uses === NEVER ? 'Whoever has the link' : uses === '1' ? 'The first person with the link' : `The first ${uses} people with the link`
  const end = expires === NEVER ? '' : `, for ${expires === '1' ? '1 day' : `${expires} days`}`
  return `${who} can ${role === 'write' ? 'edit' : 'read'}${end}.`
}

function LinkOptions({ choice, onChange }: { choice: LinkChoice; onChange: (choice: LinkChoice) => void }) {
  return (
    <Collapsible className={styles.options}>
      <p className={styles.hint}>
        {choiceText(choice)}
        <CollapsibleTrigger asChild>
          <Button variant="link" size="xs">
            Options
          </Button>
        </CollapsibleTrigger>
      </p>
      <CollapsibleContent className={styles.linkForm}>
        <label>
          Role
          <Choice label="Role" value={choice.role} options={ROLES} onChange={(role) => onChange({ ...choice, role })} />
        </label>
        <label>
          Expires
          <Choice label="Expires" value={choice.expires} options={EXPIRY} onChange={(expires) => onChange({ ...choice, expires })} />
        </label>
        <label>
          Works for
          <Choice label="Works for" value={choice.uses} options={USES} onChange={(uses) => onChange({ ...choice, uses })} />
        </label>
      </CollapsibleContent>
    </Collapsible>
  )
}

async function copyLink(url: string, notify: Notify): Promise<void> {
  await window.api.copyText(url)
  notify('Link copied')
}

async function makeLink(info: SharedSpaceInfo, choice: LinkChoice, notify: Notify, onInfo: (info: SharedSpaceInfo) => void): Promise<void> {
  const known = new Set(info.links.map((link) => link.id))
  const next = await window.api.sharedSpaceCreateLink(info.path, { role: choice.role, expiresInDays: amount(choice.expires), uses: amount(choice.uses) })
  onInfo(next)
  const made = next.links.find((link) => !known.has(link.id))
  if (made?.url) await copyLink(made.url, notify)
}

function LinkRow({ link, path, busy, work, onInfo, notify }: { link: SharedSpaceLink; path: string; busy: boolean; work: Work; onInfo: (info: SharedSpaceInfo) => void; notify: Notify }) {
  const text = linkText(link)
  return (
    <li className={styles.row}>
      <span className={styles.main}>
        {text}
        {!isUsable(link) && <span className={styles.detail}>Copy it on the device that made it</span>}
      </span>
      {isUsable(link) && (
        <>
          <Button size="sm" variant="outline" disabled={busy} aria-label={`Copy link: ${text}`} onClick={() => work(() => copyLink(link.url, notify))}>
            <Copy /> Copy link
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            aria-label={`Copy invitation: ${text}`}
            title="The link with the steps to join"
            onClick={() =>
              work(async () => {
                await window.api.copyText(invitationText(spaceName(path), link.url))
                notify('Invitation copied')
              })
            }
          >
            <MessageSquareText /> Copy invitation
          </Button>
        </>
      )}
      <HintButton
        size="icon-sm"
        variant="ghost"
        label={`Revoke link: ${text}`}
        hint="Revoke link"
        disabled={busy}
        onClick={() =>
          work(async () => {
            onInfo(await window.api.sharedSpaceRevokeLink(path, link.id))
            notify('Link revoked')
          })
        }
      >
        <Trash2 />
      </HintButton>
    </li>
  )
}

function Links({ info, choice, onChoice, busy, work, onInfo, notify }: { info: SharedSpaceInfo; choice: LinkChoice; onChoice: (choice: LinkChoice) => void; busy: boolean; work: Work; onInfo: (info: SharedSpaceInfo) => void; notify: Notify }) {
  const cannotLink = info.reason === null && info.pendingRemovals.length === 0
  if (!info.canLink && !info.links.length && !cannotLink) return null
  return (
    <Part title="Invite with a link">
      {info.links.length > 0 && (
        <ul className={styles.list}>
          {info.links.map((link) => (
            <LinkRow key={link.id} link={link} path={info.path} busy={busy} work={work} onInfo={onInfo} notify={notify} />
          ))}
        </ul>
      )}
      {info.canLink && (
        <div className={styles.newLink}>
          <Button size="sm" variant={info.links.some(isUsable) ? 'outline' : 'default'} disabled={busy} onClick={() => work(() => makeLink(info, choice, notify, onInfo))}>
            <Link2 /> {info.links.length ? 'New link' : 'Create link'}
          </Button>
          <LinkOptions choice={choice} onChange={onChoice} />
        </div>
      )}
      {!info.canLink && cannotLink && <p className={styles.hint}>Your sync server cannot make links yet. Add people by name.</p>}
    </Part>
  )
}

function AddPerson({ info, busy, work, onInfo, notify }: { info: SharedSpaceInfo; busy: boolean; work: Work; onInfo: (info: SharedSpaceInfo) => void; notify: Notify }) {
  const [name, setName] = useState('')
  const [role, setRole] = useState<MemberRole>('write')
  const [person, setPerson] = useState<SyncPerson | null>(null)
  const typed = useRef('')
  return (
    <>
      <form
        className={styles.add}
        onSubmit={(e) => {
          e.preventDefault()
          if (busy || !name.trim()) return
          work(async () => {
            const found = await window.api.sharedSpacePerson(name.trim())
            if (typed.current === name) setPerson(found)
          })
        }}
      >
        <Input
          value={name}
          aria-label="User name"
          placeholder="User name"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          onChange={(e) => {
            typed.current = e.target.value
            setName(e.target.value)
            setPerson(null)
          }}
        />
        <Choice label="Role of the new person" value={role} options={ROLES} onChange={setRole} />
        <Button type="submit" size="sm" variant="outline" disabled={busy || !name.trim()}>
          Find
        </Button>
      </form>
      {person && (
        <div className={styles.person} role="group" aria-label={`Add ${person.name}`}>
          <p>
            Do these words match on {person.name}’s device? <HelpLink to="shared-spaces#comparing-words" label="About comparing words" />
          </p>
          <p className={`selectable ${styles.words}`}>{person.fingerprintWords}</p>
          {(person.changed || person.previous) && (
            <Alert variant="destructive">
              <AlertDescription>The key of {person.name} changed. Add them only if the words match.</AlertDescription>
            </Alert>
          )}
          <div className={styles.buttons}>
            <Button size="sm" variant="outline" onClick={() => setPerson(null)}>
              Cancel
            </Button>
            <Button
              size="sm"
              disabled={busy}
              onClick={() =>
                work(async () => {
                  onInfo(await window.api.sharedSpaceAdd(info.path, person.name, role, person.fingerprint))
                  notify(`Added ${person.name}`)
                  setPerson(null)
                  setName('')
                })
              }
            >
              Add {person.name}
            </Button>
          </div>
        </div>
      )}
    </>
  )
}

function Member({ member, info, busy, work, onInfo, notify }: { member: SharedSpaceMember; info: SharedSpaceInfo; busy: boolean; work: Work; onInfo: (info: SharedSpaceInfo) => void; notify: Notify }) {
  const [open, setOpen] = useState<'words' | 'remove' | null>(null)
  const manages = info.role === 'owner' && member.role !== 'owner' && !member.me
  const accepted = member.verified && !member.unconfirmed
  const changeRole = (role: MemberRole): void =>
    work(async () => {
      const next = await window.api.sharedSpaceSetRole(info.path, member.name, role)
      const kept = new Set(next.links.map((link) => link.id))
      const ended = info.links.some((link) => !kept.has(link.id))
      onInfo(next)
      notify(`${member.name}: ${ROLE_LABELS[role]}${ended ? '. Links for editing stopped working.' : ''}`)
    })
  const status = member.state === 'invited' ? 'Invited' : member.here && !member.me ? 'Here now' : ''
  return (
    <li className={styles.member}>
      <div className={styles.row}>
        <MemberAvatar member={member} />
        <span className={styles.main}>
          <span className={styles.name}>
            {member.name}
            {member.me && ' (you)'}
            {member.verified && !member.keyChanged && <ShieldCheck role="img" aria-label="Words compared" className={styles.verified} />}
          </span>
          {status && <span className={styles.detail}>{status}</span>}
        </span>
        <span className={styles.role}>{ROLE_LABELS[member.role]}</span>
        {manages && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="icon-sm" variant="ghost" aria-label={`Actions for ${member.name}`}>
                <Ellipsis />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuLabel>Role</DropdownMenuLabel>
              {ROLES.map(([role, label]) => (
                <DropdownMenuItem key={role} disabled={busy} onSelect={() => role !== member.role && changeRole(role)}>
                  {label} {role === member.role && <Check />}
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator />
              {member.fingerprintWords && <DropdownMenuItem onSelect={() => setOpen('words')}>Compare words…</DropdownMenuItem>}
              <DropdownMenuItem variant="destructive" onSelect={() => setOpen('remove')}>
                Remove…
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      {member.keyChanged && <p className={styles.warning}>The key of {member.name} changed. Compare the words again.</p>}
      {member.unconfirmed && <p className={styles.warning}>It is not certain that you let {member.name} in. Compare the words with them, or remove them. Until then they get no new keys.</p>}
      {open === 'words' && (
        <div className={styles.person} role="group" aria-label={`Words of ${member.name}`}>
          <p className={`selectable ${styles.words}`}>{member.fingerprintWords}</p>
          <div className={styles.buttons}>
            <Button size="sm" variant="outline" onClick={() => setOpen(null)}>
              Close
            </Button>
            <Button
              size="sm"
              disabled={busy}
              onClick={() =>
                work(async () => {
                  onInfo(await window.api.sharedSpaceVerify(info.path, member.name, !accepted, member.fingerprint))
                  setOpen(null)
                })
              }
            >
              {accepted ? 'No longer verified' : 'They match'}
            </Button>
          </div>
        </div>
      )}
      {open === 'remove' && (
        <Question
          text={`${member.name} keeps a copy and gets nothing new. All links stop working.`}
          action={`Remove ${member.name}`}
          busy={busy}
          onCancel={() => setOpen(null)}
          onConfirm={() =>
            work(async () => {
              try {
                onInfo(await window.api.sharedSpaceRemove(info.path, member.name))
                notify(`Removed ${member.name}.${info.links.length ? ' Make a new link for the others.' : ''}`)
              } catch (e) {
                onInfo(await window.api.sharedSpaceInfo(info.path))
                throw e
              }
            })
          }
        />
      )}
    </li>
  )
}

function useSpaceSharing({ path, notify, onClose, ...ways }: SharingPlace) {
  const { spaces, watch } = useSharedSpaces()
  const [info, setInfo] = useState<SharedSpaceInfo | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [choice, setChoice] = useState(DEFAULT_LINK)
  const run = useRun(notify)
  const name = spaceName(path)

  const isAsking = useRef(false)
  const read = useCallback(
    (maySync: boolean) =>
      window.api.sharedSpaceInfo(path, maySync).then(
        (next) => {
          setInfo(next)
          setFailure(null)
        },
        (e: unknown) => setFailure(errorMessage(e))
      ),
    [path]
  )
  const ask = useCallback(() => {
    isAsking.current = true
    void read(true).finally(() => {
      isAsking.current = false
    })
  }, [read])
  const load = useCallback(() => {
    if (!isAsking.current) void read(false)
  }, [read])
  const signature = JSON.stringify(spaces.find((space) => space.path === path)?.members ?? null)
  useEffect(watch, [watch])
  useEffect(ask, [ask])
  useEffect(load, [load, signature])
  useEffect(() => window.api.onSyncStatus((status) => {
    if (!progressOf(status)) load()
  }), [load])

  const work: Work = (action) => {
    setBusy(true)
    void run(action).finally(() => setBusy(false))
  }
  const owner = info?.role === 'owner'
  const leave = (): void =>
    work(async () => {
      await window.api.sharedSpaceLeave(path)
      notify(owner ? `“${name}” is no longer shared` : `You left “${name}”. It stays on this device.`)
      onClose()
    })

  const shareAndCopy = (): void =>
    work(async () => {
      const next = await window.api.shareSpace(path)
      setInfo(next)
      if (next.canLink && !next.links.length) await makeLink(next, choice, notify, setInfo)
    })
  const obstacle = info?.reason ?? null
  const content = (): ReactNode => {
    if (!info && failure !== null) return <Obstacle obstacle={{ kind: 'error', message: failure }} {...ways} onAgain={ask} />
    if (!info)
      return (
        <p role="status" className={styles.loading}>
          <Spinner /> Loading…
        </p>
      )
    const obstacleView = obstacle && <Obstacle obstacle={obstacle} {...ways} onAgain={ask} />
    if (!info.shared)
      return (
        obstacleView ?? (
          <div className={styles.blocked}>
            <p>Work in this space together. Your learning progress and “{ONLY_FOR_ME}” stay yours.</p>
            <Button disabled={busy} onClick={shareAndCopy}>
              {busy ? <Spinner /> : <Link2 />} Share and copy link
            </Button>
            <LinkOptions choice={choice} onChange={setChoice} />
          </div>
        )
      )
    const shared = { info, busy, work, onInfo: setInfo, notify }
    return (
      <div className={styles.body}>
        {obstacleView && (
          <Alert>
            <AlertDescription>{obstacleView}</AlertDescription>
          </Alert>
        )}
        {info.pendingRemovals.map((person) => (
          <Alert key={person}>
            <AlertDescription className={styles.pending}>
              <span>Removing {person} is not finished.</span>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => work(async () => setInfo(await window.api.sharedSpaceRemove(path, person)))}>
                Finish now
              </Button>
            </AlertDescription>
          </Alert>
        ))}
        {owner && <Links {...shared} choice={choice} onChoice={setChoice} />}
        <Part title="Members">
          <ul className={styles.list}>
            {info.members.map((member) => (
              <Member key={member.name} member={member} {...shared} />
            ))}
          </ul>
          {owner && <AddPerson {...shared} />}
          {info.role === 'read' && <p className={styles.hint}>You can only read. Your changes stay on this device.</p>}
        </Part>
      </div>
    )
  }

  return { info, busy, owner, leave, content: content() }
}

const leavingText = (owner: boolean): string => (owner ? 'Everyone keeps a copy. Changes no longer reach the others.' : 'The space stays on this device. You get nothing new.')
const leavingAction = (owner: boolean): string => (owner ? 'Stop sharing' : 'Leave space')

export function ShareSpaceDialog(place: SharingPlace) {
  const { info, busy, owner, leave, content } = useSpaceSharing(place)
  const [leaving, setLeaving] = useState(false)
  return (
    <Modal
      title={`Share “${spaceName(place.path)}”`}
      onClose={place.onClose}
      actions={<HelpLink to="shared-spaces" label="Help about shared spaces" />}
      notice={
        leaving && (
          <div className={styles.notice}>
            <Question text={leavingText(owner)} action={leavingAction(owner)} busy={busy} onConfirm={leave} onCancel={() => setLeaving(false)} />
          </div>
        )
      }
      footer={
        <>
          {info?.shared && !leaving && (
            <Button variant="ghost" className={styles.leave} disabled={busy} onClick={() => setLeaving(true)}>
              {leavingAction(owner)}…
            </Button>
          )}
          <span className="spacer" />
          <Button variant="outline" onClick={place.onClose}>
            Done
          </Button>
        </>
      }
    >
      {content}
    </Modal>
  )
}

export function SpaceSharingSettings(place: SharingPlace) {
  const { info, busy, owner, leave, content } = useSpaceSharing(place)
  const [leaving, setLeaving] = useState(false)
  return (
    <InSettings.Provider value>
      {!info || info.shared ? content : <Part title="Share this space">{content}</Part>}
      {info?.shared && (
        <Part title={leavingAction(owner)}>
          {leaving ? (
            <Question text={leavingText(owner)} action={leavingAction(owner)} busy={busy} onConfirm={leave} onCancel={() => setLeaving(false)} />
          ) : (
            <div className={styles.end}>
              <span className={styles.hint}>{leavingText(owner)}</span>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => setLeaving(true)}>
                {leavingAction(owner)}…
              </Button>
            </div>
          )}
        </Part>
      )}
    </InSettings.Provider>
  )
}
