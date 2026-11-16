// Sync across devices (see src/sync/): what the window and the main process tell each other about it.

/** Where the data is synced to. */
export type SyncTarget =
  | { kind: 'folder'; path: string }
  | { kind: 'webdav'; url: string; user: string; password: string }
  /** BrainSpace's own sync server; `user` is the account that signed in. */
  | { kind: 'server'; url: string; user: string }

/** What is at a place the user named, before connecting to it. */
export interface SyncInspect {
  /** The target as it will be used: for a folder that holds other things, a BrainSpace folder inside it. */
  target: SyncTarget
  /** Whether BrainSpace data is there already. */
  exists: boolean
  /** Whether it is encrypted: connecting needs its sync password or recovery key. */
  encrypted: boolean
}

export interface SyncConnect {
  target: SyncTarget
  /** For an encrypted target its password or recovery key; for a new target the password to encrypt it with, or null for none. */
  password: string | null
}

/**
 * The two places the data can be synced to, each on its own or both at once: cloud storage (a folder or a WebDAV
 * server) and a BrainSpace sync server. Both get everything.
 */
export type SyncPlace = 'cloud' | 'server'

export const SYNC_PLACES: readonly SyncPlace[] = ['cloud', 'server']

export const syncPlaceOf = (target: Pick<SyncTarget, 'kind'>): SyncPlace => (target.kind === 'server' ? 'server' : 'cloud')

/** The sync with one of the two places. */
export interface SyncPlaceStatus {
  /** Null: not set up. The WebDAV password stays in the main process. */
  target: { kind: 'folder'; path: string } | { kind: 'webdav'; url: string; user: string } | { kind: 'server'; url: string; user: string } | null
  encrypted: boolean
  state: 'off' | 'idle' | 'syncing' | 'error'
  /** Epoch ms of the last successful sync. */
  lastSync: number | null
  error: string | null
  /** Changes made here that the target has not got yet. */
  pending: boolean
  /** Files on the target that could not be read; they are tried again. */
  unreadable: number
}

export type SyncStatus = Record<SyncPlace, SyncPlaceStatus>

export interface SyncConnected {
  status: SyncStatus
  /** Shown once, when a new target was encrypted: it opens the target when the password is lost. */
  recoveryKey: string | null
}

/** What a sync server says about itself before anyone signs in. */
export interface SyncServerInfo {
  /** The address as it is used. */
  url: string
  /** Whether one can sign in with a user name and password, and create an account. */
  local: boolean
  registration: boolean
  /** The names of the OpenID Connect providers one can sign in with. */
  providers: string[]
}
