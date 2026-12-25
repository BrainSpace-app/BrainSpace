// Sync across devices (see src/sync/): what the window and the main process tell each other about it.

import type { SyncProgress } from './spaceActivity'

/**
 * Where the data is synced to. A folder's `path` is a path on the desktop; in the mobile app it is what the system's
 * folder picker gave (mobile/src/sync.ts), shown as its `label`.
 */
export type FolderTarget = { kind: 'folder'; path: string; label?: string }
export type SyncTarget =
  | FolderTarget
  | { kind: 'webdav'; url: string; user: string; password: string }
  /** A storage a plug-in provides (`syncTargets` in its manifest); its own settings hold what it needs to reach it. */
  | { kind: 'plugin'; pluginId: string; targetId: string }
  /** BrainSpace's own sync server; `user` is the account that signed in. */
  | { kind: 'server'; url: string; user: string }

/** A target the app reaches itself as files: not a plug-in's, nor a sync server. */
export type OwnTarget = Extract<SyncTarget, { kind: 'folder' | 'webdav' }>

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

/**
 * The two places the data can be synced to, each on its own or both at once: cloud storage (a folder, a WebDAV
 * server or a plug-in's storage) and a BrainSpace sync server. Both get everything; decks are shared with other
 * people through the server.
 */
export type SyncPlace = 'cloud' | 'server'

export const SYNC_PLACES: readonly SyncPlace[] = ['cloud', 'server']

export const syncPlaceOf = (target: Pick<SyncTarget, 'kind'>): SyncPlace => (target.kind === 'server' ? 'server' : 'cloud')

/** The sync with one of the two places. */
export interface SyncPlaceStatus {
  /** Null: not set up. The WebDAV password stays in the main process. */
  target:
    | FolderTarget
    | { kind: 'webdav'; url: string; user: string }
    | { kind: 'plugin'; pluginId: string; targetId: string; label: string; pluginName: string; problem: string | null }
    | { kind: 'server'; url: string; user: string }
    | null
  encrypted: boolean
  state: 'off' | 'idle' | 'syncing' | 'error'
  progress?: SyncProgress | null
  /** Epoch ms of the last successful sync. */
  lastSync: number | null
  error: string | null
  /** Changes made here that the target has not got yet. */
  pending: boolean
  /** Files on the target that could not be read; they are tried again. */
  unreadable: number
  /** On a sync server: the short code of this user's key, which others compare before sharing a deck with them. */
  fingerprint: string | null
  /** What other devices wrote that could not be used here and was left out, described for the user. */
  skipped: string[]
  /**
   * What has to be entered after a start before syncing goes on, on a device without a keychain: BrainSpace does not
   * keep passwords, keys or sign-ins anywhere else. Null when nothing is missing.
   */
  locked: { syncPassword: boolean; webdavPassword: boolean } | null
  /** There is no keychain to use, so the place is unlocked after each start. */
  asksAfterStart: boolean
  signedOut: boolean
}

export interface SyncLibraryStatus {
  files: boolean
  cloudApp: string | null
  folderMissing: boolean
  left: { path: string; reason: string }[]
  emptied?: { path: string; files: number; decks?: number; cards?: number }[]
  heldBack?: string[]
}

export type SyncStatus = Record<SyncPlace, SyncPlaceStatus> & { library: SyncLibraryStatus }

export const progressOf = (status: SyncStatus): SyncProgress | null => status.cloud.progress ?? status.server.progress ?? null

export interface SyncConnected {
  status: SyncStatus
  /** Shown once, when a new target was encrypted: it opens the target when the password is lost. */
  recoveryKey: string | null
}

/** An OpenID Connect provider one can sign in with. */
export interface SyncProvider {
  id: string
  name: string
  /** False while the server could not reach the provider. */
  available: boolean
}

