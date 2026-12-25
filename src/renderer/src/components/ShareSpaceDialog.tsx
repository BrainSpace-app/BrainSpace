import { Check, Copy, Ellipsis, Link2, ShieldCheck, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { MemberRole, SharedSpaceInfo, SharedSpaceLink, SharedSpaceMember, SharedSpaceObstacle } from '../../../shared/sharedSpaces'
import { progressOf, type SyncPerson } from '../../../shared/sync'
import styles from '../css/ShareSpaceDialog.module.css'
import { useRun } from '../hooks'
import { ONLY_FOR_ME, ROLE_LABELS, spaceName, useSharedSpaces } from '../sharedSpaces'
import { errorMessage, plural, type Notify } from '../util'
import { HelpLink } from './HelpLink'
import { HintButton } from './HintButton'
import { MemberAvatar } from './MemberAvatars'
import { Modal } from './Modal'
import { Alert, AlertDescription } from './shadcn/alert'
import { Button } from './shadcn/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from './shadcn/dropdown-menu'
import { Input } from './shadcn/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './shadcn/select'
import { Spinner } from './shadcn/spinner'

type Work = (action: () => Promise<unknown>) => void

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
      return 'Connect to a sync server first.'
    case 'signed-out':
      return 'Sign in to your sync server again first.'
    case 'server-too-old':
      return 'Your sync server needs an update to share spaces.'
    case 'files-off':
      return 'Turn on “Sync notes and files” first.'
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

const FIXED_IN_SETTINGS = new Set<SharedSpaceObstacle['kind']>(['no-server', 'signed-out', 'files-off'])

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

function Links({ info, busy, work, onInfo, notify }: { info: SharedSpaceInfo; busy: boolean; work: Work; onInfo: (info: SharedSpaceInfo) => void; notify: Notify }) {
  const [role, setRole] = useState<MemberRole>('write')
  const [expires, setExpires] = useState('7')
  const [uses, setUses] = useState(NEVER)
  const copy = async (url: string): Promise<void> => {
    await window.api.copyText(url)
    notify('Link copied')
  }
  const create = (): void =>
    work(async () => {
      const known = new Set(info.links.map((link) => link.id))
      const next = await window.api.sharedSpaceCreateLink(info.path, { role, expiresInDays: amount(expires), uses: amount(uses) })
      onInfo(next)
      const made = next.links.find((link) => !known.has(link.id))
      if (made?.url) await copy(made.url)
    })
  return (
    <section className={styles.section} aria-labelledby="share-space-link">
      <h3 id="share-space-link">Invite with a link</h3>
      {info.links.length > 0 && (
        <ul className={styles.list}>
          {info.links.map((link) => (
            <li key={link.id} className={styles.row}>
              <Link2 aria-hidden className={styles.linkIcon} />
              <span className={styles.main}>
                {linkText(link)}
                {link.url === null && <span className={styles.detail}>Copy it on the device that made it</span>}
              </span>
              {link.url !== null && (
                <Button size="sm" variant="outline" disabled={busy} aria-label={`Copy link: ${linkText(link)}`} onClick={() => work(() => copy(link.url!))}>
                  <Copy /> Copy
                </Button>
              )}
              <HintButton
                size="icon-sm"
                variant="ghost"
                label={`Revoke link: ${linkText(link)}`}
                hint="Revoke link"
                disabled={busy}
                onClick={() =>
                  work(async () => {
                    onInfo(await window.api.sharedSpaceRevokeLink(info.path, link.id))
                    notify('Link revoked')
                  })
                }
              >
                <Trash2 />
              </HintButton>
            </li>
          ))}
        </ul>
      )}
      {info.canLink ? (
        <div className={styles.linkForm}>
          <label>
            Role
            <Choice label="Role" value={role} options={ROLES} onChange={setRole} />
          </label>
          <label>
            Expires
            <Choice label="Expires" value={expires} options={EXPIRY} onChange={setExpires} />
          </label>
          <label>
            Works for
            <Choice label="Works for" value={uses} options={USES} onChange={setUses} />
          </label>
          <Button size="sm" disabled={busy} onClick={create}>
            <Link2 /> Create link
          </Button>
        </div>
      ) : (
        <p className={styles.hint}>Your sync server cannot make links yet. Add people by name.</p>
      )}
    </section>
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
                notify(`Removed ${member.name}`)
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

export function ShareSpaceDialog({ path, notify, onSettings, onClose }: { path: string; notify: Notify; onSettings: () => void; onClose: () => void }) {
  const { spaces, share } = useSharedSpaces()
  const [info, setInfo] = useState<SharedSpaceInfo | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const run = useRun(notify)
  const name = spaceName(path)

  const load = useCallback(() => {
    window.api.sharedSpaceInfo(path).then(
      (next) => {
        setInfo(next)
        setFailure(null)
      },
      (e: unknown) => setFailure(errorMessage(e))
    )
  }, [path])
  const signature = JSON.stringify(spaces.find((space) => space.path === path)?.members ?? null)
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

  const blocked = (text: string, action: ReactNode): ReactNode => (
    <div className={styles.blocked}>
      <p>{text}</p>
      {action}
    </div>
  )
  const obstacle = info?.reason ?? null
  const body = (): ReactNode => {
    if (failure !== null && !info)
      return blocked(
        failure,
        <Button variant="outline" size="sm" onClick={load}>
          Try again
        </Button>
      )
    if (!info)
      return (
        <p role="status" className={styles.loading}>
          <Spinner /> Loading…
        </p>
      )
    if (!info.shared && obstacle)
      return blocked(
        obstacleText(obstacle),
        FIXED_IN_SETTINGS.has(obstacle.kind) ? (
          <Button size="sm" onClick={onSettings}>
            Open sync settings
          </Button>
        ) : obstacle.kind === 'inside-shared' || obstacle.kind === 'contains-shared' ? (
          <Button size="sm" variant="outline" onClick={() => share(obstacle.path)}>
            Show “{spaceName(obstacle.path)}”
          </Button>
        ) : obstacle.kind === 'error' ? (
          <Button size="sm" variant="outline" onClick={load}>
            Try again
          </Button>
        ) : null
      )
    if (!info.shared)
      return blocked(
        `Work in this space together. Your learning progress and “${ONLY_FOR_ME}” stay yours.`,
        <Button disabled={busy} onClick={() => work(async () => setInfo(await window.api.shareSpace(path)))}>
          {busy && <Spinner />} Share space
        </Button>
      )
    const shared = { info, busy, work, onInfo: setInfo, notify }
    return (
      <div className={styles.body}>
        {obstacle && (
          <Alert>
            <AlertDescription>{obstacleText(obstacle)}</AlertDescription>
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
        {owner && <Links {...shared} />}
        <section className={styles.section} aria-labelledby="share-space-members">
          <h3 id="share-space-members">Members</h3>
          <ul className={styles.list}>
            {info.members.map((member) => (
              <Member key={member.name} member={member} {...shared} />
            ))}
          </ul>
          {owner && <AddPerson {...shared} />}
          {info.role === 'read' && <p className={styles.hint}>You can only read. Your changes stay on this device.</p>}
        </section>
      </div>
    )
  }

  return (
    <Modal
      title={`Share “${name}”`}
      onClose={onClose}
      actions={<HelpLink to="shared-spaces" label="Help about shared spaces" />}
      notice={
        leaving && (
          <div className={styles.notice}>
            <Question
              text={owner ? 'Everyone keeps a copy. Changes no longer reach the others.' : 'The space stays on this device. You get nothing new.'}
              action={owner ? 'Stop sharing' : 'Leave space'}
              busy={busy}
              onConfirm={leave}
              onCancel={() => setLeaving(false)}
            />
          </div>
        )
      }
      footer={
        <>
          {info?.shared && !leaving && (
            <Button variant="ghost" className={styles.leave} disabled={busy} onClick={() => setLeaving(true)}>
              {owner ? 'Stop sharing…' : 'Leave space…'}
            </Button>
          )}
          <span className="spacer" />
          <Button variant="outline" onClick={onClose}>
            Done
          </Button>
        </>
      }
    >
      {body()}
    </Modal>
  )
}
