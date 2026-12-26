import { Users } from 'lucide-react'
import { lazy, Suspense, useEffect, useRef } from 'react'
import { sharedSpaceOf, type SharedSpaceMount } from '../../../shared/sharedSpaces'
import { isMobile } from '../platform'
import { isArriving, useSharedSpaces } from '../sharedSpaces'
import { Button } from './shadcn/button'
import { DropdownMenuItem } from './shadcn/dropdown-menu'

const Mark = lazy(() => import('./SharedSpaceMarks').then((m) => ({ default: m.SharedMark })))
const Badge = lazy(() => import('./SharedSpaceMarks').then((m) => ({ default: m.SharedBadge })))
const Members = lazy(() => import('./SharedSpaceMarks').then((m) => ({ default: m.SpaceMembers })))
const Arriving = lazy(() => import('./SpaceArriving').then((m) => ({ default: m.SpaceArriving })))
const Place = lazy(() => import('./SharedSpaceMarks').then((m) => ({ default: m.SharedPlace })))

const HIDDEN_FOR_MS = 60_000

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

function useTellOpen(spaces: readonly SharedSpaceMount[], path: string | null, beside: string | null): void {
  const placeOf = (shown: string | null): string | null => (shown === null ? null : (sharedSpaceOf(spaces, shown)?.path ?? null))
  const main = placeOf(path)
  const side = placeOf(beside)
  const hasSpaces = spaces.length > 0
  const told = useRef<string | null>(null)
  useEffect(() => {
    if (!hasSpaces && told.current === null) return
    let hiding: ReturnType<typeof setTimeout> | undefined
    const tell = (one: string | null, other: string | null): void => {
      const next = JSON.stringify([one, other])
      if (next === told.current) return
      told.current = next
      void window.api.sharedSpaceOpen(one, other).catch(() => {
        if (told.current === next) told.current = null
      })
    }
    const look = (): void => {
      clearTimeout(hiding)
      if (document.visibilityState === 'visible') tell(main, side)
      else hiding = setTimeout(() => tell(null, null), HIDDEN_FOR_MS)
    }
    look()
    document.addEventListener('visibilitychange', look)
    return () => {
      clearTimeout(hiding)
      document.removeEventListener('visibilitychange', look)
    }
  }, [hasSpaces, main, side])
}

export function SharedPlace({ path, beside = null }: { path: string | null; beside?: string | null }) {
  const { spaces } = useSharedSpaces()
  useTellOpen(spaces, path, beside)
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