/** What a sync server says about itself before anyone signs in. */
export interface SyncServerInfo {
  /** The address as it is used. */
  url: string
  /** Whether one can sign in with a user name and password, and create an account. */
  local: boolean
  registration: boolean
  /** Who may create an account with a password: `open`, `invite`, `approval` or `closed`; null when the server does not say. */
  registrationMode: string | null
  /** The OpenID Connect providers one can sign in with. */
  providers: SyncProvider[]
  /** What the server can do beyond the API version, e.g. `share`: functions it lacks are switched off. */
  features: string[]
}

export type SyncRole = 'owner' | 'write' | 'read'

/** Who a deck is shared with. */
export interface SyncShare {
  /** Whether the deck can be shared; if not, `reason` says why. */
  available: boolean
  reason: string | null
  /** This user's name on the server, and what they may do with the deck. */
  me: string
  role: SyncRole | null
  members: {
    name: string
    role: SyncRole
    state?: 'member' | 'invited'
    /** Their key as words: the one this device pinned for them, else the server's; compare it with them by another way than the server. */
    fingerprintWords: string | null
    /** The short code of that same key; marking the member as verified names it, so only the key that was shown is verified. */
    fingerprint: string | null
    /** Whether this user marked their key as verified. */
    verified: boolean
    /** A verified member whose key changed since: it may not be them any more. */
    keyChanged: boolean
  }[]
  /** This user's own key as words, which others compare with the one they see for them. */
  meFingerprintWords: string | null
  /** Removals whose rekey is not finished (the new key or the snapshot under it was not uploaded yet), by member name. */
  pendingRemovals: string[]
}

/** Another user of the server, before a deck is shared with them. */
export interface SyncPerson {
  name: string
  /** A short code of their key: comparing it with them (by phone, in person) shows that the server names the right key. */
  fingerprint: string
  /** Their key as words, to read out and compare with them. */
  fingerprintWords: string
  /** The code of the key this device knew for them before, when the server now gives another one. */
  previous: string | null
  /** That earlier key as words. */
  previousWords: string | null
  /** Whether this user marked their key as verified. */
  verified: boolean
  /** A verified user whose key or key version changed since: it may not be them any more. */
  changed: boolean
}

/** Another member's presence in a shared deck: who edits what right now (feature `presence`). */
export interface SyncPresence {
  /** The card they are editing, null when it is only the deck. */
  cardId: number | null
  deckId: number | null
  /** Their user name on the server. */
  from: string
}

/** One recorded version of a card in a shared deck: what it was, and who changed it then. */
export interface SyncCardVersion {
  /** Who made the change, e.g. `ada@laptop`. */
  by: string
  /** Epoch ms. */
  at: number
  front: string
  back: string
  tags: string
  variants: string | null
}

/** One of the account's sign-ins on the sync server (feature `sessions`). */
export interface SyncSession {
  id: string
  /** The device name the app sent, empty when it sent none. */
  name: string
  /** ISO date, null for a sign-in from before the server noted it. */
  createdAt: string | null
  /** ISO date, noted at most every 5 minutes. */
  lastUsedAt: string | null
  /** When the sign-in ends however often it is renewed. */
  endsAt: string
  /** The sign-in the asking device is on. */
  current: boolean
}

/** A provider identity linked to the account on the sync server (feature `identities`). */
export interface SyncIdentity {
  id: string
  provider: string
  name: string
}

/** How the account signs in on the sync server. */
export interface SyncIdentities {
  password: boolean
  identities: SyncIdentity[]
}

/** A deck offered to this account on the sync server, not answered yet (feature `collab`). */
export interface SyncInvitation {
  doc: string
  owner: string
  role: SyncRole
  /** Milliseconds since 1970. */
  invitedAt: number
  /** The deck's name, when the inviting app could wrap it for this account's key; null otherwise. */
  deckName: string | null
}

/** What the account's own decks hold on the sync server (feature `account`). */
export interface SyncStorage {
  usedBytes: number
  /** 0 for no limit. */
  quotaBytes: number
  decks: { id: string; bytes: number }[]
}
