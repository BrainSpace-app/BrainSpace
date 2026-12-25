import { Users } from 'lucide-react'
import { lazy, Suspense } from 'react'
import { sharedSpaceOf } from '../../../shared/sharedSpaces'
import { isMobile } from '../platform'
import { isArriving, useSharedSpaces } from '../sharedSpaces'
import { Button } from './shadcn/button'
import { DropdownMenuItem } from './shadcn/dropdown-menu'

const Mark = lazy(() => import('./SharedSpaceMarks').then((m) => ({ default: m.SharedMark })))
const Badge = lazy(() => import('./SharedSpaceMarks').then((m) => ({ default: m.SharedBadge })))
const Members = lazy(() => import('./SharedSpaceMarks').then((m) => ({ default: m.SpaceMembers })))
const Arriving = lazy(() => import('./SpaceArriving').then((m) => ({ default: m.SpaceArriving })))
const Place = lazy(() => import('./SharedSpaceMarks').then((m) => ({ default: m.SharedPlace })))

const useIsShared = (path: string): boolean => useSharedSpaces().spaces.some((space) => space.path === path)

export function SharedMark({ path }: { path: string }) {
  return useIsShared(path) ? (
    <Suspense fallback={null}>
      <Mark path={path} />
    </Suspense>
  ) : null
}

export function SharedBadge({ path }: { path: string }) {
  return useIsShared(path) ? (
    <Suspense fallback={null}>
      <Badge path={path} />
    </Suspense>
  ) : null
}

export function ShareButton({ path }: { path: string }) {
  const { share } = useSharedSpaces()
  return (
    <Button size="xs" variant="outline" onClick={() => share(path)}>
      <Users /> Share
    </Button>
  )
}

export function SpaceMembers({ path }: { path: string }) {
  const { spaces } = useSharedSpaces()
  if (isMobile) return null
  if (!sharedSpaceOf(spaces, path)) return <ShareButton path={path} />
  return (
    <Suspense fallback={null}>
      <Members path={path} />
    </Suspense>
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

export function SharedPlace({ path }: { path: string | null }) {
  const { spaces } = useSharedSpaces()
  const mount = path === null ? null : sharedSpaceOf(spaces, path)
  const space = mount && spaces.find((one) => one.doc === mount.doc)
  if (!space) return null
  return (
    <Suspense fallback={null}>
      {isArriving(space) && <Arriving space={space} />}
      <Place path={path} />
    </Suspense>
  )
}
