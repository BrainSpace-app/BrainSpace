import { Eye, History, Lock, Users } from 'lucide-react'
import { useEffect } from 'react'
import { isPrivatePath, sharedSpaceOf, type SharedSpaceSummary } from '../../../shared/sharedSpaces'
import styles from '../css/SharedSpaceMarks.module.css'
import { isMobile } from '../platform'
import { membersLabel, othersIn, ONLY_FOR_ME, sharedLabel, spaceName, useSharedSpaces } from '../sharedSpaces'
import { openActivity, useActivity } from '../spaceActivityStore'
import { workingLabel } from '../spaceActivityText'
import { HelpLink } from './HelpLink'
import { HintButton } from './HintButton'
import { MemberAvatars } from './MemberAvatars'
import { Badge } from './shadcn/badge'
import { Button } from './shadcn/button'
import { DropdownMenuItem } from './shadcn/dropdown-menu'

const HERE_EVERY_MS = 30_000

const useSpaceAt = (path: string) => useSharedSpaces().spaces.find((space) => space.path === path)

const useUnseen = (path: string): number => useActivity((state) => state.unseen[path] ?? 0)

function NewDot() {
  return <span aria-hidden className={styles.dot} />
}

export function SharedMark({ path }: { path: string }) {
  const space = useSpaceAt(path)
  const unseen = useUnseen(path)
  if (!space) return null
  const label = `${sharedLabel(space)}${unseen ? ', something new' : ''}`
  return (
    <span role="img" aria-label={label} title={label} className={styles.mark}>
      <Users aria-hidden />
      {unseen > 0 && <NewDot />}
    </span>
  )
}

export function SharedBadge({ path }: { path: string }) {
  const space = useSpaceAt(path)
  const unseen = useUnseen(path)
  return space ? (
    <Badge variant="secondary" className={styles.badge}>
      <Users aria-hidden /> {sharedLabel(space)}
      {unseen > 0 && (
        <>
          <NewDot /> New
        </>
      )}
    </Badge>
  ) : null
}

function ActivityButton({ path }: { path: string }) {
  const unseen = useUnseen(path)
  const label = unseen ? `Activity, ${unseen} new` : 'Activity'
  return (
    <HintButton variant="ghost" size="icon-xs" label={label} className={styles.activity} onClick={(e) => openActivity({ space: path, item: null, from: e.currentTarget })}>
      <History />
      {unseen > 0 && <NewDot />}
    </HintButton>
  )
}

function MembersButton({ space }: { space: SharedSpaceSummary }) {
  const { share } = useSharedSpaces()
  const workers = useActivity((state) => state.workers)
  const decks = useActivity((state) => state.decks)
  const itemOf = (name: string): string | null => {
    const one = workers.find((worker) => worker.name === name)
    return one ? workingLabel(one, (id) => decks.find((deck) => deck.id === id)?.name) : null
  }
  const lines = [...new Set([...othersIn(space).filter((member) => member.here).map((member) => member.name), ...workers.map((one) => one.name)])].map((name) => {
    const item = itemOf(name)
    return item ? `${name} · ${item}` : name
  })
  const count = membersLabel({ members: space.members.map((member) => ({ ...member, here: false })) })
  const hint = (
    <span className={styles.hint}>
      <span>{count}</span>
      {lines.map((line) => (
        <span key={line}>{line}</span>
      ))}
    </span>
  )
  return (
    <HintButton
      variant="ghost"
      size="xs"
      label={`Members: ${count}${lines.length ? `, here now: ${lines.join(', ')}` : ''}`}
      hint={hint}
      className={styles.members}
      onClick={() => share(space.path)}
    >
      <MemberAvatars members={space.members} />
    </HintButton>
  )
}

export function SpaceMembers({ path }: { path: string }) {
  const { spaces, share } = useSharedSpaces()
  const space = useSpaceAt(path)
  if (isMobile || (!space && sharedSpaceOf(spaces, path))) return null
  return (
    <>
      {space && (
        <>
          <MembersButton space={space} />
          <ActivityButton path={path} />
        </>
      )}
      {(!space || space.role === 'owner') && (
        <Button size="xs" variant="outline" onClick={() => share(path)}>
          <Users /> Share
        </Button>
      )}
    </>
  )
}

export function ShareSpaceItem({ path }: { path: string }) {
  const { share } = useSharedSpaces()
  return isMobile ? null : (
    <DropdownMenuItem onSelect={() => share(path)}>
      <Users /> Share space…
    </DropdownMenuItem>
  )
}

function useTellHere(path: string | null): void {
  useEffect(() => {
    if (path === null) return
    const tell = (): void => {
      if (document.visibilityState === 'visible') void window.api.sharedSpaceHere(path).catch(() => {})
    }
    tell()
    const timer = setInterval(tell, HERE_EVERY_MS)
    document.addEventListener('visibilitychange', tell)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', tell)
    }
  }, [path])
}

export function SharedPlace({ path }: { path: string | null }) {
  const { spaces } = useSharedSpaces()
  const mount = path === null ? null : sharedSpaceOf(spaces, path)
  const space = mount && spaces.find((candidate) => candidate.path === mount.path)
  const alone = path !== null && isPrivatePath(spaces, path)
  useTellHere(space && !alone ? space.path : null)
  if (!space || (!alone && space.role !== 'read')) return null
  return (
    <p role="note" className={styles.place}>
      {alone ? <Lock aria-hidden /> : <Eye aria-hidden />}
      <span>
        {alone ? `${ONLY_FOR_ME}. Others in “${spaceName(space.path)}” do not get this.` : 'You can only read this space. Your changes stay on this device.'}
      </span>
      <HelpLink to={alone ? 'shared-spaces#only-for-me' : 'shared-spaces#roles'} label={alone ? `About “${ONLY_FOR_ME}”` : 'About roles'} />
    </p>
  )
}
