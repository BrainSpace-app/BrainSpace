import { lazy, Suspense, type ComponentProps, type ReactNode } from 'react'
import { sharedWith } from '../../../shared/sharedSpaces'
import { isMobile } from '../platform'
import { useSharedSpaces } from '../sharedSpaces'
import type { HistoryOf } from '../spaceActivityStore'
import type { WorkerMark as WorkerMarkPart } from './SpaceActivityMarks'
import type { SpaceActivityHost } from './SpaceActivityHost'

const Mark = lazy(() => import('./SpaceActivityMarks').then((m) => ({ default: m.WorkerMark })))
const Edit = lazy(() => import('./SpaceActivityMarks').then((m) => ({ default: m.LastEdit })))
const Host = lazy(() => import('./SpaceActivityHost').then((m) => ({ default: m.SpaceActivityHost })))

export function WorkerMark(props: ComponentProps<typeof WorkerMarkPart>) {
  const { spaces } = useSharedSpaces()
  const path = 'path' in props ? props.path : null
  if (isMobile || spaces.length === 0 || (path !== null && !sharedWith(spaces, path))) return null
  return (
    <Suspense fallback={null}>
      <Mark {...props} />
    </Suspense>
  )
}

export function LastEdit({ folder, item, separated = false, children = null }: {
  folder: string | null
  item: HistoryOf
  separated?: boolean
  children?: ReactNode
}) {
  const { spaces } = useSharedSpaces()
  const mount = !isMobile && folder !== null ? sharedWith(spaces, folder) : null
  const space = mount && spaces.find((one) => one.doc === mount.doc)
  if (!space) return children
  return (
    <Suspense fallback={children}>
      <Edit space={space.path} item={item} keepsBoth={space.role === 'read'} separated={separated}>
        {children}
      </Edit>
    </Suspense>
  )
}

export function SpaceActivity(props: Omit<ComponentProps<typeof SpaceActivityHost>, 'spaces'>) {
  const { spaces } = useSharedSpaces()
  if (isMobile || spaces.length === 0) return null
  return (
    <Suspense fallback={null}>
      <Host {...props} spaces={spaces} />
    </Suspense>
  )
}
