// Sync across devices (see src/sync/): what the window and the main process tell each other about it.

/**
 * Where the data is synced to. A folder's `path` is a path on the desktop; in the mobile app it is what the system's
 * folder picker gave (src/mobile/sync.ts), shown as its `label`.
 */
export type FolderTarget = { kind: 'folder'; path: string; label?: string }
export type SyncTarget =
  | FolderTarget
  | { kind: 'webdav'; url: string; user: string; password: string }
  /** A storage a plug-in provides (`syncTargets` in its manifest); its own settings hold what it needs to reach it. */
  | { kind: 'plugin'; pluginId: string; targetId: string }
/** A target the app reaches itself, not through a plug-in. */
export type OwnTarget = Exclude<SyncTarget, { kind: 'plugin' }>

/** What is at a place the user named, before connecting to it. */
export interface SyncInspect {
  /** The target as it will be used: for a folder that holds other things, a BrainSpace folder inside it. */
  target: SyncTarget
  /** Whether BrainSpace data is there already. */
  exists: boolean
  /** Whether it is encrypted: connecting needs its sync password or recovery key. */
  encrypted: boolean
}

/** The fewest characters a new sync password may have: whoever holds the target's files can guess it offline. */
export const MIN_SYNC_PASSWORD = 10

export interface SyncConnect {
  target: SyncTarget
  /** For an encrypted target its password or recovery key; for a new target the password to encrypt it with, or null for none. */
  password: string | null
  /** The user agreed to sync without encryption; needed for a target that is not encrypted. */
  unencrypted?: boolean
}

export interface SyncStatus {
  /** Null: sync is off. The WebDAV password stays in the main process. */
  target:
    | FolderTarget
    | { kind: 'webdav'; url: string; user: string }
    | { kind: 'plugin'; pluginId: string; targetId: string; label: string; pluginName: string; problem: string | null }
    | null
  encrypted: boolean
  state: 'off' | 'idle' | 'syncing' | 'error'
  /** Epoch ms of the last successful sync. */
  lastSync: number | null
  error: string | null
  /** Changes made here that the target has not got yet. */
  pending: boolean
  /** Files on the target that could not be read; they are tried again. */
  unreadable: number
  /** What other devices wrote that could not be used here and was left out, described for the user. */
  skipped: string[]
  /**
   * What has to be entered after a start before syncing goes on, on a device without a keychain: BrainSpace does not
   * keep passwords and keys anywhere else. Null when nothing is missing.
   */
  locked: { syncPassword: boolean; webdavPassword: boolean } | null
  /** There is no keychain to use, so the sync is unlocked after each start. */
  asksAfterStart: boolean
}

export interface SyncConnected {
  status: SyncStatus
  /** Shown once, when a new target was encrypted: it opens the target when the password is lost. */
  recoveryKey: string | null
}
