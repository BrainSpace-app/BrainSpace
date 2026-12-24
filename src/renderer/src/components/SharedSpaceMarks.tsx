import { Eye, Lock, Users } from 'lucide-react'
import { useEffect } from 'react'
import { isPrivatePath, sharedSpaceOf } from '../../../shared/sharedSpaces'
import styles from '../css/SharedSpaceMarks.module.css'
import { isMobile } from '../platform'
import { membersLabel, ONLY_FOR_ME, sharedLabel, spaceName, useSharedSpaces } from '../sharedSpaces'
import { HelpLink } from './HelpLink'
import { HintButton } from './HintButton'
import { MemberAvatars } from './MemberAvatars'
import { Badge } from './shadcn/badge'
import { Button } from './shadcn/button'
import { DropdownMenuItem } from './shadcn/dropdown-menu'

const HERE_EVERY_MS = 30_000

const useSpaceAt = (path: string) => useSharedSpaces().spaces.find((space) => space.path === path)

export function SharedMark({ path }: { path: string }) {
  const space = useSpaceAt(path)
  if (!space) return null
  const label = sharedLabel(space)
  return (
    <span role="img" aria-label={label} title={label} className={styles.mark}>
      <Users aria-hidden />
    </span>
  )
}

export function SharedBadge({ path }: { path: string }) {
  const space = useSpaceAt(path)
  return space ? (
    <Badge variant="secondary" className={styles.badge}>
      <Users aria-hidden /> {sharedLabel(space)}
    </Badge>
  ) : null
}

export function SpaceMembers({ path }: { path: string }) {
  const { spaces, share } = useSharedSpaces()
  const space = useSpaceAt(path)
  if (isMobile || (!space && sharedSpaceOf(spaces, path))) return null
  return (
    <>
      {space && (
        <HintButton variant="ghost" size="xs" label={`Members: ${membersLabel(space)}`} hint={membersLabel(space)} className={styles.members} onClick={() => share(path)}>
          <MemberAvatars members={space.members} />
        </HintButton>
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
