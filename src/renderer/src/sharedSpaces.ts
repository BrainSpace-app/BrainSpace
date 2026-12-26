import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { DeckInfo } from '../../shared/api'
import { isWithin, noteName, type NoteEntry } from '../../shared/notes'
import {
  isPrivateFolder,
  isPrivatePath,
  PRIVATE_FOLDER,
  privateFolderOf,
  readSharedSpaces,
  SHARED_SPACES_SETTING,
  sharedSpaceOf,
  sharedWith,
  type SharedSpaceMount,
  type SharedSpaceSummary
} from '../../shared/sharedSpaces'
import type { SyncRole } from '../../shared/sync'
import type { MenuItem } from './components/RowMenu'
import type { CarriedItem } from './dragItem'
import { unlessSame } from './noteSession'
import { useSetting } from './settings'
import { errorMessage, plural, type Notify } from './util'

export const ONLY_FOR_ME = 'Only for me'
export const SHARE_WITH_EVERYONE = 'Share with everyone here'
export const ROLE_LABELS: Record<SyncRole, string> = { owner: 'Owner', write: 'Can edit', read: 'Can read' }

type Dialog = { kind: 'share'; path: string } | { kind: 'join'; link: string | null; opening: number }

export interface Leaving {
  name: string
  count?: number
  from: string | null
  to: string
}

export interface LeavingQuestion {
  name: string
  count: number
  space: SharedSpaceSummary
  answer: (move: boolean) => void
}

export interface SharedSpacesState {
  spaces: SharedSpaceSummary[]
  dialog: Dialog | null
  leaving: LeavingQuestion | null
  mayLeave: (move: Leaving) => Promise<boolean>
  watch: () => () => void
  share: (path: string) => void
  join: (link?: string) => void
  close: () => void
  mayRemove: (path: string) => boolean
}

const NO_SPACES: SharedSpaceSummary[] = []

export const SharedSpacesContext = createContext<SharedSpacesState>({
  spaces: NO_SPACES,
  dialog: null,
  leaving: null,
  mayLeave: () => Promise.resolve(true),
  watch: () => () => {},
  share: () => {},
  join: () => {},
  close: () => {},
  mayRemove: () => true
})

export const useSharedSpaces = (): SharedSpacesState => useContext(SharedSpacesContext)

export const spaceName = (path: string): string => noteName(path.split('/').at(-1) ?? path)

const hasSharedSpaces = (stored: unknown): boolean => readSharedSpaces(stored).length > 0

export function useSharedSpacesState(notify: Notify): SharedSpacesState {
  const [spaces, setSpaces] = useState<SharedSpaceSummary[]>(NO_SPACES)
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [hasMounts] = useSetting(SHARED_SPACES_SETTING, hasSharedSpaces)
  const [isWatched, setIsWatched] = useState(false)
  const isUsed = hasMounts || spaces.length > 0 || dialog !== null || isWatched
  useEffect(() => {
    if (!isUsed || typeof window.api.sharedSpaces !== 'function') return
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
  }, [isUsed])
  const [leaving, setLeaving] = useState<LeavingQuestion | null>(null)
  const pending = useRef<LeavingQuestion | null>(null)
  const mayLeave = useCallback(
    ({ name, count = 1, from, to }: Leaving): Promise<boolean> => {
      const mount = sharedWith(spaces, to)
      const space = mount && from !== null && isPrivatePath(spaces, from) ? spaces.find((one) => one.doc === mount.doc) : undefined
      if (!space) return Promise.resolve(true)
      pending.current?.answer(false)
      return new Promise((resolve) => {
        const answer = (move: boolean): void => {
          pending.current = null
          setLeaving(null)
          resolve(move)
        }
        pending.current = { name, count, space, answer }
        setLeaving(pending.current)
      })
    },
    [spaces]
  )
  const watch = useCallback(() => {
    setIsWatched(true)
    return () => setIsWatched(false)
  }, [])
  const share = useCallback((path: string) => setDialog({ kind: 'share', path }), [])
  const openings = useRef(0)
  const join = useCallback((link?: string) => setDialog({ kind: 'join', link: link ?? null, opening: ++openings.current }), [])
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
  return useMemo(() => ({ spaces, dialog, leaving, mayLeave, watch, share, join, close, mayRemove }), [spaces, dialog, leaving, mayLeave, watch, share, join, close, mayRemove])
}

