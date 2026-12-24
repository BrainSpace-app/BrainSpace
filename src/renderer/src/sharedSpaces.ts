import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { isWithin, noteName, type NoteEntry } from '../../shared/notes'
import {
  isPrivatePath,
  PRIVATE_FOLDER,
  privateFolderOf,
  sharedSpaceOf,
  type SharedSpaceMount,
  type SharedSpaceSummary
} from '../../shared/sharedSpaces'
import type { SyncRole } from '../../shared/sync'
import type { MenuItem } from './components/RowMenu'
import { unlessSame } from './noteSession'
import { plural, type Notify } from './util'

export const ONLY_FOR_ME = 'Only for me'
export const ROLE_LABELS: Record<SyncRole, string> = { owner: 'Owner', write: 'Can edit', read: 'Can read' }

type Dialog = { kind: 'share'; path: string } | { kind: 'join' }

export interface SharedSpacesState {
  spaces: SharedSpaceSummary[]
  dialog: Dialog | null
  share: (path: string) => void
  join: () => void
  close: () => void
  mayRemove: (path: string) => boolean
}

const NO_SPACES: SharedSpaceSummary[] = []

export const SharedSpacesContext = createContext<SharedSpacesState>({
  spaces: NO_SPACES,
  dialog: null,
  share: () => {},
  join: () => {},
  close: () => {},
  mayRemove: () => true
})

export const useSharedSpaces = (): SharedSpacesState => useContext(SharedSpacesContext)

export const spaceName = (path: string): string => noteName(path.split('/').at(-1) ?? path)

export function useSharedSpacesState(notify: Notify): SharedSpacesState {
  const [spaces, setSpaces] = useState<SharedSpaceSummary[]>(NO_SPACES)
  const [dialog, setDialog] = useState<Dialog | null>(null)
  useEffect(() => {
    if (typeof window.api.sharedSpaces !== 'function') return
    let heard = false
    const stop = window.api.onSharedSpaces((next) => {
      heard = true
      setSpaces(unlessSame(next ?? NO_SPACES))
    })
    window.api.sharedSpaces().then(
      (next) => !heard && setSpaces(unlessSame(next ?? NO_SPACES)),
      () => {}
    )
    return stop
  }, [])
  const share = useCallback((path: string) => setDialog({ kind: 'share', path }), [])
  const join = useCallback(() => setDialog({ kind: 'join' }), [])
  const close = useCallback(() => setDialog(null), [])
  const mayRemove = useCallback(
    (path: string): boolean => {
      const held = spaces.find((space) => isWithin(space.path, path))
      if (!held) return true
      notify(`${held.role === 'owner' ? 'Stop sharing' : 'Leave'} “${spaceName(held.path)}” first`, 'error')
      share(held.path)
      return false
    },
    [spaces, notify, share]
  )
  return useMemo(() => ({ spaces, dialog, share, join, close, mayRemove }), [spaces, dialog, share, join, close, mayRemove])
}

export const isPrivateFolder = (mounts: readonly SharedSpaceMount[], path: string): boolean =>
  mounts.some((mount) => privateFolderOf(mount.path) === path)

export const placeName = (mounts: readonly SharedSpaceMount[], path: string): string | null =>
  isPrivateFolder(mounts, path) ? ONLY_FOR_ME : null

export function withPlaceNames(entries: NoteEntry[], mounts: readonly SharedSpaceMount[]): NoteEntry[] {
  return entries.map((entry) =>
    entry.kind === 'folder' ? { ...entry, name: placeName(mounts, entry.path) ?? entry.name, children: withPlaceNames(entry.children, mounts) } : entry
  )
}

export const othersIn = (space: Pick<SharedSpaceSummary, 'members'>): SharedSpaceSummary['members'] =>
  space.members.filter((member) => !member.me && member.state === 'member')

export function sharedLabel(space: Pick<SharedSpaceSummary, 'members'>): string {
  const count = othersIn(space).length
  return count === 0 ? 'Shared' : `Shared with ${count} ${count === 1 ? 'person' : 'people'}`
}

export function membersLabel(space: Pick<SharedSpaceSummary, 'members'>): string {
  const here = othersIn(space).filter((member) => member.here).map((member) => member.name)
  const members = plural(space.members.filter((member) => member.state === 'member').length, 'member')
  return here.length ? `${members}, here now: ${here.join(', ')}` : members
}

export interface PlaceMove {
  label: string
  folder: string
  space: string
}

export function placeMove(spaces: readonly SharedSpaceSummary[], path: string, kind: 'folder' | 'item'): PlaceMove | null {
  const mount = sharedSpaceOf(spaces, path)
  if (!mount) return null
  const space = spaces.find((candidate) => candidate.path === mount.path)!
  if (!isPrivatePath(spaces, path)) {
    if (kind === 'folder' && path === mount.path) return null
    return { label: `Move to “${ONLY_FOR_ME}”`, folder: privateFolderOf(mount.path), space: mount.path }
  }
  if ((kind === 'folder' && path === privateFolderOf(mount.path)) || space.role === 'read') return null
  return { label: 'Share with this space', folder: mount.path, space: mount.path }
}

const hasFolder = (entries: readonly NoteEntry[], path: string): boolean =>
  entries.some((entry) => entry.kind === 'folder' && (entry.path === path || (isWithin(path, entry.path) && hasFolder(entry.children, path))))

export async function preparePlace(move: PlaceMove): Promise<void> {
  if (move.folder !== privateFolderOf(move.space)) return
  if (hasFolder(await window.api.noteTree(), move.folder)) return
  const made = await window.api.createNoteFolder(move.space, PRIVATE_FOLDER)
  if (made !== move.folder) throw new Error(`The folder “${PRIVATE_FOLDER}” could not be made, so nothing was moved`)
}

export type PlacedItem = { kind: 'deck'; folder: string | null } | { kind: 'folder' | 'note' | 'pdf' | 'file'; path: string }

export function placeItems(spaces: readonly SharedSpaceSummary[], item: PlacedItem, notify: Notify, moveTo: (folder: string) => unknown): MenuItem[] {
  const path = item.kind === 'deck' ? item.folder : item.path
  const move = path ? placeMove(spaces, path, item.kind === 'folder' ? 'folder' : 'item') : null
  if (!move) return []
  const start = async (): Promise<void> => {
    try {
      await preparePlace(move)
      await moveTo(move.folder)
    } catch (e) {
      notify(e instanceof Error ? e.message : String(e), 'error')
    }
  }
  return [[move.label, () => void start()]]
}
