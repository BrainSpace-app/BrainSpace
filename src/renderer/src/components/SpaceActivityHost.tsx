import { lazy, Suspense, useEffect } from 'react'
import type { DeckInfo } from '../../../shared/api'
import { sharedWith, type SharedSpaceSummary } from '../../../shared/sharedSpaces'
import { activityChanged, closeActivity, knowDecks, knowWorkers, loadUnseen, resetActivity, useActivity } from '../spaceActivityStore'

const Panel = lazy(() => import('./SpaceActivityPanel').then((m) => ({ default: m.SpaceActivityPanel })))

const TOGETHER_MS = 300
const WORKERS_EVERY_MS = 20_000
const TELL_EVERY_MS = 25_000

export type ActivityTarget = { path: string | null; deckId: number | null; folder?: boolean }

export type OpenItem = { path: string } | { deckId: number; folder: string | null }

const isShown = (): boolean => document.visibilityState === 'visible'

function useActivityEvents(paths: string): void {
  useEffect(() => {
    const changed = new Set<string>()
    let timer: ReturnType<typeof setTimeout> | undefined
    const flush = (): void => {
      timer = undefined
      changed.forEach(activityChanged)
      changed.clear()
      void loadUnseen()
    }
    const stop = window.api.onSpaceActivity((space) => {
      changed.add(space)
      timer ??= setTimeout(flush, TOGETHER_MS)
    })
    return () => {
      stop()
      clearTimeout(timer)
    }
  }, [])
  useEffect(() => void loadUnseen(), [paths])
}

function useWorkers(space: SharedSpaceSummary | null): void {
  const path = space?.path ?? null
  const version = useActivity((state) => (path === null ? 0 : state.versions[path] ?? 0))
  const me = space?.members.find((member) => member.me)?.name
  useEffect(() => () => knowWorkers([]), [path])
  useEffect(() => {
    if (path === null) return
    let current = true
    const load = (): void => {
      if (!isShown()) return
      window.api.spaceWorkers(path).then(
        (list) => current && knowWorkers((list ?? []).filter((one) => one.name !== me)),
        () => {}
      )
    }
    load()
    const timer = setInterval(load, WORKERS_EVERY_MS)
    document.addEventListener('visibilitychange', load)
    return () => {
      current = false
      clearInterval(timer)
      document.removeEventListener('visibilitychange', load)
    }
  }, [path, me, version, space])
}

function TellWorkingOn({ space, item }: { space: string; item: { path: string } | { deckId: number } }) {
  const key = 'path' in item ? item.path : item.deckId
  useEffect(() => {
    const tell = (): void =>
      void window.api.spaceWorkingOn(space, isShown() ? (typeof key === 'string' ? { path: key } : { deckId: key }) : null).catch(() => {})
    const repeat = (): void => {
      if (isShown()) tell()
    }
    tell()
    const timer = setInterval(repeat, TELL_EVERY_MS)
    document.addEventListener('visibilitychange', tell)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', tell)
    }
  }, [space, key])
  useEffect(() => () => void window.api.spaceWorkingOn(space, null).catch(() => {}), [space])
  return null
}

const folderOf = (item: OpenItem): string | null => ('path' in item ? item.path : item.folder)

export function SpaceActivityHost({
  spaces,
  place,
  open,
  decks,
  onOpen
}: {
  spaces: readonly SharedSpaceSummary[]
  place: string | null
  open: readonly OpenItem[]
  decks: readonly DeckInfo[]
  onOpen: (target: ActivityTarget) => void
}) {
  const opened = useActivity((state) => state.opened)
  const mount = place === null ? null : sharedWith(spaces, place)
  useActivityEvents(spaces.map((space) => space.path).join('\n'))
  useWorkers((mount && spaces.find((space) => space.doc === mount.doc)) ?? null)
  useEffect(() => knowDecks(decks), [decks])
  useEffect(() => resetActivity, [])
  const told = new Map<string, OpenItem>()
  for (const item of open) {
    const folder = folderOf(item)
    const shared = folder === null ? null : sharedWith(spaces, folder)
    if (shared && !told.has(shared.path)) told.set(shared.path, item)
  }
  const openedSpace = opened && spaces.find((space) => space.path === opened.space)
  const isGone = opened !== null && !openedSpace
  useEffect(() => {
    if (isGone) closeActivity()
  }, [isGone])
  return (
    <>
      {[...told].map(([space, item]) => (
        <TellWorkingOn key={space} space={space} item={item} />
      ))}
      {opened && openedSpace && (
        <Suspense fallback={null}>
          <Panel key={openedSpace.path} space={openedSpace} opened={opened} onOpen={onOpen} />
        </Suspense>
      )}
    </>
  )
}