export const isArriving = (space: SharedSpaceSummary): boolean => space.role !== 'owner' && space.members.length === 0

export const SPACES_END_EVERYWHERE =
  'Your shared spaces become ordinary ones, also on the other devices that use your cloud storage. Get them back with Join a shared space… when the server is connected again.'

export { isPrivateFolder }

export const placeName = (mounts: readonly SharedSpaceMount[], path: string): string | null =>
  isPrivateFolder(mounts, path) ? ONLY_FOR_ME : null

export const placeTitle = (mounts: readonly SharedSpaceMount[], path: string): string => placeName(mounts, path) ?? spaceName(path)

export function placePath(mounts: readonly SharedSpaceMount[], path: string): string {
  const mount = sharedSpaceOf(mounts, path)
  if (!mount || !isPrivatePath(mounts, path)) return path
  return [mount.path, ONLY_FOR_ME, ...path.slice(mount.path.length + 1).split('/').slice(1)].join('/')
}

export async function spaceToShare(mounts: readonly SharedSpaceMount[], root: Pick<DeckInfo, 'id' | 'folderPath'>): Promise<string | null> {
  const mount = sharedWith(mounts, root.folderPath ?? '')
  if (!mount) return null
  const isSharedAlone = await window.api.syncDeckSharedAlone(root.id).catch(() => false)
  return isSharedAlone ? null : mount.path
}

export const withoutPrivate = (mounts: readonly SharedSpaceMount[], folder: string): string =>
  mounts.some((mount) => isWithin(mount.path, folder)) ? `, without “${ONLY_FOR_ME}”` : ''

export function topDeck(decks: readonly DeckInfo[], id: number): DeckInfo | undefined {
  let deck = decks.find((one) => one.id === id)
  while (deck && deck.parentId !== null) {
    const parent = deck.parentId
    deck = decks.find((one) => one.id === parent)
  }
  return deck
}

export function placeOf(decks: readonly DeckInfo[], item: CarriedItem): string | null {
  if (item.kind === 'image') return null
  if (item.kind !== 'deck') return item.path
  return topDeck(decks, item.id)?.folderPath ?? null
}

export function leavingTogether<T extends CarriedItem>(mounts: readonly SharedSpaceMount[], decks: readonly DeckInfo[], items: readonly T[], to: string, nameOf: (item: T) => string): Leaving {
  const kept = items.filter((item) => isPrivatePath(mounts, placeOf(decks, item) ?? ''))
  const [first = items[0]] = kept
  return { name: nameOf(first), ...(kept.length > 1 ? { count: kept.length } : {}), from: placeOf(decks, first), to }
}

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
    return { label: ONLY_FOR_ME, folder: privateFolderOf(mount.path), space: mount.path }
  }
  if ((kind === 'folder' && isPrivateFolder(spaces, path)) || space.role === 'read') return null
  return { label: SHARE_WITH_EVERYONE, folder: mount.path, space: mount.path }
}

function foldersIn(entries: readonly NoteEntry[], path: string): string[] {
  for (const entry of entries) {
    if (entry.kind !== 'folder' || !isWithin(path, entry.path)) continue
    return entry.path === path ? entry.children.flatMap((child) => (child.kind === 'folder' ? [child.path] : [])) : foldersIn(entry.children, path)
  }
  return []
}

export async function preparePlace(move: PlaceMove): Promise<string> {
  if (isSharing(move)) return move.folder
  const there = foldersIn(await window.api.noteTree(), move.space).filter((path) => isPrivateFolder([{ doc: '', path: move.space }], path))
  if (there.length) return there.includes(move.folder) ? move.folder : there[0]
  const made = await window.api.createNoteFolder(move.space, PRIVATE_FOLDER)
  if (made !== move.folder) throw new Error(`The folder “${PRIVATE_FOLDER}” could not be made, so nothing was moved`)
  return made
}

