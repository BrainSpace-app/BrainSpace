import { isObject } from './objects'
import type { SyncPerson, SyncRole } from './sync'

export const SHARED_SPACES_SETTING = 'sharedSpaces'
export const PRIVATE_FOLDER = 'Private'
export const HERE_FOR_MS = 60_000

export type MemberRole = Exclude<SyncRole, 'owner'>

export interface SharedSpaceMount {
  doc: string
  path: string
}

export interface SharedSpaceMember {
  name: string
  role: SyncRole
  state: 'member' | 'invited'
  me: boolean
  here: boolean
  fingerprintWords: string | null
  fingerprint: string | null
  verified: boolean
  keyChanged: boolean
  unconfirmed?: boolean
}

export interface SharedSpaceLink {
  id: string
  role: MemberRole
  createdAt: number
  expiresAt: number | null
  usesLeft: number | null
  url: string | null
}

export interface SharedSpaceSummary extends SharedSpaceMount {
  role: SyncRole
  owner: string
  members: Pick<SharedSpaceMember, 'name' | 'role' | 'state' | 'me' | 'here'>[]
}

export interface SharedSpaceInfo {
  path: string
  shared: boolean
  reason: SharedSpaceObstacle | null
  me: string
  role: SyncRole | null
  owner: string | null
  members: SharedSpaceMember[]
  links: SharedSpaceLink[]
  canLink: boolean
  pendingRemovals: string[]
}

export type SharedSpaceObstacle =
  | { kind: 'no-server' }
  | { kind: 'signed-out' }
  | { kind: 'server-too-old' }
  | { kind: 'files-off' }
  | { kind: 'inside-shared'; path: string }
  | { kind: 'contains-shared'; path: string }
  | { kind: 'deck-shared'; deck: string }
  | { kind: 'error'; message: string }

export interface SharedSpaceLinkInput {
  role: MemberRole
  expiresInDays: number | null
  uses: number | null
}

export interface SharedSpaceInvite {
  serverUrl: string
  next: 'connect' | 'other-server' | 'unlock' | 'join' | 'open'
  connectedTo: string | null
  name: string | null
  owner: string | null
  role: MemberRole | null
  path: string | null
}

export interface LostSharedSpace {
  doc: string
  name: string | null
  owner: string
}

export interface SharedSpacesApi {
  sharedSpaces(): Promise<SharedSpaceSummary[]>
  sharedSpaceInfo(path: string, maySync?: boolean): Promise<SharedSpaceInfo>
  shareSpace(path: string): Promise<SharedSpaceInfo>
  sharedSpacePerson(name: string): Promise<SyncPerson>
  sharedSpaceAdd(path: string, name: string, role: MemberRole, confirmed: string): Promise<SharedSpaceInfo>
  sharedSpaceSetRole(path: string, name: string, role: MemberRole): Promise<SharedSpaceInfo>
  sharedSpaceVerify(path: string, name: string, verified: boolean, shown: string | null): Promise<SharedSpaceInfo>
  sharedSpaceRemove(path: string, name: string): Promise<SharedSpaceInfo>
  sharedSpaceCreateLink(path: string, input: SharedSpaceLinkInput): Promise<SharedSpaceInfo>
  sharedSpaceRevokeLink(path: string, id: string): Promise<SharedSpaceInfo>
  sharedSpaceOpenLink(url: string): Promise<SharedSpaceInvite>
  sharedSpaceJoin(url: string): Promise<SharedSpaceMount>
  sharedSpacesLost(): Promise<LostSharedSpace[]>
  sharedSpaceTakeBack(doc: string): Promise<SharedSpaceMount>
  sharedSpaceLeave(path: string): Promise<void>
  sharedSpaceHere(path: string): Promise<void>
  sharedSpaceOpen(path: string | null, beside?: string | null): Promise<void>
  sharedSpaceClipboardLink(): Promise<string | null>
  onSharedSpaces(handler: (spaces: SharedSpaceSummary[]) => void): () => void
}

const JOIN_LINK = /https?:\/\/[^\s<>"'#?]{1,500}\/join\/[0-9a-f]{32}\/?#[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/

export const findJoinLink = (text: string): string | null => JOIN_LINK.exec(text)?.[0] ?? null


const DOC = /^s-[0-9a-f-]{8,64}$/

export function readSharedSpaces(stored: unknown): SharedSpaceMount[] {
  if (!isObject(stored)) return []
  return Object.entries(stored).flatMap(([doc, path]) => (DOC.test(doc) && typeof path === 'string' && path !== '' ? [{ doc, path }] : []))
}

const within = (path: string, folder: string): boolean => path === folder || path.startsWith(`${folder}/`)

const sameName = (a: string, b: string): boolean => a.normalize('NFC').toLowerCase() === b.normalize('NFC').toLowerCase()

export const privateFolderOf = (space: string): string => `${space}/${PRIVATE_FOLDER}`

export function sharedSpaceOf(mounts: readonly SharedSpaceMount[], path: string): SharedSpaceMount | null {
  return mounts.find((mount) => within(path, mount.path)) ?? null
}

export function relocateSharedSpaces(mounts: readonly SharedSpaceMount[], from: string, to: string): SharedSpaceMount[] {
  return mounts.map((mount) => (within(mount.path, from) ? { ...mount, path: `${to}${mount.path.slice(from.length)}` } : mount))
}

export function movesIntoShared(mounts: readonly SharedSpaceMount[], from: string, folder: string): boolean {
  return sharedSpaceOf(mounts, folder) !== null && mounts.some((mount) => within(mount.path, from))
}

export function isPrivatePath(mounts: readonly SharedSpaceMount[], path: string): boolean {
  const mount = sharedSpaceOf(mounts, path)
  return mount !== null && path !== mount.path && sameName(path.slice(mount.path.length + 1).split('/')[0], PRIVATE_FOLDER)
}

export const isPrivateFolder = (mounts: readonly SharedSpaceMount[], path: string): boolean =>
  isPrivatePath(mounts, path) && !path.slice(sharedSpaceOf(mounts, path)!.path.length + 1).includes('/')

export function leftOutOf(mounts: readonly SharedSpaceMount[], root: string): (path: string) => boolean {
  const rootIsPrivate = isPrivatePath(mounts, root)
  return (path) => !rootIsPrivate && isPrivatePath(mounts, path)
}

export function sharedWith(mounts: readonly SharedSpaceMount[], path: string): SharedSpaceMount | null {
  return isPrivatePath(mounts, path) ? null : sharedSpaceOf(mounts, path)
}

const evenly = (path: string): string => path.normalize('NFC').toLowerCase()

export function sharedByMove(mounts: readonly SharedSpaceMount[], from: string, folder: string): SharedSpaceMount | null {
  const even = mounts.map((mount) => ({ ...mount, path: evenly(mount.path) }))
  const into = isPrivatePath(even, evenly(from)) ? sharedWith(even, evenly(folder)) : null
  return mounts.find((mount) => mount.doc === into?.doc) ?? null
}
