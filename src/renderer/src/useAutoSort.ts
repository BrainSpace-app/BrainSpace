import { useEffect, useRef } from 'react'
import type { ContentNode } from '../../shared/folders'
import { parentPath } from '../../shared/notes'
import { filesAreRead, sortNewIn } from '../../shared/spaceAutoSort'
import type { Space } from '../../shared/spaces'

export const SETTLE_MS = 800

interface AutoSort {
  folder: string
  space: Space
  nodes: readonly ContentNode[]
  files: readonly string[] | null
  loaded: boolean
  autoSort: boolean
  isBusy: () => boolean
  onRevise: (update: (space: Space) => Space) => void
}

export function useAutoSort(props: AutoSort): void {
  const { folder, space, nodes, files, loaded, autoSort } = props
  const here = (files ?? []).filter((path) => parentPath(path) === folder)
  const ready = loaded && files !== null && filesAreRead(nodes, here)
  const sort = (now: Space): Space => sortNewIn(now, nodes, here, autoSort)
  const sorted = ready ? sort(space) : space
  const pending = sorted === space ? null : JSON.stringify(sorted.seen)
  const first = space.seen === undefined
  const latest = useRef({ ...props, sort })
  latest.current = { ...props, sort }

  useEffect(() => {
    if (pending === null) return
    if (first) {
      latest.current.onRevise((now) => latest.current.sort(now))
      return
    }
    const timer = setInterval(() => {
      if (latest.current.isBusy()) return
      clearInterval(timer)
      latest.current.onRevise((now) => latest.current.sort(now))
    }, SETTLE_MS)
    return () => clearInterval(timer)
  }, [pending, first])
}