const saysPlural = (what: string | number): boolean => typeof what === 'number' && what !== 1
const subjectOf = (what: string | number): string => (typeof what === 'number' ? plural(what, 'item') : `“${what}”`)

export const nowOnlyForMe = (what: string | number, hadOthers = true): string =>
  `${subjectOf(what)} ${saysPlural(what) ? 'are' : 'is'} only for you now${hadOthers ? `. The others no longer have ${saysPlural(what) ? 'them' : 'it'}.` : ''}`

export const nowShared = (what: string | number): string => `${subjectOf(what)} ${saysPlural(what) ? 'are' : 'is'} shared with everyone here`

export function crossingMessage(spaces: readonly SharedSpaceSummary[], what: string | number, from: readonly (string | null)[], to: string): string | null {
  const mount = sharedSpaceOf(spaces, to)
  const space = mount && spaces.find((one) => one.doc === mount.doc)
  if (!space || from.length === 0) return null
  const isKept = isPrivatePath(spaces, to)
  const crosses = (path: string | null): boolean => path !== null && sharedSpaceOf(spaces, path)?.doc === space.doc && isPrivatePath(spaces, path) !== isKept
  if (!from.every(crosses)) return null
  if (isKept) return nowOnlyForMe(what, space.role !== 'read')
  return space.role === 'read' ? null : nowShared(what)
}

export type PlacedItem = { kind: 'deck'; folder: string | null } | { kind: 'folder' | 'note' | 'pdf' | 'file'; path: string }

const placeOfItem = (item: PlacedItem): string | null => (item.kind === 'deck' ? item.folder : item.path)

export const moveOf = (spaces: readonly SharedSpaceSummary[], item: PlacedItem): PlaceMove | null => {
  const path = placeOfItem(item)
  return path ? placeMove(spaces, path, item.kind === 'folder' ? 'folder' : 'item') : null
}

async function startPlacing(move: PlaceMove, notify: Notify, moveTo: (folder: string) => unknown): Promise<void> {
  try {
    await moveTo(await preparePlace(move))
  } catch (e) {
    notify(errorMessage(e), 'error')
  }
}

export function placeItems(spaces: readonly SharedSpaceSummary[], item: PlacedItem, notify: Notify, moveTo: (folder: string) => unknown): MenuItem[] {
  const move = moveOf(spaces, item)
  return move ? [[move.label, () => void startPlacing(move, notify, moveTo)]] : []
}

const isSharing = (move: PlaceMove): boolean => move.folder === move.space

const severalLabel = (move: PlaceMove, items: string, isOneOfSeveral: boolean): string =>
  isSharing(move) ? `Share ${items} with everyone ${isOneOfSeveral ? `in “${spaceName(move.space)}”` : 'here'}` : `Keep ${items} only for me${isOneOfSeveral ? ` in “${spaceName(move.space)}”` : ''}`

export function placeSeveral<T>(
  spaces: readonly SharedSpaceSummary[],
  items: readonly { item: PlacedItem; is: T }[],
  notify: Notify,
  moveTo: (items: T[], folder: string) => unknown
): MenuItem[] {
  const groups = new Map<string, { move: PlaceMove; items: T[] }>()
  for (const { item, is } of items) {
    const move = moveOf(spaces, item)
    if (!move) continue
    const group = groups.get(move.folder) ?? { move, items: [] }
    group.items.push(is)
    groups.set(move.folder, group)
  }
  return [...groups.values()].map(({ move, items: some }, _index, all) => [
    severalLabel(move, plural(some.length, 'item'), all.length > 1 && all.some((other) => other.move !== move && isSharing(other.move) === isSharing(move))),
    () => void startPlacing(move, notify, (folder) => moveTo(some, folder))
  ])
}
