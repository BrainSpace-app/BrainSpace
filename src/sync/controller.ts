import { MIN_SYNC_PASSWORD, SYNC_PLACES, syncPlaceOf } from '../shared/sync'
import type { OwnTarget, SyncCardVersion, SyncConnect, SyncConnected, SyncIdentities, SyncInspect, SyncInvitation, SyncPerson, SyncPlace, SyncPlaceStatus, SyncPresence, SyncRole, SyncServerInfo, SyncSession, SyncShare, SyncStatus, SyncStorage, SyncTarget } from '../shared/sync'
import { fromBase64, toBase64 } from '../shared/base64'
import { readSharedSpaces, SHARED_SPACES_SETTING, sharedSpaceOf, type SharedSpaceInvite, type SharedSpaceMount, type SharedSpaceSummary } from '../shared/sharedSpaces'
import { readSpaces } from '../shared/spaces'
import { LEGACY_SYNC_TARGET, type Store } from '../main/db'
import { layoutImages, renameLayoutImages } from '../main/deckFile'
import { pluginFiles, type PluginSyncHost } from '../main/pluginSync'
import type { SecretStore } from '../main/secrets'
import type { Service } from '../main/service'
import { changePassword, createVault, EncryptedCodec, fingerprint, fingerprintWords, KeysNotTrusted, openWithVault, readKeyPair, readOwners, readVerified, recoveryKey, sealWithVault, signWithKeyPair, unlockVault, verifiedMessage, verifySignature, writeOwners, writeVerified, type KeyTrust, type KnownKeys, type VerifiedUser } from './crypto'
import { SyncEngine, type KeepDeck, type SyncResult } from './engine'
import type { DataChange } from '../shared/dataChange'
import { ChangeLog } from './changeLog'
import type { LibraryHost } from './library'
import { isWithin } from '../shared/notes'
import { DeviceIdTaken, FileTransport, plainCodec, readFormat, upgradeFormat, writeFormat, type Files } from './files'
import { acceptInvitation, account, blockUser, blockedUsers, changeAccountPassword, declineInvitation, endSession, giveNewestKey, identities, invitations, linkIdentity, lookUp, logoutAll, members, offerOwnership, passwordLink, PresenceLimited, ServerClient, SignedOutError, serverInfo, serverKeys, ServerTransport, serverVault, sessions, share, startSignIn, storage, tooOld, unblockUser, unlinkIdentity, unshare, type Member, type Rekeying, type Tokens } from './server'
import type { SyncTracker } from './progress'
import type { SharedSpaceEngine } from './sharedSpaceEngine'
import { isSharedDoc } from './spaceLinks'
import { contentOf } from './spaceContent'
import { emptySpacesState, isSharedList, SpaceSharing, type LinkAddress, type DeckInSpace, type MemberKeys, type SpaceServer, type SpaceSharingHost, type SpacesState } from './spaceSharing'
import type { ActivityPage, ActivityQuery, ActivityUnseen, WorkingOn } from '../shared/spaceActivity'
import type { ActivitySpace, SpaceActivity } from './spaceActivity'
import type { LiveAnswer, LiveStep } from '../shared/liveNotes'
import type { LiveFile, LiveNotes } from './liveNotes'
import type { OpenItem, SpaceWorkers } from './spaceWorkers'
import type { SyncMedia } from './transport'
import { webdavUrl } from './webdav'

// Sync in the app: keeps the targets and their secrets (in the settings, never sent to the window), builds the
// transports, and runs the engine at start, after changes, when a target changes and every few minutes. What
// differs between the desktop (main/sync.ts) and the mobile app (mobile/src/sync.ts) comes as a `SyncPlatform`.
//
// There are two places to sync with, and each can be set up on its own: cloud storage (a folder, WebDAV or a plug-in's storage) and a
// BrainSpace sync server. With both, both get everything; what one brings is passed on to the other.

/** The setting that holds the sync's configuration; private, like the dialog mode's API key. */
export const SYNC_SETTING = 'sync'
export const SYNC_FILES_SETTING = 'syncFiles'

/** The folder made inside a chosen folder that holds other things. */
const FOLDER_NAME = 'BrainSpace'
const TICK_MS = 5_000
/** How often the target is looked at when nothing changed here: a folder on this computer often, a server less so. */
const FOLDER_INTERVAL_MS = 20_000
const INTERVAL_MS = 5 * 60_000
export const LIVE_INTERVAL_MS = 60 * 60_000
export const WAKE_MS = 50
export const LOCAL_CHECK_MS = 1_000
export const TYPING_GAP_MS = 5_000
const FILES_SETTLE_MS = 200
const RETRY_MS = 15_000
/** The least time between two syncs with a server. */
const SERVER_GAP_MS: Record<SyncTarget['kind'], number> = { folder: 0, webdav: 30_000, plugin: 30_000, server: 2_000 }
const SOON_MS = 200
/** The engine's documents leave the memory after this long without anything to sync. */
const RELEASE_MS = 2 * 60_000
/** How long a sign-in may take before the app stops waiting for it. */
const SIGN_IN_MS = 10 * 60_000

interface OwnerKey {
  publicKey: string | null
  kept: boolean
}

/** One of the two places as it is set up. */
interface StoredPlace {
  target: SyncTarget
  /** The target's vault key (base64) when it is encrypted. */
  vault: string | null
  /** This device's sign-in on a sync server. */
  tokens: Tokens | null
  lastSync: number | null
  /** Whether the target is encrypted, kept also when the vault key is in the keychain. */
  encrypted?: boolean
  /** On a sync server: the public keys of the users this device shared with, by name, to notice when one changes. */
  pins?: Record<string, string>
  /**
   * On a sync server: removals whose rekey is not finished, by document id, naming the removed member. The new key
   * and its wrapped copies, and the snapshot under it, are still to be uploaded; until then the document is not
   * written to, and the rekey is retried on every start and sync.
   */
  rekeyPending?: Record<string, string>
  spaces?: SpacesState
  keys?: Record<string, KnownKeys>
  owners?: Record<string, OwnerKey>
  adopting?: string[]
  links?: Record<string, LinkAddress>
  /** From before `Stored.othersDocs`: taken over from there. */
  othersDocs?: string[]
  /**
   * Without a keychain: the target's keys.json as it was, and on a sync server the sign-in sealed with the vault key,
   * so that the sync password opens them after a start. Nothing in it can be read without it. A WebDAV password is not
   * kept at all then.
   */
  local?: { keys: string; secrets?: string } | null
}

interface Stored {
  /** This installation's id on the targets. */
  device: string
  cloud: StoredPlace | null
  server: StoredPlace | null
  /** The email of the account last signed in at each server address, sent as `login_hint` when signing in there again. */
  hints?: Record<string, string>
  /** Whether the places' secrets are in the system's keychain rather than in the settings. */
  keychain?: boolean
  /**
   * The decks other users shared with this one through a sync server; they are kept out of unencrypted cloud storage,
   * also after the server is disconnected. A deck leaves the list only when the server says this user owns it.
   */
  othersDocs?: string[]
  spaceNames?: Record<string, string>
}

/** What of a place must not be readable from a copy of the database. */
interface PlaceSecrets {
  vault: string | null
  tokens: Tokens | null
  /** The WebDAV password. */
  password: string | null
  links?: Record<string, LinkAddress>
}

const secretsOf = (place: StoredPlace): PlaceSecrets => ({
  vault: place.vault,
  tokens: place.tokens,
  password: place.target.kind === 'webdav' ? place.target.password : null,
  ...(place.links ? { links: place.links } : {})
})

const hasSecrets = (place: StoredPlace): boolean => {
  const { vault, tokens, password } = secretsOf(place)
  return !!vault || !!tokens || !!password
}

const withoutSecrets = (place: StoredPlace): StoredPlace => ({
  ...place,
  vault: null,
  tokens: null,
  links: undefined,
  encrypted: !!place.vault || !!place.encrypted,
  target: place.target.kind === 'webdav' ? { ...place.target, password: '' } : place.target
})

const withSecrets = (place: StoredPlace, secrets: PlaceSecrets): StoredPlace => ({
  ...place,
  vault: secrets.vault,
  tokens: secrets.tokens,
  ...(secrets.links ? { links: secrets.links } : {}),
  target: place.target.kind === 'webdav' ? { ...place.target, password: secrets.password ?? '' } : place.target
})

/** The settings from when there was one target only. */
interface StoredBefore extends Partial<StoredPlace> {
  device?: string
}

const unusable = (problem: string): Files => {
  const fail = (): Promise<never> => Promise.reject(new Error(problem))
  return { list: fail, read: fail, write: fail, remove: fail }
}

const sameTarget = (a: SyncTarget, b: SyncTarget): boolean => JSON.stringify(publicPart(a)) === JSON.stringify(publicPart(b))
const publicPart = (target: SyncTarget): SyncTarget => (target.kind === 'webdav' ? { ...target, password: '' } : target)

/** A target's keys.json kept on this device, to open the vault key without reaching the target. */
const keysOnly = (keys: string): Files => ({
  list: () => Promise.resolve([]),
  read: (path) => Promise.resolve(path === 'keys.json' ? new TextEncoder().encode(keys) : null),
  write: () => Promise.reject(new Error('read only')),
  remove: () => Promise.resolve()
})

function checkNewPassword(password: string): void {
  if (password.length < MIN_SYNC_PASSWORD) throw new Error(`The sync password needs at least ${MIN_SYNC_PASSWORD} characters.`)
}

/** A sign-in page's way back to this device: the server sends the browser to `redirect` with a code. */
export interface SignInListener {
  redirect: string
  /** `accept` gets each answer and tells whether it is the one waited for. */
  onAnswer(accept: (answer: URLSearchParams) => boolean): void
  close(): void
}

export interface SyncLibrary extends LibraryHost {
  watchFolder?(path: string, changed: () => void): () => void
  cloudApp(): string | null
}

/** What the sync needs from the system it runs on. */
export interface SyncPlatform {
  library?: SyncLibrary
  spaceFolders?: SharedSpaceEngine
  keepDeck?: KeepDeck
  /** The files of a folder or WebDAV target. */
  files(target: OwnTarget, measured?: (request: typeof fetch) => typeof fetch): Files
  /** Folder targets: `child` is the path of a folder inside one. */
  folder: {
    exists(path: string): Promise<boolean>
    /** Whether it holds nothing but hidden files. */
    isEmpty(path: string): Promise<boolean>
    child(path: string, name: string): string
    make(path: string): Promise<void>
  }
  media: SyncMedia
  /** The system's keychain for the vault keys, sign-ins and WebDAV passwords; without one they stay in the settings. */
  secrets?: SecretStore | null
  /** The sync targets of plug-ins. */
  pluginTargets?: PluginSyncHost
  /** Keeps a copy of the database before the first sync merges it with the target's (without the sync's state). */
  backUp?(): Promise<void>
  /** Waits for a sync server's sign-in page to send the browser back; without it, this device cannot sign in. */
  listenForSignIn?(): Promise<SignInListener>
}

export interface SyncCoreDeps {
  store: Store
  service: Service
  platform: SyncPlatform
  /** Tells the window the status. */
  emit: (status: SyncStatus) => void
  /** Tells the window that data changed. */
  changed: (change?: DataChange) => void
  /** Tells the window that another member of a shared deck sent presence: who edits what right now. */
  onPresence?: (presence: SyncPresence) => void
  onSharedSpaces?: (spaces: SharedSpaceSummary[]) => void
  onSpaceActivity?: (space: string) => void
  onLiveNote?: (session: string) => void
  /**
   * Shows a sync server's sign-in page in a window of the app; `onClosed` is called when the user closes it.
   * Returns how to close it.
   */
  openLogin?: (url: string, onClosed: () => void) => () => void
  /** Opens an address in the system's browser, to sign in there instead. */
  openExternal?: (url: string) => void
  showApp?: () => void
  /** This device's name, sent to a sync server with the sign-in and its renewals, to name it in the account's sign-ins. */
  deviceName?: () => string
  clock?: () => number
  /** For tests. */
  fetch?: typeof fetch
}

type Transport = FileTransport | ServerTransport

/** What is open towards a sync server. */
interface ServerSide {
  client: ServerClient
  codec: EncryptedCodec
  user: string
  /** The short code of the user's own key. */
  fingerprint: string | null
  /** The user's own public key, base64. */
  publicKey: string | null
  /** What the server can do beyond its API version (SyncServerInfo.features). */
  features: string[]
}

/** One of the two places while the app runs. */
interface Live {
  transport: Transport | null
  server: ServerSide | null
  unwatch: (() => void) | null
  syncing: boolean
  error: string | null
  failures: number
  nextAt: number
  lastAttempt: number
  /** The target said it may have something new. */
  poked: boolean
  signedOut: boolean
}

const idle = (): Live => ({ transport: null, server: null, unwatch: null, syncing: false, error: null, failures: 0, nextAt: 0, lastAttempt: 0, poked: false, signedOut: false })

const NO_SERVER = 'Decks are shared through a BrainSpace sync server. Set one up in Settings › Sync.'

type SpaceAction = 'info' | 'share' | 'add' | 'setRole' | 'verify' | 'remove' | 'createLink' | 'revokeLink' | 'join' | 'lost' | 'takeBack' | 'leave' | 'here'

export class SyncCore {
  private readonly changeLog = new ChangeLog()
  private readonly watchedLibrary: LibraryHost | undefined
  private engine: SyncEngine
  private readonly clock: () => number
  private config: Stored
  private readonly live: Record<SyncPlace, Live> = { cloud: idle(), server: idle() }
  private timer: ReturnType<typeof setInterval> | null = null
  private soon: ReturnType<typeof setTimeout> | null = null
  private running: Promise<void> | null = null
  /** The places the running sync covers. */
  private runningPlaces: readonly SyncPlace[] = []
  private lastActive = 0
  /** The sign-in to a server that is under way; a newer one, or cancelling, gives it up. */
  private signInAttempt: { cancel: () => void; cancelled: boolean } | null = null
  /** Who signed in to which server, until `connect` uses it. */
  private signedIn: { url: string; user: string; tokens: Tokens; exists: boolean } | null = null
  /** Whether the secrets are kept in the keychain; false also while that is not known yet. */
  private keychain: boolean
  /** The keychain failed in this session: the secrets stay in the settings. */
  private keychainFailed = false
  /** The secrets read from the keychain at start. */
  private readonly secretsLoaded: Promise<void>
  /** Whether `secretsLoaded` is done: until then nothing is known to be missing. */
  private secretsRead = false
  /** Writes to the keychain, one after the other. */
  private keychainWrites: Promise<void> = Promise.resolve()

  private tracker: SyncTracker | null = null
  private readonly spaces: SpaceSharing

  constructor(private readonly deps: SyncCoreDeps) {
    this.clock = deps.clock ?? Date.now
    this.watchedLibrary = deps.platform.library && this.changeLog.watching(deps.platform.library)
    this.spaces = new SpaceSharing(this.spaceHost())
    const stored = deps.service.settings()[SYNC_SETTING] as (Partial<Stored> & StoredBefore) | undefined
    this.config = { device: stored?.device ?? crypto.randomUUID(), cloud: stored?.cloud ?? null, server: stored?.server ?? null, hints: stored?.hints ?? {}, othersDocs: stored?.othersDocs ?? stored?.server?.othersDocs ?? [] }
    // settings from when there was one target only
    const before = stored?.target
    if (before) {
      // the keys.json kept without a keychain, so the sync password still opens the vault while the target is away
      const local = stored.local?.keys ? { local: { keys: stored.local.keys } } : {}
      this.config[syncPlaceOf(before)] = { target: before, vault: stored.vault ?? null, tokens: stored.tokens ?? null, lastSync: stored.lastSync ?? null, encrypted: stored.encrypted, ...local }
    }
    this.keychain = stored?.keychain === true && !!deps.platform.secrets
    this.secretsRead = !this.keychain
    this.secretsLoaded = this.keychain
      ? this.loadSecrets().finally(() => {
          this.secretsRead = true
          this.tell()
        })
      : Promise.resolve()
    if (before || !this.keychain) this.persist()
    this.engine = this.makeEngine()
    // and what the database knows about that target: it is the place that is set up
    if (this.engine.targets().includes(LEGACY_SYNC_TARGET)) {
      const set = this.connected()
      if (set.length === 1) this.engine.rename(LEGACY_SYNC_TARGET, set[0])
      else this.engine.drop(LEGACY_SYNC_TARGET)
    }
  }

  private makeEngine(): SyncEngine {
    const server = this.config.server?.target.kind === 'server' ? this.config.server.target.user : undefined
    return new SyncEngine({ store: this.deps.store, device: this.config.device, user: server, media: this.deps.platform.media, layoutImages, renameLayoutImages, clock: this.clock, library: this.watchedLibrary, isSharedAlone: (doc) => this.isSharedAlone(doc), keepDeck: this.deps.platform.keepDeck, live: () => this.liveNotes })
  }

  /**
   * Another installation writes to the cloud target under this device's id, e.g. one made from a copy of this
   * database: this one takes a new id and sends everything it has again, into its new folder.
   */
  private newDevice(): void {
    this.engine.release()
    const before = this.config.device
    this.config = { ...this.config, device: crypto.randomUUID() }
    this.persist()
    if (this.keychain) this.queueKeychain(() => Promise.all(SYNC_PLACES.map((place) => this.deps.platform.secrets!.delete(`${before}/${place}`))).then(() => {}))
    this.engine = this.makeEngine()
    this.engine.drop('cloud')
    this.close('cloud')
  }

  private connected(): SyncPlace[] {
    return SYNC_PLACES.filter((place) => this.config[place])
  }

  private save(place: SyncPlace, change: Partial<StoredPlace> | null): void {
    const current = this.config[place]
    this.config = { ...this.config, [place]: change && current ? { ...current, ...change } : (change as StoredPlace | null) }
    if (place === 'server') this.engine.setUser(this.config.server?.target.kind === 'server' ? this.config.server.target.user : null)
    this.persist()
  }

  /** Stores a change that leaves the secrets as they are, without touching the keychain or the target. */
  private remember(place: SyncPlace, change: Pick<Partial<StoredPlace>, 'lastSync'>): void {
    const current = this.config[place]
    if (current) this.config = { ...this.config, [place]: { ...current, ...change } }
    this.writeSettings()
  }

  // --- the secrets ---

  /**
   * Stores the configuration without its secrets, so a copy of the database file opens nothing. They go to the
   * keychain; without one, only what the sync password opens is kept (`local`), and the places are unlocked after a
   * start.
   */
  private persist(): void {
    this.writeSettings()
    if (this.keychain) this.queueKeychain(() => this.writeSecrets())
    else if (!this.connected().some((place) => hasSecrets(this.config[place]!))) return
    else if (this.deps.platform.secrets && !this.keychainFailed) this.queueKeychain(() => this.moveToKeychain())
    else this.queueKeychain(() => this.sealLocally())
  }

  private writeSettings(): void {
    const strip = (place: StoredPlace | null): StoredPlace | null => place && withoutSecrets(place)
    this.deps.service.setSetting(SYNC_SETTING, { device: this.config.device, cloud: strip(this.config.cloud), server: strip(this.config.server), hints: this.config.hints, keychain: this.keychain, othersDocs: this.config.othersDocs })
  }

  /**
   * A seal of the local keys queued behind the ones already running, so a seal that read the keys before another
   * change (e.g. a new sync password) cannot write them back after the newer seal.
   */
  private async sealLocallyQueued(fresh = false): Promise<void> {
    const seal = this.keychainWrites.then(() => this.sealLocally(fresh))
    this.keychainWrites = seal.catch(() => {})
    await seal
  }

  private queueKeychain(write: () => Promise<void>): void {
    this.keychainWrites = this.keychainWrites.then(write).catch(() => {
      // the keychain cannot be used here (e.g. Linux without a Secret Service): the places are unlocked after each start
      this.keychainFailed = true
      this.keychain = false
      this.writeSettings()
      this.tell()
      return this.sealLocally().catch(() => {})
    })
  }

  /**
   * Keeps what the sync password opens after a start: the target's keys.json (read again when `fresh`), and the
   * server's sign-in sealed with the vault key.
   */
  private async sealLocally(fresh = false): Promise<void> {
    for (const place of SYNC_PLACES) {
      const stored = this.config[place]
      if (!stored?.vault) continue
      const { target, tokens } = stored
      const keys = !fresh && stored.local ? stored.local.keys : await this.readKeysFile(target, tokens)
      if (!keys) continue
      const secrets = await sealWithVault(fromBase64(stored.vault), JSON.stringify({ tokens: this.config[place]?.tokens ?? tokens, links: this.config[place]?.links }))
      const now = this.config[place]
      // the place may have been disconnected, or set up with another target, meanwhile: what was read is not its
      if (now && sameTarget(now.target, target) && now.vault === stored.vault) this.config = { ...this.config, [place]: { ...now, local: { keys, secrets } } }
    }
    this.writeSettings()
  }

  private async readKeysFile(target: SyncTarget, tokens: Tokens | null): Promise<string | null> {
    if (target.kind !== 'server') {
      const data = await this.files(target).read('keys.json')
      return data && new TextDecoder().decode(data)
    }
    const data = tokens ? await serverVault(this.client(target.url, tokens)).read() : null
    return data && new TextDecoder().decode(data)
  }

  /** What has to be entered before the place can be used: its secrets were not kept, as there is no keychain. */
  private locked(place: SyncPlace): SyncPlaceStatus['locked'] {
    const stored = this.config[place]
    if (!stored || !this.secretsRead) return null
    const syncPassword = !!stored.encrypted && !stored.vault
    const webdavPassword = stored.target.kind === 'webdav' && !stored.target.password
    return syncPassword || webdavPassword ? { syncPassword, webdavPassword } : null
  }

  private lostSignIn(place: SyncPlace): boolean {
    const stored = this.config[place]
    return stored?.target.kind === 'server' && this.locked(place) !== null && !stored.tokens && !stored.local
  }

  /** Opens a place after a start on a device without a keychain, with the sync password (or recovery key) and the WebDAV password where needed. */
  async unlock(place: SyncPlace, input: { password: string | null; webdavPassword: string | null }): Promise<SyncStatus> {
    await this.secretsLoaded
    const stored = this.config[place]
    if (!stored) throw new Error('This place is not set up.')
    let { target, vault, tokens, links } = stored
    let renewKept = false
    if (target.kind === 'webdav' && input.webdavPassword) target = { ...target, password: input.webdavPassword }
    if (stored.encrypted && !vault) {
      if (!input.password) throw new Error('Enter the sync password or the recovery key.')
      const { key, fromTarget } = await this.openVault(stored, target, input.password)
      vault = toBase64(key)
      // sealed with the vault key, which a new sync password keeps
      const opened = stored.local?.secrets ? await openWithVault(key, stored.local.secrets) : null
      const kept = opened ? (JSON.parse(opened) as { tokens: Tokens | null; links?: Record<string, LinkAddress> }) : null
      tokens ??= kept?.tokens ?? null
      links ??= kept?.links
      renewKept = fromTarget
    }
    if (target.kind === 'webdav' && !target.password) throw new Error('Enter the WebDAV password.')
    this.config = { ...this.config, [place]: { ...stored, target, vault, tokens, ...(links ? { links } : {}) } }
    this.live[place].error = null
    this.persist()
    if (renewKept && !this.keychain) await this.sealLocallyQueued(true)
    return this.now([place])
  }

  private secretName(place: SyncPlace): string {
    return `${this.config.device}/${place}`
  }

  private async writeSecrets(): Promise<void> {
    for (const place of SYNC_PLACES) {
      const stored = this.config[place]
      if (stored) await this.deps.platform.secrets!.set(this.secretName(place), JSON.stringify(secretsOf(stored)))
      else await this.deps.platform.secrets!.delete(this.secretName(place))
    }
  }

  private async moveToKeychain(): Promise<void> {
    if (this.keychain) return
    await this.writeSecrets()
    this.keychain = true
    this.persist()
  }

  private async loadSecrets(): Promise<void> {
    for (const place of SYNC_PLACES) {
      const stored = this.config[place]
      if (!stored) continue
      try {
        const saved = await this.deps.platform.secrets!.get(this.secretName(place))
        if (saved) this.config[place] = withSecrets(stored, JSON.parse(saved) as PlaceSecrets)
      } catch (e) {
        this.live[place].error = `The sync's keys cannot be read from the system's keychain: ${e instanceof Error ? e.message : String(e)}`
      }
    }
  }

  private files(target: Exclude<SyncTarget, { kind: 'server' }>, tracker?: SyncTracker): Files {
    if (target.kind !== 'plugin') return this.deps.platform.files(target, tracker && ((request) => tracker.fetch(request)))
    const problem = this.pluginProblem(target)
    const host = this.deps.platform.pluginTargets
    if (problem || !host) return unusable(problem ?? 'Plug-in sync targets are not available.')
    const described = host.describe(target.pluginId, target.targetId)!
    return pluginFiles({
      name: `“${described.label}” (${described.pluginName})`,
      call: (op, args) => host.call(target.pluginId, target.targetId, op, args)
    })
  }

  /** Why a plug-in's target cannot be used now, or null. The data here stays and syncs once the plug-in is on again. */
  private pluginProblem(target: Extract<SyncTarget, { kind: 'plugin' }>): string | null {
    const described = this.deps.platform.pluginTargets?.describe(target.pluginId, target.targetId)
    if (!described) return `The sync target comes from the plug-in “${target.pluginId}”, which is not installed or no longer offers it. Your data here is kept; install the plug-in again or disconnect.`
    if (!described.live) return `The sync target “${described.label}” comes from the plug-in ${described.pluginName}, which is not running. Turn it on in Settings under Plug-ins; syncing goes on then, and your data here is kept.`
    return null
  }

  private client(url: string, tokens: Tokens, tracker?: SyncTracker): ServerClient {
    // renewed tokens are kept at once: the old refresh token no longer works
    return new ServerClient({ url, tokens, fetch: tracker ? tracker.fetch(this.deps.fetch ?? fetch) : this.deps.fetch, deviceName: this.deps.deviceName?.(), onTokens: (renewed) => this.config.server && this.save('server', { tokens: renewed }) })
  }

  /** The place as the engine's target: a deck shared for reading only is not written to the server. */
  private target(place: SyncPlace): { target: string; canWrite?: (doc: string) => boolean } {
    const { transport } = this.live[place]
    return { target: place, canWrite: transport?.canWrite ? (doc) => transport.canWrite!(doc) : undefined }
  }

  private placeStatus(place: SyncPlace): SyncPlaceStatus {
    const stored = this.config[place]
    const live = this.live[place]
    const target = stored?.target
    return {
      target: !target ? null : this.publicTarget(target),
      encrypted: !!stored?.vault || !!stored?.encrypted,
      state: !target ? 'off' : live.syncing ? 'syncing' : live.error ? 'error' : 'idle',
      progress: live.syncing ? (this.tracker?.progress ?? null) : null,
      lastSync: stored?.lastSync ?? null,
      error: live.error,
      pending: !!target && this.engine.hasWork([this.target(place)]),
      unreadable: live.transport?.problems.length ?? 0,
      fingerprint: live.server?.fingerprint ?? null,
      skipped: this.engine.skipped(),
      locked: this.locked(place),
      asksAfterStart: !!stored && (!!stored.encrypted || stored.target.kind === 'webdav') && !this.keychain && (this.keychainFailed || !this.deps.platform.secrets),
      signedOut: live.signedOut || this.lostSignIn(place)
    }
  }

  status(): SyncStatus {
    const { missing, left, emptied } = this.engine.libraryStatus()
    const { library } = this.deps.platform
    const { cloud } = this.config
    const heldBack = cloud && !cloud.vault && !cloud.encrypted ? this.engine.heldBack() : []
    return {
      cloud: this.placeStatus('cloud'),
      server: this.placeStatus('server'),
      library: { files: library?.withFiles() ?? false, cloudApp: library?.cloudApp() ?? null, folderMissing: missing, left, emptied, ...(heldBack.length ? { heldBack } : {}) }
    }
  }

  async sendHeldBack(): Promise<SyncStatus> {
    await this.running
    this.engine.releaseHeldBack()
    return this.now()
  }

  async setFiles(on: boolean): Promise<SyncStatus> {
    this.deps.service.setSetting(SYNC_FILES_SETTING, on)
    return this.now()
  }

  private publicTarget(target: SyncTarget): NonNullable<SyncPlaceStatus['target']> {
    if (target.kind === 'folder' || target.kind === 'server') return target
    if (target.kind === 'webdav') return { kind: 'webdav', url: target.url, user: target.user }
    const described = this.deps.platform.pluginTargets?.describe(target.pluginId, target.targetId)
    return {
      kind: 'plugin',
      pluginId: target.pluginId,
      targetId: target.targetId,
      label: described?.label ?? target.targetId,
      pluginName: described?.pluginName ?? target.pluginId,
      problem: this.pluginProblem(target)
    }
  }

  /**
   * The vault key from the keys.json kept here, else from the target's: the sync password may have been changed on
   * another device, and then only the target's opens with the new one. A sync server is reached only with the tokens
   * this device has.
   */
  private async openVault(stored: StoredPlace, target: SyncTarget, password: string): Promise<{ key: Uint8Array; fromTarget: boolean }> {
    const onTarget = target.kind === 'server' ? stored.tokens && serverVault(this.client(target.url, stored.tokens)) : this.files(target)
    if (!stored.local) {
      if (!onTarget) throw new SignedOutError()
      return { key: await unlockVault(onTarget, password), fromTarget: true }
    }
    try {
      return { key: await unlockVault(keysOnly(stored.local.keys), password), fromTarget: false }
    } catch (e) {
      if (!onTarget) throw e
      const key = await unlockVault(onTarget, password).catch(() => {
        throw e
      })
      return { key, fromTarget: true }
    }
  }

  private tell(): SyncStatus {
    const status = this.status()
    this.deps.emit(status)
    return status
  }

  /** What is at the place: BrainSpace data, encrypted or not, or nothing yet. */
  async inspect(target: SyncTarget): Promise<SyncInspect> {
    if (target.kind === 'server') throw new Error('Sign in to the sync server first.')
    if (target.kind === 'plugin') {
      const format = await readFormat(this.files(target))
      return { target, exists: !!format, encrypted: format?.encryption === 'aes-256-gcm' }
    }
    if (target.kind === 'webdav') {
      const clean = { ...target, url: webdavUrl(target.url), user: target.user.trim() }
      const format = await readFormat(this.files(clean))
      return { target: clean, exists: !!format, encrypted: format?.encryption === 'aes-256-gcm' }
    }
    const { folder } = this.deps.platform
    if (!(await folder.exists(target.path))) throw new Error('That folder does not exist.')
    // the folder itself when it is a sync folder or empty, else a BrainSpace folder in it
    const inner: SyncTarget = {
      kind: 'folder',
      path: folder.child(target.path, FOLDER_NAME),
      ...(target.label ? { label: `${target.label}/${FOLDER_NAME}` } : {})
    }
    for (const candidate of [target, inner]) {
      const format = await readFormat(this.files(candidate))
      if (format) return { target: candidate, exists: true, encrypted: format.encryption === 'aes-256-gcm' }
    }
    return { target: (await folder.isEmpty(target.path)) ? target : inner, exists: false, encrypted: false }
  }

  // --- signing in to a sync server ---

  /** What the server at the address is and how one signs in there. */
  async serverInfo(address: string): Promise<SyncServerInfo> {
    return serverInfo(address, this.deps.fetch)
  }

  /**
   * Signs in to a sync server: shows its sign-in page (in a window of the app, or in the browser) and waits for
   * the server to send the window back to this computer with a code. Then tells whether the account has synced
   * data already, which `connect` opens with the sync password.
   */
  async signIn(address: string, how: 'window' | 'browser', expected?: string): Promise<SyncInspect> {
    this.signInAttempt?.cancel()
    const attempt = { cancel: () => void (attempt.cancelled = true), cancelled: false }
    this.signInAttempt = attempt
    const given = (): void => {
      if (attempt.cancelled || this.signInAttempt !== attempt) throw new Error('Signing in was cancelled.')
    }
    const { url } = await this.serverInfo(address)
    // the server sends the window back to this listener: only this device can reach its address
    let answered: (code: string) => void = () => {}
    let state = ''
    let close: (() => void) | undefined
    let listener: SignInListener | undefined
    try {
      if (!this.deps.platform.listenForSignIn) throw new Error('Signing in to a sync server is not available on this device yet.')
      listener = await this.deps.platform.listenForSignIn()
      listener.onAnswer((answer) => {
        const code = answer.get('code')
        if (!code || answer.get('state') !== state) return false
        answered(code)
        return true
      })
      const flow = await startSignIn(url, listener.redirect, this.deps.fetch, this.deps.deviceName?.(), this.config.hints?.[url])
      state = flow.state
      given()
      const code = await new Promise<string>((resolve, reject) => {
        answered = resolve
        const timeout = setTimeout(() => reject(new Error('Signing in took too long. Try again.')), SIGN_IN_MS)
        attempt.cancel = () => {
          attempt.cancelled = true
          clearTimeout(timeout)
          reject(new Error('Signing in was cancelled.'))
        }
        if (how === 'window' && this.deps.openLogin) close = this.deps.openLogin(flow.page, () => attempt.cancel())
        else if (this.deps.openExternal) this.deps.openExternal(flow.page)
        else reject(new Error('This device cannot show the sign-in page.'))
      })
      // given up, or replaced by a newer sign-in, while the code is exchanged: its result is not used
      attempt.cancel = () => void (attempt.cancelled = true)
      if (how === 'browser') this.deps.showApp?.()
      const tokens = await flow.finish(code)
      given()
      const client = this.client(url, tokens)
      const me = await account(client)
      if (expected !== undefined && me.name !== expected) {
        await client.signOut()
        throw new Error(`You signed in as ${me.name}, but this device syncs the data of ${expected}. Sign in as ${expected}, or disconnect to use another account.`)
      }
      const exists = (await serverVault(client).read()) !== null
      given()
      // the account's email, to name it when signing in to this server again
      if (me.email) {
        this.config.hints = { ...this.config.hints, [url]: me.email }
        this.writeSettings()
      }
      this.signedIn = { url, user: me.name, tokens, exists }
      return this.signedInTo(url)!
    } finally {
      if (this.signInAttempt === attempt) this.signInAttempt = null
      close?.()
      listener?.close()
    }
  }

  private signedInTo(url: string): SyncInspect | null {
    if (this.signedIn?.url !== url) return null
    const { user, exists } = this.signedIn
    return { target: { kind: 'server', url, user }, exists, encrypted: true }
  }

  async signInAgain(how: 'window' | 'browser'): Promise<SyncStatus> {
    await this.secretsLoaded
    const stored = this.config.server
    if (stored?.target.kind !== 'server') throw new Error(NO_SERVER)
    if (this.locked('server') && !this.lostSignIn('server')) throw new Error('Unlock the sync server in Settings › Sync first.')
    const { url, user } = stored.target
    await this.signIn(url, how, user)
    const { tokens } = this.signedIn!
    this.signedIn = null
    await this.running
    if (!this.config.server) throw new Error('Signing in was cancelled.')
    this.close('server')
    this.live.server = { ...this.live.server, error: null, signedOut: false, failures: 0, nextAt: 0 }
    this.save('server', { tokens })
    return this.now(['server'])
  }

  /** Gives up a sign-in that is under way. */
  stopSignIn(): void {
    this.signInAttempt?.cancel()
  }

  // --- connecting ---

  /**
   * Sets a place up (a new target gets its format, and its keys when a password is given) and syncs with it for the
   * first time. The other place, when it is set up, stays as it is.
   */
  async connect(input: SyncConnect): Promise<SyncConnected> {
    await this.secretsLoaded
    const place = syncPlaceOf(input.target)
    if (this.config[place]) throw new Error(place === 'server' ? 'A sync server is already set up. Disconnect it first.' : 'Sync is already set up. Disconnect first.')
    let vault: Uint8Array | null = null
    let recovery: string | null = null
    let target: SyncTarget
    let tokens: Tokens | null = null
    if (input.target.kind === 'server') {
      const signedIn = this.signedIn
      if (!signedIn || signedIn.url !== input.target.url) throw new Error('Sign in to the sync server first.')
      const old = tooOld((await serverInfo(signedIn.url, this.deps.fetch)).features)
      if (old) throw old
      if (!input.password) throw new Error('Enter the sync password: everything on the server is encrypted with it.')
      const store = serverVault(this.client(signedIn.url, signedIn.tokens))
      const exists = !!(await store.read())
      if (exists) vault = await unlockVault(store, input.password)
      else checkNewPassword(input.password)
      await this.backUpBeforeFirstSync()
      if (!exists) {
        vault = await createVault(store, input.password, undefined, { keyPair: true })
        recovery = recoveryKey(vault)
      }
      target = { kind: 'server', url: signedIn.url, user: signedIn.user }
      tokens = signedIn.tokens
    } else {
      target = input.target.kind === 'folder' ? input.target : (await this.inspect(input.target)).target
      if (target.kind === 'folder') await this.deps.platform.folder.make(target.path)
      const files = this.files(target as Exclude<SyncTarget, { kind: 'server' }>)
      const format = await readFormat(files)
      const unencrypted = format ? format.encryption === 'none' : !input.password
      // format.json is not authenticated: a target that says it is not encrypted is used only when the user agreed
      if (unencrypted && !input.unencrypted) throw new Error('This sync target is not encrypted. Confirm that your data may be synced without encryption.')
      if (format?.encryption === 'aes-256-gcm') {
        if (!input.password) throw new Error('This sync target is encrypted: enter its sync password or recovery key.')
        vault = await unlockVault(files, input.password)
      } else if (!format && input.password) checkNewPassword(input.password)
      await this.backUpBeforeFirstSync()
      if (!format) {
        if (input.password) {
          vault = await this.newVault(files, input.password)
          recovery = recoveryKey(vault)
        }
        await writeFormat(files, vault ? 'aes-256-gcm' : 'none')
      }
    }
    // nothing is known about the target: it is read from the start and gets everything that is here
    this.engine.drop(place)
    this.close(place)
    this.live[place] = idle()
    this.save(place, { target, vault: vault ? toBase64(vault) : null, tokens, lastSync: null, encrypted: !!vault, ...(place === 'server' ? { spaces: emptySpacesState(this.sharedMounts().map((mount) => mount.doc)) } : {}) })
    if (place === 'server') this.signedIn = null
    await this.now([place])
    return { status: this.status(), recoveryKey: recovery }
  }

  /** A copy of the database as it was: the first sync merges it with what the target has. */
  private async backUpBeforeFirstSync(): Promise<void> {
    if (!this.deps.store.connection().prepare(`SELECT 1 FROM cards LIMIT 1`).get()) return
    await this.deps.platform.backUp?.()
  }

  /**
   * The vault key of a target without format.json. Its keys.json may be there already: a setup that stopped before
   * format.json was written, or one whose format.json the cloud client has not brought yet.
   */
  private async newVault(files: Files, password: string): Promise<Uint8Array> {
    if (!(await files.read('keys.json'))) return createVault(files, password)
    try {
      return await unlockVault(files, password)
    } catch {
      throw new Error('This sync target is being set up with another sync password. Enter that one, or empty the folder and start again.')
    }
  }

  /** Builds the transport for the place's target, once, and listens to the target. */
  private async open(place: SyncPlace): Promise<Transport | null> {
    await this.secretsLoaded
    const live = this.live[place]
    if (live.transport) return live.transport
    const stored = this.config[place]
    if (!stored) return null
    const { target, vault, tokens } = stored
    if (this.locked(place)) throw new Error(`Unlock ${place === 'server' ? 'the sync server' : 'the sync'} in Settings › Sync first.`)
    const tracker = await this.tracking()
    if (target.kind === 'server') {
      if (!tokens || !vault) throw new SignedOutError()
      const client = this.client(target.url, tokens, tracker)
      const key = fromBase64(vault)
      const pair = await readKeyPair(serverVault(client), key)
      const codec = new EncryptedCodec(serverKeys(client, target.user, (doc) => !isSharedDoc(doc) || this.spaces.mayCreate(doc)), key, pair, this.keyTrust(client, target.user, key))
      const { features } = await serverInfo(target.url, this.deps.fetch)
      const old = tooOld(features)
      if (old) throw old
      live.server = { client, codec, user: target.user, fingerprint: pair ? await fingerprint(pair.publicKey) : null, publicKey: pair?.publicKey ?? null, features }
      const transport = new ServerTransport(client, codec, { user: target.user, ownerOf: (doc) => this.spaces.ownerOf(doc), mayCreate: (doc) => this.spaces.mayCreate(doc) }, features)
      // a document whose rekey after a removal is not finished is not written to until the rekey is done
      const roles = transport.canWrite.bind(transport)
      transport.canWrite = (doc) => roles(doc) && !this.pendingRekeys()[doc] && !codec.lacksTrustedKey(doc)
      const list = transport.listDocs.bind(transport)
      transport.listDocs = async () => {
        const docs = await list()
        this.startAdopting(transport)
        return docs
      }
      live.transport = transport
      this.followOpenSpaces()
    } else {
      const files = this.files(target, tracker)
      const format = await readFormat(files)
      // a target of an older BrainSpace is raised to this format at once, so a device of that older version refuses
      // it (when it reads format.json) instead of silently skipping the author envelopes this one writes
      if (format) await upgradeFormat(files, format)
      const transport = new FileTransport(files, this.config.device, vault ? new EncryptedCodec(files, fromBase64(vault)) : plainCodec)
      // other people's decks stay off storage that the cloud provider can read
      if (!vault) transport.canWrite = (doc) => !isSharedDoc(doc) && !this.config.othersDocs?.includes(doc) && !this.engine.isHeldBack(doc)
      live.transport = transport
    }
    tracker.attach(live.transport, place)
    live.unwatch = live.transport.watch((kind, data) => {
      // presence says who edits what right now, not that a document changed: it does not start a sync
      if (kind === 'presence') {
        if (data) this.receivedPresence(data)
        return
      }
      live.poked = true
      if (place !== 'server') return this.syncSoon(live)
      if (data && (kind === 'changed' || (kind === 'doc' && !this.isLive()))) this.spaces.documentChanged(data)
      if (this.isLive()) {
        if (kind === 'open' || kind === 'behind') this.spaces.everythingChanged()
        this.wakeSoon()
      } else this.syncSoon(live)
    })
    return live.transport
  }

  private keyTrust(client: ServerClient, user: string, vault: Uint8Array): KeyTrust {
    const transport = (): ServerTransport | null => (this.live.server.transport instanceof ServerTransport ? this.live.server.transport : null)
    const isMine = (doc: string): boolean => (isSharedDoc(doc) ? this.spaces.mayCreate(doc) : (transport()?.role(doc) ?? 'owner') === 'owner')
    let kept: Promise<Record<string, string>> | null = null
    return {
      unproven: (doc) => {
        if (doc.startsWith('s-')) return isMine(doc) ? 'refuse' : 'refuse-and-wait'
        if (!doc.startsWith('d-')) return 'refuse'
        if (this.config.server?.adopting?.includes(doc)) return 'adopt'
        return isMine(doc) ? 'known' : 'read'
      },
      senders: async (doc) => {
        if (isMine(doc)) return []
        const here = this.config.server?.owners?.[doc]?.publicKey
        if (here) return [here]
        if (isSharedDoc(doc)) {
          kept ??= readOwners(serverVault(client), vault)
          const elsewhere = await kept.catch((): Record<string, string> => ({}))
          if (Object.hasOwn(elsewhere, doc)) return [elsewhere[doc]]
          kept = null
        }
        const owner = isSharedDoc(doc) ? this.spaces.ownerOf(doc) : (transport()?.ownerOf(doc) ?? null)
        if (!owner || owner === user) return []
        const pinned = this.config.server?.pins?.[owner]
        if (pinned || isSharedDoc(doc)) return pinned ? [pinned] : []
        const first = await lookUp(client, owner).then((person) => person.publicKey, () => null)
        if (first) this.rememberOwner(doc, first)
        return first ? [first] : []
      },
      known: (doc) => this.config.server?.keys?.[doc] ?? null,
      remember: (doc, keys) => this.changeServer((server) => ({ ...server, keys: { ...server.keys, [doc]: keys }, adopting: server.adopting?.filter((other) => other !== doc) }))
    }
  }

  private changeServer(change: (server: StoredPlace) => StoredPlace): void {
    const { server } = this.config
    if (!server) return
    this.config = { ...this.config, server: change(server) }
    this.writeSettings()
  }

  private rememberOwner(doc: string, publicKey: string | null): void {
    const before = this.config.server?.owners?.[doc]
    if (before ? before.publicKey === publicKey : publicKey === null) return
    this.changeServer((server) => ({ ...server, owners: { ...server.owners, [doc]: { publicKey, kept: false } } }))
  }

  private async keepOwners(): Promise<void> {
    const { server } = this.config
    const waiting = Object.entries(server?.owners ?? {}).filter(([doc, owner]) => isSharedDoc(doc) && !owner.kept)
    if (!server?.vault || !waiting.length) return
    try {
      await writeOwners(serverVault((await this.serverSide()).client), fromBase64(server.vault), (owners) => {
        const next = { ...owners }
        for (const [doc, { publicKey }] of waiting) {
          if (publicKey) next[doc] = publicKey
          else delete next[doc]
        }
        return next
      })
    } catch {
      return
    }
    this.changeServer((now) => {
      const owners = { ...now.owners }
      for (const [doc, { publicKey }] of waiting) {
        if (owners[doc]?.publicKey !== publicKey) continue
        if (publicKey) owners[doc] = { publicKey, kept: true }
        else delete owners[doc]
      }
      return { ...now, owners }
    })
  }

  private startAdopting(transport: ServerTransport): void {
    const { server } = this.config
    if (!server || server.adopting) return
    const adopting = server.lastSync ? transport.ownDocs().filter((doc) => doc.startsWith('d-')) : []
    this.changeServer((now) => ({ ...now, adopting }))
  }

  private async keepOwnCopies(): Promise<void> {
    const { transport, server: side } = this.live.server
    if (!side || !(transport instanceof ServerTransport)) return
    for (const doc of transport.ownDocs()) {
      if (doc.startsWith('d-') && side.codec.lacksOwnCopies(doc)) await side.codec.keepOwnCopies(doc).catch(() => {})
    }
  }

  private syncSoon(live: Live): void {
    if (this.soon || !this.timer) return
    const wait = Math.max(SOON_MS, live.lastAttempt + SERVER_GAP_MS.server - this.clock())
    this.soon = setTimeout(() => {
      this.soon = null
      if (this.running) void this.running.then(() => live.poked && this.syncSoon(live))
      else this.tick()
    }, wait)
  }

  private close(place: SyncPlace): void {
    const live = this.live[place]
    live.unwatch?.()
    live.unwatch = null
    live.transport = null
    live.server = null
  }

  /**
   * Syncs now (with the given places, else with every one set up), or waits for the sync that is running when it
   * covers them; a place it does not cover is synced after it. Errors show in the status.
   */
  now(places: readonly SyncPlace[] = this.connected()): Promise<SyncStatus> {
    if (!this.running) this.readEverything()
    return this.syncChanges(places)
  }

  private syncChanges(wanted: readonly SyncPlace[]): Promise<SyncStatus> {
    if (this.running && !wanted.every((place) => this.runningPlaces.includes(place))) return this.running.then(() => this.now(wanted))
    if (!this.running) {
      this.runningPlaces = wanted
      this.running = this.runMeasured(wanted).finally(() => {
        this.running = null
        this.tell()
        this.followOpenSpaces()
        if (this.live.server.poked && this.isLive()) this.wakeSoon()
      })
    }
    return this.running.then(() => this.status())
  }

  private readEverything(): void {
    const { transport } = this.live.server
    if (transport instanceof ServerTransport) transport.refresh()
  }

  private async tracking(): Promise<SyncTracker> {
    const { SyncTracker } = await import('./progress')
    return (this.tracker ??= new SyncTracker(this.clock, () => {
      if (SYNC_PLACES.some((place) => this.live[place].syncing)) this.tell()
    }))
  }

  private async runMeasured(places: readonly SyncPlace[]): Promise<void> {
    if (!places.some((place) => this.config[place])) return this.run(places)
    await this.secretsLoaded
    const tracker = await this.tracking()
    tracker.begin(places.filter((place) => this.config[place] && !this.locked(place)))
    try {
      await this.run(places)
    } finally {
      tracker.end()
    }
  }

  /** One place after the other: the engine talks to one target at a time. A place that fails does not stop the other. */
  private async run(places: readonly SyncPlace[]): Promise<void> {
    let changed = false
    // a rekey that did not finish is retried before anything is written to the document
    if (places.includes('server')) {
      await this.retryPendingRekeys()
      const before = JSON.stringify(this.sharedMounts())
      await this.spaces.beforeSync()
      if (JSON.stringify(this.sharedMounts()) !== before) this.readEverything()
    }
    for (const place of places) changed = (await this.syncWith(place)) || changed
    if (places.includes('server') && this.config.server) await this.decideDecks()
    // what a later place brought goes to the earlier ones at once
    for (const place of places) {
      if (this.config[place] && !this.live[place].error && this.engine.hasWork([this.target(place)])) changed = (await this.syncWith(place)) || changed
    }
    if (places.includes('server') && this.config.server) {
      await this.keepOwnCopies()
      await this.spaces.afterSync()
      if (!this.live.server.error && this.live.server.server?.codec.withoutTrustedKey().length) this.live.server.error = new KeysNotTrusted().message
    }
    if (changed) this.tellChange()
    this.tellActivity()
  }

  private async decideDecks(): Promise<void> {
    const docs = this.engine.undecidedDecks()
    if (!docs.length || this.live.server.error || this.locked('server')) return
    try {
      await this.spaces.decide(docs)
      this.engine.placeDecidedDecks()
    } catch {
      return
    }
  }

  /** Syncs with one place; whether the database changed. An error shows in the place's status. */
  private async syncWith(place: SyncPlace): Promise<boolean> {
    await this.secretsLoaded
    const stored = this.config[place]
    if (!stored || this.locked(place)) return false
    const live = this.live[place]
    const wasPoked = live.poked
    live.poked = false
    live.lastAttempt = this.clock()
    live.syncing = true
    this.tracker?.enter(place)
    this.tell()
    try {
      if (stored.target.kind === 'plugin') {
        const problem = this.pluginProblem(stored.target)
        if (problem) throw new Error(problem)
      }
      const result = await this.syncOnce(place)
      live.error = null
      live.signedOut = false
      live.failures = 0
      live.nextAt = 0
      this.remember(place, { lastSync: this.clock() })
      if (result.changed || result.pulled || result.pushed) this.lastActive = this.clock()
      return result.changed
    } catch (e) {
      live.error = e instanceof Error ? e.message : String(e)
      live.signedOut = e instanceof SignedOutError
      if (place === 'server' && wasPoked && this.isLive()) live.poked = true
      // wait longer after each failure, e.g. while offline
      live.nextAt = this.clock() + Math.min(INTERVAL_MS, RETRY_MS * 2 ** live.failures++)
      return false
    } finally {
      live.syncing = false
      this.tracker?.leave(place)
      // also when the sync failed after the server listed the documents: shared decks may be in the database already
      if (live.transport instanceof ServerTransport && live.transport.listed) this.rememberShared(live.transport)
    }
  }

  /** Adds the decks shared with this user to the ones kept out of unencrypted cloud storage; drops those the user owns now. */
  private rememberShared(transport: ServerTransport): void {
    const owned = new Set(transport.ownDocs())
    const next = [...new Set([...(this.config.othersDocs ?? []), ...transport.othersDocs()])].filter((doc) => !owned.has(doc)).sort()
    if (JSON.stringify(next) === JSON.stringify(this.config.othersDocs ?? [])) return
    this.config = { ...this.config, othersDocs: next }
    this.writeSettings()
  }

  private async engineSync(transport: Transport, place: SyncPlace): Promise<SyncResult> {
    const result = await this.engine.sync(transport, place)
    if (result.cards) this.changeLog.noteCards()
    return result
  }

  private tellChange(): void {
    const change = this.changeLog.take()
    if (change) this.deps.changed(change)
  }

  private async syncOnce(place: SyncPlace): Promise<SyncResult> {
    try {
      return await this.engineSync((await this.open(place))!, place)
    } catch (e) {
      if (!(e instanceof DeviceIdTaken)) throw e
      this.newDevice()
      this.changeLog.noteCards()
      // the first sync may have written what it pulled into the database before the id was found taken
      return { ...(await this.engineSync((await this.open(place))!, place)), changed: true }
    }
  }

  async changePassword(place: SyncPlace, password: string): Promise<SyncStatus> {
    await this.secretsLoaded
    const stored = this.config[place]
    if (!stored?.vault) throw new Error('This sync target is not encrypted.')
    checkNewPassword(password)
    if (stored.target.kind === 'server') {
      await this.open(place)
      await changePassword(serverVault(this.live[place].server!.client), fromBase64(stored.vault), password)
    } else await changePassword(this.files(stored.target), fromBase64(stored.vault), password)
    if (!this.keychain) await this.sealLocallyQueued(true)
    return this.status()
  }

  /** Ends the sync with a place on this device. The data here and on the target stays, and so does the other place. */
  async disconnect(place: SyncPlace): Promise<SyncStatus> {
    await this.secretsLoaded
    await this.running
    const stored = this.config[place]
    if (stored?.target.kind === 'server' && stored.tokens) await this.client(stored.target.url, stored.tokens).signOut()
    this.close(place)
    this.live[place] = idle()
    this.save(place, null)
    if (this.connected().length) {
      this.engine.drop(place)
      if (place === 'server') await this.spaces.endHere()
    } else this.engine.forget()
    this.spaces.tell()
    return this.tell()
  }

  // --- sharing decks (sync servers only) ---

  private async sharing(deckId: number): Promise<{ side: ServerSide; doc: string } | string> {
    if (!this.config.server) return NO_SERVER
    const doc = this.engine.deckDoc(deckId)
    if (!doc) return 'This deck is inside another deck and is shared only with it. Share that deck instead.'
    await this.open('server')
    const side = this.live.server.server!
    if (!side.features.includes('share')) return 'This sync server cannot share decks yet. Ask whoever runs it to update it.'
    return { side, doc }
  }

  /** Who the deck is shared with, and whether this user can share it. */
  async shareInfo(deckId: number): Promise<SyncShare> {
    const found = await this.sharing(deckId)
    const me = this.config.server?.target.kind === 'server' ? this.config.server.target.user : ''
    if (typeof found === 'string') return { available: false, reason: found, me, role: null, members: [], meFingerprintWords: null, pendingRemovals: [] }
    const pendingRemovals = Object.entries(this.pendingRekeys()).filter(([doc]) => doc === found.doc).map(([, name]) => name)
    let list = await members(found.side.client, found.doc)
    if (!list.length) {
      // a deck the server has not got yet
      await this.now(['server'])
      list = await members(found.side.client, found.doc)
    }
    const role = list.find((m) => m.name === me)?.role ?? null
    if (!role) return { available: false, reason: this.live.server.error ?? 'This deck has not reached the sync server yet.', me, role, members: [], meFingerprintWords: null, pendingRemovals }
    const keys = await this.describeKeys(found.side, list)
    const enriched = list.map((member) => ({ ...member, ...keys[member.name] }))
    return { available: true, reason: null, me, role, members: enriched, meFingerprintWords: found.side.publicKey ? await fingerprintWords(found.side.publicKey) : null, pendingRemovals }
  }

  private async describeKeys(side: ServerSide, list: Member[]): Promise<Record<string, MemberKeys>> {
    const verified = await this.verifiedUsers(side)
    const pins = this.config.server?.pins ?? {}
    const described = await Promise.all(list.map(async (member): Promise<[string, MemberKeys]> => {
      const record = await this.validVerified(side, member.name, verified[member.name])
      const shown = pins[member.name] ?? (member.name === side.user ? null : await this.serverKey(side, member.name))
      return [member.name, {
        fingerprintWords: shown ? await fingerprintWords(shown) : null,
        fingerprint: shown ? await fingerprint(shown) : null,
        verified: !!record,
        // the key shown is the pinned one, or the one the server gives now when there is no pin: either way it must match the verified record
        keyChanged: !!record && !!shown && shown !== record.publicKey
      }]
    }))
    return Object.fromEntries(described)
  }

  /** Looks another user up before sharing with them. */
  async sharePerson(name: string): Promise<SyncPerson> {
    const side = await this.serverSide()
    if (name.trim().toLowerCase() === side.user) throw new Error('That is you.')
    const person = await lookUp(side.client, name)
    const pinned = this.config.server?.pins?.[person.name]
    const record = await this.validVerified(side, person.name, (await this.verifiedUsers(side))[person.name])
    const changed = !!record && (person.publicKey !== record.publicKey || (person.keyVersion ?? 0) !== record.keyVersion)
    return {
      name: person.name,
      fingerprint: person.fingerprint,
      fingerprintWords: await fingerprintWords(person.publicKey),
      previous: pinned && pinned !== person.publicKey ? await fingerprint(pinned) : null,
      previousWords: pinned && pinned !== person.publicKey ? await fingerprintWords(pinned) : null,
      verified: !!record,
      changed
    }
  }

  /** The members this user marked as verified, kept in the vault on the server, encrypted with the vault key. */
  private async verifiedUsers(side: ServerSide): Promise<Record<string, VerifiedUser>> {
    const vault = this.config.server?.vault
    if (!vault) return {}
    try {
      return await readVerified(serverVault(side.client), fromBase64(vault))
    } catch {
      return {}
    }
  }

  /** The record when its signature still matches this user's key, null otherwise. */
  private async validVerified(side: ServerSide, name: string, record: VerifiedUser | undefined): Promise<VerifiedUser | null> {
    if (!record || !side.publicKey) return null
    return (await verifySignature(side.publicKey, verifiedMessage(name, record.publicKey, record.keyVersion), record.signature)) ? record : null
  }

  /** A member's key as the server gives it now, for a member this device has no pin for; null when it gives none. */
  private async serverKey(side: ServerSide, name: string): Promise<string | null> {
    return lookUp(side.client, name).then((user) => user.publicKey, () => null)
  }

  /**
   * Marks a member of the deck as verified (only the owner): their key, signed with the owner's key, in the vault.
   * `shown` is the code of the key the owner compared; a server that gives another key now is refused, and so is a
   * key that differs from the one this device pinned for them.
   */
  async verifyMember(deckId: number, name: string, verified: boolean, shown: string | null): Promise<SyncShare> {
    const found = await this.sharing(deckId)
    if (typeof found === 'string') throw new Error(found)
    const { side } = found
    const list = await members(side.client, found.doc)
    if (list.find((m) => m.name === side.user)?.role !== 'owner') throw new Error('Only the owner of a deck can mark a member as verified.')
    await this.markVerified(side, name, verified, shown)
    return this.shareInfo(deckId)
  }

  private async markVerified(side: ServerSide, name: string, verified: boolean, shown: string | null): Promise<{ name: string; publicKey: string } | null> {
    const vault = this.config.server?.vault
    if (!vault) throw new Error('Unlock the sync server in Settings › Sync first.')
    const where = serverVault(side.client)
    const key = fromBase64(vault)
    if (verified) {
      const person = await lookUp(side.client, name)
      if (!shown || person.fingerprint !== shown) throw new Error(`The sync server now gives another key for ${person.name} than the one shown. Open the dialog again and compare the words with them.`)
      await this.samePin(person.name, person.publicKey)
      const keyVersion = person.keyVersion ?? 0
      const record: VerifiedUser = { publicKey: person.publicKey, keyVersion, signature: await signWithKeyPair(where, key, verifiedMessage(person.name, person.publicKey, keyVersion)) }
      await writeVerified(where, key, (records) => ({ ...records, [person.name]: record }))
      return { name: person.name, publicKey: person.publicKey }
    } else {
      await writeVerified(where, key, (records) => {
        const next = { ...records }
        delete next[name]
        return next
      })
      return null
    }
  }

  /** The open connection to the sync server. */
  private async serverSide(): Promise<ServerSide> {
    if (!this.config.server) throw new Error(NO_SERVER)
    await this.open('server')
    const side = this.live.server.server
    if (!side) throw new Error(this.live.server.error ?? NO_SERVER)
    return side
  }

  /** The account's sign-ins on the sync server, the most recently used first. */
  async serverSessions(): Promise<SyncSession[]> {
    return sessions((await this.serverSide()).client)
  }

  /** Ends one sign-in of the account, e.g. of a lost device; returns the rest. */
  async endServerSession(id: string): Promise<SyncSession[]> {
    const side = await this.serverSide()
    await endSession(side.client, id)
    try {
      return await sessions(side.client)
    } catch (e) {
      if (!this.noteSignedOut(e)) throw e
      return []
    }
  }

  private noteSignedOut(e: unknown): boolean {
    if (!(e instanceof SignedOutError)) return false
    this.live.server = { ...this.live.server, error: e.message, signedOut: true }
    this.tell()
    return true
  }

  /**
   * Signs the account out on the server on every device, this one too, and ends the sync with it here. When the
   * server does not confirm it, this device stays connected and the error says so: the other sign-ins still work.
   */
  async signOutEverywhere(): Promise<SyncStatus> {
    // the keychain read may still be running: until it is done, a sign-in can look absent while it is only sealed
    await this.secretsLoaded
    const stored = this.config.server
    if (stored?.target.kind === 'server') {
      if (!stored.tokens) throw new Error('Unlock the sync server in Settings › Sync first: its sign-in is needed to sign out on every device.')
      try {
        await logoutAll(this.client(stored.target.url, stored.tokens))
      } catch (e) {
        throw new Error(`The sync server did not sign out the other devices, so their sign-ins still work. Try again. (${e instanceof Error ? e.message : String(e)})`, { cause: e })
      }
    }
    return this.disconnect('server')
  }

  // --- the account's ways to sign in on the server ---

  /** How the account signs in: whether it has a password, and the linked provider identities. */
  async serverIdentities(): Promise<SyncIdentities> {
    const { password, identities: linked } = await identities((await this.serverSide()).client)
    return { password, identities: linked.map(({ id, provider, name }) => ({ id, provider, name })) }
  }

  /** Opens the server's link that ties an identity at `provider` to this account, in the browser like the sign-in. */
  async serverLinkIdentity(provider: string): Promise<string> {
    const url = await linkIdentity((await this.serverSide()).client, provider)
    this.openLink(url)
    return url
  }

  /** Opens the server's link that unlinks the identity; its 409 (the last way to sign in) is said. */
  async serverUnlinkIdentity(id: string): Promise<string> {
    const url = await unlinkIdentity((await this.serverSide()).client, id)
    this.openLink(url)
    return url
  }

  /** Changes the account's password on the server; the other sign-ins end. */
  async serverChangePassword(current: string, password: string): Promise<void> {
    checkNewPassword(password)
    await changeAccountPassword((await this.serverSide()).client, current, password)
  }

  /** Opens the server's link that sets a first password for the account. */
  async serverPasswordLink(): Promise<string> {
    const url = await passwordLink((await this.serverSide()).client)
    this.openLink(url)
    return url
  }

  /** What the account's own decks hold on the server, the total and the quota. */
  async serverStorage(): Promise<SyncStorage> {
    return storage((await this.serverSide()).client)
  }

  /** Opens a link of the server's account pages in the system's browser, or in a window of the app. */
  private openLink(url: string): void {
    if (this.deps.openExternal) this.deps.openExternal(url)
    else this.deps.openLogin?.(url, () => {})
  }

  // --- invitations and blocking (feature `collab`) ---

  /** The decks offered to this account, oldest first, with the deck's name opened when the inviting app sent it along. */
  async serverInvitations(): Promise<SyncInvitation[]> {
    return this.openInvitations(await this.serverSide())
  }

  private async openInvitations(side: ServerSide): Promise<SyncInvitation[]> {
    return Promise.all(
      (await invitations(side.client)).map(async ({ doc, deckName, ...rest }) => ({
        ...rest,
        doc,
        deckName: deckName ? await side.codec.openName(doc, fromBase64(deckName)) : null
      }))
    )
  }

  /** Accepts an invitation; the deck comes with the next sync. */
  async acceptServerInvitation(owner: string, doc: string): Promise<SyncInvitation[]> {
    const side = await this.serverSide()
    if (isSharedDoc(doc) && !this.sharedMounts().some((mount) => mount.doc === doc)) {
      const invitation = (await this.openInvitations(side)).find((one) => one.doc === doc && one.owner === owner)
      if (invitation) await this.spaces.accepting(doc, invitation, invitation.deckName, () => acceptInvitation(side.client, owner, doc))
      return this.openInvitations(side)
    }
    const offered = (await invitations(side.client)).find((one) => one.doc === doc && one.owner === owner)
    await acceptInvitation(side.client, owner, doc)
    if (offered?.role === 'owner' && !this.config.server?.keys?.[doc]) this.changeServer((server) => ({ ...server, adopting: server.adopting && [...server.adopting, doc] }))
    await this.now(['server'])
    return this.openInvitations(side)
  }

  /** Declines an invitation. */
  async declineServerInvitation(owner: string, doc: string): Promise<SyncInvitation[]> {
    const side = await this.serverSide()
    await declineInvitation(side.client, owner, doc)
    return this.openInvitations(side)
  }

  /** Blocks a user on the server: to them, this account then answers like a name without one. */
  async blockServerUser(name: string): Promise<string[]> {
    const side = await this.serverSide()
    await blockUser(side.client, name)
    return blockedUsers(side.client)
  }

  /** Lifts a block. */
  async unblockServerUser(name: string): Promise<string[]> {
    const side = await this.serverSide()
    await unblockUser(side.client, name)
    return blockedUsers(side.client)
  }

  /** The names this account blocked on the server. */
  async serverBlocked(): Promise<string[]> {
    return blockedUsers((await this.serverSide()).client)
  }

  private pin(name: string, publicKey: string): void {
    const pins = this.config.server?.pins ?? {}
    if (pins[name] !== publicKey) this.save('server', { pins: { ...pins, [name]: publicKey } })
  }

  /** A key that differs from the one this device knew is refused: the server may have swapped it. */
  private readonly samePin = (name: string, publicKey: string): Promise<void> => {
    const pinned = this.config.server?.pins?.[name]
    if (pinned && pinned !== publicKey) {
      return Promise.reject(new Error(`The sync server now gives another key for ${name} than when you shared with them. Share with them again after comparing the code with them.`))
    }
    if (!pinned) this.pin(name, publicKey)
    return Promise.resolve()
  }

  private readonly deckRekeying: Rekeying = {
    mayHave: async (member, publicKey) => {
      await this.samePin(member.name, publicKey)
      return true
    },
    storing: () => {}
  }

  /** Shares a deck with the user whose key has the code `confirmed`, the one the user was shown and compared. With `invite`, they are invited first and get nothing until they accept. */
  async share(deckId: number, name: string, role: Exclude<SyncRole, 'owner'>, confirmed: string, invite = false): Promise<SyncShare> {
    const found = await this.sharing(deckId)
    if (typeof found === 'string') throw new Error(found)
    // what is here goes to the server first, so the other user gets all of it
    await this.now(['server'])
    // the deck's name goes with the invitation, wrapped for the one invited
    const deckName = this.deps.store.listDecks().find((d) => d.id === deckId)?.name
    await share(found.side.client, found.side.codec, found.doc, name, role, this.confirmedKey(confirmed), invite, deckName)
    this.sharedAlone.set(found.doc, true)
    return this.shareInfo(deckId)
  }

  private confirmedKey(confirmed: string) {
    return async (user: string, publicKey: string): Promise<void> => {
      if ((await fingerprint(publicKey)) !== confirmed) throw new Error(`The sync server gave another key for ${user} than the one shown. Look them up again.`)
      this.pin(user, publicKey)
    }
  }

  /** Removals whose rekey is not finished, by document id, naming the removed member. */
  private pendingRekeys(): Record<string, string> {
    return this.config.server?.rekeyPending ?? {}
  }

  /** The documents whose rekey is running now, so a sync it starts does not retry it again. */
  private readonly rekeying = new Set<string>()

  /** Remembers a rekey as pending, or clears it when it is done; kept in the settings, so it survives a crash. */
  private setRekeyPending(doc: string, name: string | null): void {
    const server = this.config.server
    if (!server) return
    const rekeyPending = { ...server.rekeyPending }
    if (name) rekeyPending[doc] = name
    else delete rekeyPending[doc]
    this.config = { ...this.config, server: { ...server, rekeyPending } }
    this.writeSettings()
  }

  /**
   * Removes a member for good: the document gets a new key, every remaining member gets a wrapped copy of it, and the
   * document's updates are replaced by a snapshot under the new key. With `pushFirst`, what changed here is synced
   * first (not from inside a sync that is already running, which would wait for itself).
   */
  private async rekeyDoc(doc: string, name: string, pushFirst: boolean): Promise<void> {
    this.rekeying.add(doc)
    try {
      const side = await this.serverSide()
      await unshare(side.client, side.codec, side.user, doc, name, isSharedDoc(doc) ? await this.spaces.rekeying(side.codec, doc) : this.deckRekeying)
      this.sharedAlone.delete(doc)
      // everything again under the new key, in place of what the removed user could read
      if (pushFirst) await this.now(['server'])
      else {
        // the retry may run before the first pull: read what the server holds, so the snapshot replaces all of it
        this.note()
        const transport = await this.open('server')
        if (transport) {
          const result = await this.engineSync(transport, 'server')
          // as in syncWith: a deck shared with this user may have arrived, and stays out of unencrypted storage
          if (transport instanceof ServerTransport && transport.listed) this.rememberShared(transport)
          // the window is told now, so a change the retry read is not lost when the snapshot below fails
          if (result.changed) this.tellChange()
        }
      }
      const state = this.engine.state(doc)
      const { transport } = this.live.server
      // a snapshot would discard an update this device received but could not apply; the rekey stays pending until it applies
      if (this.engine.hasUnread(doc)) throw new Error('The document has an update that was not applied yet, so its old updates are still there.')
      if (state && transport instanceof ServerTransport && !(await transport.snapshot(doc, state))) {
        throw new Error('The document was not read from the sync server yet, so its old updates are still there.')
      }
      // a server that can delete media (feature `media-delete`) also gets the images uploaded before the removal
      // re-uploaded under the new key, and their blobs under the old key's ids deleted; the rekey stays pending
      // until that is done too
      if (transport instanceof ServerTransport && side.features.includes('media-delete')) {
        for (const hash of await this.engine.rekeyMedia(transport, 'server', doc)) {
          for (const id of await side.codec.oldImageIds(doc, hash)) await transport.deleteMedia(doc, id)
        }
      }
    } finally {
      this.rekeying.delete(doc)
    }
  }

  /** Retries the rekeys that did not finish, before anything is written to those documents. */
  private async retryPendingRekeys(docs?: string[]): Promise<void> {
    const pending = this.pendingRekeys()
    for (const doc of Object.keys(pending)) {
      if ((docs && !docs.includes(doc)) || this.rekeying.has(doc)) continue
      try {
        await this.rekeyDoc(doc, pending[doc], false)
        this.setRekeyPending(doc, null)
      } catch (e) {
        // it stays pending and is retried on the next start and sync
        this.live.server.error = e instanceof Error ? e.message : String(e)
      }
    }
  }

  /** Finishes a removal whose rekey did not complete, e.g. after a crash; the share dialog offers this. */
  async retryRekey(deckId: number): Promise<SyncShare> {
    const found = await this.sharing(deckId)
    if (typeof found === 'string') throw new Error(found)
    await this.retryPendingRekeys([found.doc])
    return this.shareInfo(deckId)
  }

  /** Ends sharing with a user; naming oneself leaves a deck someone else shared. */
  async unshare(deckId: number, name: string): Promise<SyncShare> {
    const found = await this.sharing(deckId)
    if (typeof found === 'string') throw new Error(found)
    const { side, doc } = found
    if (name === side.user) {
      await side.client.json('DELETE', `/docs/${doc}/members/${encodeURIComponent(name)}`, undefined, [404])
      await this.now(['server'])
      return { available: false, reason: 'You left this deck. What you have of it stays on this device as your own copy.', me: side.user, role: null, members: [], meFingerprintWords: null, pendingRemovals: [] }
    }
    await this.removeMember(doc, name)
    return this.shareInfo(deckId)
  }

  private async removeMember(doc: string, name: string): Promise<void> {
    // remembered until the new key, its copies and the snapshot under it are all uploaded: a crash after the member
    // is removed leaves the rekey to be retried on the next start and sync, before the document is written to
    this.setRekeyPending(doc, name)
    await this.rekeyDoc(doc, name, true)
    this.setRekeyPending(doc, null)
  }

  /** Offers the deck to a member with write; they become its owner when they accept, under Settings › Sync server › Invitations. */
  async offerOwnership(deckId: number, name: string): Promise<SyncShare> {
    const found = await this.sharing(deckId)
    if (typeof found === 'string') throw new Error(found)
    const list = await members(found.side.client, found.doc)
    if (list.find((m) => m.name === found.side.user)?.role !== 'owner') throw new Error('Only the owner of a deck can give it away.')
    const deckName = this.deps.store.listDecks().find((d) => d.id === deckId)?.name
    await offerOwnership(found.side.client, found.doc, name, deckName, this.samePin)
    return this.shareInfo(deckId)
  }

  /** Deletes one update of the deck on the server (the owner only), e.g. one that does not apply for a member. */
  async deleteUpdate(deckId: number, seq: number): Promise<void> {
    const found = await this.sharing(deckId)
    if (typeof found === 'string') throw new Error(found)
    const { transport } = this.live.server
    if (!(transport instanceof ServerTransport) || !transport.deleteUpdate) throw new Error('Only a sync server deletes single updates.')
    await transport.deleteUpdate(found.doc, seq)
    await this.now(['server'])
  }

  // --- presence: who edits what right now (feature `presence`) ---

  /** How often presence is sent per document; the server allows 120 a minute per document. */
  private static readonly PRESENCE_EVERY_MS = 10_000
  /** When presence was last sent, and until when the server refused it (429), by document. */
  private readonly presenceSent = new Map<string, number>()
  private readonly presenceRefused = new Map<string, number>()

  /**
   * Tells the deck's other members that this user is editing the card now. Only ever called from the editor, never
   * while studying: learning stays private. Throttled, and a refusal (429) is waited out.
   */
  async sendPresence(cardId: number): Promise<void> {
    const uid = this.deps.store.cardUid(cardId)
    if (!uid) return
    const doc = this.engine.docOfCard(uid)
    const live = this.live.server
    if (!doc || !live.server || !live.server.features.includes('presence') || !(live.transport instanceof ServerTransport)) return
    const now = Date.now()
    if (now < (this.presenceRefused.get(doc) ?? 0) || now - (this.presenceSent.get(doc) ?? 0) < SyncCore.PRESENCE_EVERY_MS) return
    try {
      await live.transport.sendPresence(doc, new TextEncoder().encode(JSON.stringify({ card: uid })))
      this.presenceSent.set(doc, now)
    } catch (e) {
      if (e instanceof PresenceLimited) this.presenceRefused.set(doc, now + e.retryAfter * 1000)
    }
  }

  /** A presence event from the server, opened by the transport: told to the window as card and deck ids. */
  private receivedPresence(data: string): void {
    try {
      const parsed = JSON.parse(data) as { doc: string; from: string; card?: string | null; here?: boolean; on?: unknown; live?: unknown }
      if (parsed.here && isSharedDoc(parsed.doc)) {
        this.spaces.sawMember(parsed.doc, parsed.from)
        if (parsed.on !== undefined || this.workers) void this.sawWorker(parsed.doc, parsed.from, parsed.on)
        if (parsed.live && typeof parsed.on === 'string') this.liveNotes?.receive(parsed.doc, parsed.from, parsed.on, parsed.live)
        return
      }
      const deckUid = parsed.doc.startsWith('d-') ? parsed.doc.slice(2) : null
      const cardId = parsed.card ? this.deps.store.cardIdByUid(parsed.card) : null
      this.deps.onPresence?.({
        cardId,
        deckId: deckUid ? this.deps.store.deckIdByUid(deckUid) : cardId === null ? null : (this.deps.store.getCard(cardId)?.deckId ?? null),
        from: parsed.from
      })
    } catch {
      // not a presence event this device can use
    }
  }

  private sharedMounts(): SharedSpaceMount[] {
    return readSharedSpaces(this.deps.service.setting(SHARED_SPACES_SETTING))
  }

  private readonly sharedAlone = new Map<string, boolean>()

  private isSharedAlone(doc: string): boolean | null {
    if (!this.config.server) return false
    return this.config.othersDocs?.includes(doc) || (this.sharedAlone.get(doc) ?? null)
  }

  async deckSharedAlone(deckId: number): Promise<boolean> {
    const doc = this.engine.deckDoc(deckId)
    if (!doc || !this.config.server) return false
    const known = this.isSharedAlone(doc)
    if (known) return true
    try {
      const list = await members((await this.serverSide()).client, doc)
      const isShared = isSharedList(list)
      this.sharedAlone.set(doc, isShared)
      return isShared
    } catch {
      return false
    }
  }

  private decksIn(folder: string): DeckInSpace[] {
    const places = (this.deps.service.settings().deckFolders ?? {}) as Record<string, string>
    return this.deps.store.listDecks().flatMap((deck) => {
      const path = places[String(deck.id)] ?? ''
      const doc = isWithin(path, folder) ? this.engine.deckDoc(deck.id) : null
      return doc ? [{ doc, name: deck.name, path }] : []
    })
  }

  private async spaceServer(): Promise<SpaceServer> {
    const side = await this.serverSide()
    const { transport } = this.live.server
    if (!(transport instanceof ServerTransport)) throw new Error(NO_SERVER)
    return { client: side.client, codec: side.codec, user: side.user, features: side.features, transport }
  }

  private async betweenSyncs<T>(work: () => T | Promise<T>): Promise<T> {
    while (this.running) await this.running
    const result = Promise.resolve().then(work)
    this.runningPlaces = []
    this.running = result.then(() => {}, () => {}).finally(() => {
      this.readEverything()
      this.running = null
    })
    return result
  }

  private keepOutOfOpenStorage(doc: string): void {
    const docs = this.config.othersDocs ?? []
    if (docs.includes(doc)) return
    this.config = { ...this.config, othersDocs: [...docs, doc].sort() }
    this.writeSettings()
  }

  private filesOfWholeSpace(doc: string): string[] | null {
    const { transport } = this.live.server
    const state = this.engine.state(doc)
    if (!state || this.engine.hasUnread(doc) || !(transport instanceof ServerTransport) || transport.problems.some((problem) => problem.startsWith(`${doc} `))) return null
    const { files, images } = contentOf(state)
    const { media } = this.deps.platform
    return images.every((name) => media.has(name)) ? files : null
  }

  private async isKept(server: SpaceServer, files: string[]): Promise<boolean> {
    if (this.live.server.error || this.engine.hasWork([this.target('server')])) return false
    const decks = this.deps.store.listDecks().flatMap((deck) => this.engine.deckDoc(deck.id) ?? [])
    if (!['user', ...decks].every((doc) => this.engine.sharedSpaces.isSent(doc, 'server'))) return false
    const user = this.engine.state('user')
    if (!user) return false
    const mine = new Set(contentOf(user).files)
    const wanted = files.filter((hash) => mine.has(hash))
    return !wanted.length || (await server.transport.hasMedia('user', wanted)).every(Boolean)
  }

  private spaceHost(): SpaceSharingHost {
    return {
      mounts: () => this.deps.platform.spaceFolders ?? (this.deps.platform.library ? this.engine.sharedSpaces : null),
      isSpace: (path) => Object.hasOwn(readSpaces(this.deps.service.settings().spaces), path),
      decksIn: (path) => this.decksIn(path),
      noteSharedAlone: (doc, shared) => void this.sharedAlone.set(doc, shared),
      clock: () => this.clock(),
      account: () => (this.config.server?.target.kind === 'server' ? { url: this.config.server.target.url, user: this.config.server.target.user } : null),
      signedInTo: (url) => this.signedInTo(url),
      signedOut: () => this.live.server.signedOut,
      locked: () => this.locked('server') !== null,
      filesOn: () => this.deps.platform.library?.withFiles() ?? false,
      open: () => this.spaceServer(),
      syncServer: async () => {
        await this.now(['server'])
        return this.live.server.error
      },
      serverProblem: () => this.live.server.error,
      betweenSyncs: (work) => this.betweenSyncs(work),
      state: () => this.config.server?.spaces ?? emptySpacesState(),
      saveState: (spaces) => {
        const server = this.config.server
        if (!server) return
        this.config = { ...this.config, server: { ...server, spaces } }
        this.writeSettings()
      },
      addresses: () => this.config.server?.links ?? {},
      saveAddresses: (links) => {
        if (this.config.server) this.save('server', { links })
      },
      names: () => this.config.spaceNames ?? {},
      saveNames: (spaceNames) => {
        this.config = { ...this.config, spaceNames }
        this.writeSettings()
      },
      keepOutOfOpenStorage: (doc) => this.keepOutOfOpenStorage(doc),
      describeKeys: async (_server, list) => this.describeKeys(await this.serverSide(), list),
      invite: (server, doc, name, role, confirmed, title) => share(server.client, server.codec, doc, name, role, this.confirmedKey(confirmed), true, title),
      verify: async (_server, name, verified, shown) => this.markVerified(await this.serverSide(), name, verified, shown),
      removeMember: (doc, name) => this.removeMember(doc, name),
      giveNewestKey: (server, doc, member) => giveNewestKey(server.client, server.codec, doc, member),
      rememberOwner: (doc, publicKey) => this.rememberOwner(doc, publicKey),
      keepOwners: () => this.keepOwners(),
      ownerKey: async (owner) => {
        const { name, publicKey } = await lookUp((await this.serverSide()).client, owner)
        const pinned = this.config.server?.pins?.[name]
        if (pinned && pinned !== publicKey) throw new Error(`The sync server now gives another key for ${name} than the one you know. Ask them for a link to the space instead.`)
        this.pin(name, publicKey)
        return publicKey
      },
      pinIfNew: (name, publicKey) => {
        if (!this.config.server?.pins?.[name]) this.pin(name, publicKey)
      },
      pendingRemovals: (doc) => Object.entries(this.pendingRekeys()).filter(([pending]) => pending === doc).map(([, name]) => name),
      forgetRemoval: (doc) => this.setRekeyPending(doc, null),
      filesOfWholeSpace: (doc) => this.filesOfWholeSpace(doc),
      isKept: (server, files) => this.isKept(server, files),
      workingOn: (doc) => this.workingOn(doc),
      membersChanged: (doc) => void this.membersChanged.add(doc),
      hearsOfMembers: () => this.isLive(),
      emit: (spaces) => this.deps.onSharedSpaces?.(spaces)
    }
  }

  private withSecrets<K extends SpaceAction>(action: K): SpaceSharing[K] {
    const run = async (...args: unknown[]): Promise<unknown> => {
      await this.secretsLoaded
      return (this.spaces[action] as (...given: unknown[]) => Promise<unknown>).apply(this.spaces, args)
    }
    return run as SpaceSharing[K]
  }

  sharedSpaces(): SharedSpaceSummary[] {
    return this.spaces.summaries()
  }

  readonly sharedSpaceInfo = this.withSecrets('info')
  readonly shareSpace = this.withSecrets('share')
  readonly sharedSpaceAdd = this.withSecrets('add')
  readonly sharedSpaceSetRole = this.withSecrets('setRole')
  readonly sharedSpaceVerify = this.withSecrets('verify')
  readonly sharedSpaceRemove = this.withSecrets('remove')
  readonly sharedSpaceCreateLink = this.withSecrets('createLink')
  readonly sharedSpaceRevokeLink = this.withSecrets('revokeLink')
  async sharedSpaceOpenLink(url: string): Promise<SharedSpaceInvite> {
    await this.secretsLoaded
    try {
      return await this.spaces.openLink(url)
    } catch (e) {
      this.noteSignedOut(e)
      throw e
    }
  }

  readonly sharedSpaceJoin = this.withSecrets('join')
  readonly sharedSpacesLost = this.withSecrets('lost')
  readonly sharedSpaceTakeBack = this.withSecrets('takeBack')
  readonly sharedSpaceLeave = this.withSecrets('leave')
  readonly sharedSpaceHere = this.withSecrets('here')

  async sharedSpaceOpen(path: string | null, beside: string | null = null): Promise<void> {
    await this.secretsLoaded
    this.openPaths = [path, beside].filter((one) => one !== null)
    this.followOpenSpaces()
  }

  private isStopped = false
  private openPaths: string[] | null = null
  private followed: { transport: ServerTransport | null; docs: string[] } = { transport: null, docs: [] }
  private readonly watchedFolders = new Map<string, () => void>()
  private localCheck: ReturnType<typeof setInterval> | null = null
  private waking: { timer: ReturnType<typeof setTimeout>; at: number } | null = null
  private filesTouched = false

  private isLive(): boolean {
    const { transport } = this.live.server
    return transport instanceof ServerTransport && transport.isLive
  }

  private followOpenSpaces(): void {
    if (!this.openPaths || this.isStopped) return
    const mounts = this.sharedMounts()
    const open = [...new Set(this.openPaths.flatMap((path) => sharedSpaceOf(mounts, path) ?? []))]
    const docs = open.map((mount) => mount.doc).sort()
    this.watchFolders(open.map((mount) => mount.path))
    const transport = this.live.server.transport instanceof ServerTransport ? this.live.server.transport : null
    const isSame = transport === this.followed.transport && docs.join() === this.followed.docs.join()
    if (isSame) return
    const hasOpened = docs.some((doc) => !this.followed.docs.includes(doc))
    this.followed = { transport, docs }
    transport?.follow(docs)
    if (!transport || !hasOpened) return
    this.live.server.poked = true
    this.wakeSoon(0)
  }

  private watchFolders(paths: readonly string[]): void {
    for (const [path, stop] of this.watchedFolders) {
      if (paths.includes(path)) continue
      stop()
      this.watchedFolders.delete(path)
    }
    for (const path of paths) {
      if (this.watchedFolders.has(path)) continue
      const stop = this.deps.platform.library?.watchFolder?.(path, () => this.libraryTouched())
      if (stop) this.watchedFolders.set(path, stop)
    }
    if (paths.length) this.localCheck ??= setInterval(() => this.checkLocal(), LOCAL_CHECK_MS)
    else if (this.localCheck) {
      clearInterval(this.localCheck)
      this.localCheck = null
    }
  }

  private checkLocal(): void {
    if (!this.isLive() || this.running || this.waking || this.clock() < this.live.server.nextAt) return
    this.note()
    if (this.engine.hasWork([this.target('server')])) this.wakeSoon(Math.max(0, this.typingWait()))
  }

  private wakeSoon(after = WAKE_MS): void {
    const at = performance.now() + after
    if (!this.timer || (this.waking && this.waking.at <= at)) return
    if (this.waking) clearTimeout(this.waking.timer)
    this.waking = { timer: setTimeout(() => void this.wake(), after), at }
  }

  libraryTouched(): void {
    this.filesTouched = true
    if (this.isLive()) this.wakeForFiles()
  }

  private wakeForFiles(): void {
    this.wakeSoon(Math.max(FILES_SETTLE_MS, this.typingWait()))
  }

  private typingWait(): number {
    return this.isLive() && this.liveNotes?.isWatched ? this.live.server.lastAttempt + TYPING_GAP_MS - this.clock() : 0
  }

  private async wake(): Promise<void> {
    await this.running?.catch(() => {})
    this.waking = null
    const { server } = this.live
    if (!this.timer || !this.connected().includes('server') || this.locked('server') || this.clock() < server.nextAt) return
    const hasWork = server.poked || this.engine.hasWork([this.target('server')])
    if (!server.poked && (hasWork || this.filesTouched) && this.typingWait() > 0) return this.wakeForFiles()
    const wasTouched = this.filesTouched
    this.filesTouched = false
    if (hasWork || (wasTouched && this.engine.libraryChanged())) await this.syncChanges(['server'])
  }

  private workers: SpaceWorkers | null = null
  private readonly membersChanged = new Set<string>()
  private activity: SpaceActivity | null = null

  private async loadWorkers(): Promise<SpaceWorkers> {
    const { SpaceWorkers: Workers } = await import('./spaceWorkers')
    return (this.workers ??= new Workers(this.clock))
  }

  private async activityIn(space: string): Promise<{ activity: SpaceActivity; at: ActivitySpace } | null> {
    const mount = this.engine.sharedSpaces.mounts().find((one) => one.path === space)
    const activity = mount ? await this.loadActivity() : null
    if (!mount || !activity) return null
    this.lastActive = this.clock()
    return { activity, at: this.activitySpace(mount) }
  }

  private async loadActivity(): Promise<SpaceActivity | null> {
    this.activity = await this.engine.spaceActivity()
    return this.activity
  }

  private activitySpace(mount: SharedSpaceMount): ActivitySpace {
    return { ...mount, events: this.spaces.memberEvents(mount.doc), members: this.spaces.memberNames(mount.doc) }
  }

  async spaceActivity(space: string, query: ActivityQuery): Promise<ActivityPage> {
    const found = await this.activityIn(space)
    return found ? found.activity.list(found.at, query ?? {}) : { entries: [], hasMore: false }
  }

  async spaceActivitySeen(space: string): Promise<void> {
    const found = await this.activityIn(space)
    if (found?.activity.markSeen(found.at)) this.tellActivity()
  }

  async spaceActivityUnseen(): Promise<ActivityUnseen[]> {
    const mounts = this.sharedMounts().length ? this.engine.sharedSpaces.mounts() : []
    const activity = mounts.length ? await this.loadActivity() : null
    return activity ? mounts.map((mount) => ({ path: mount.path, count: activity.unseen(this.activitySpace(mount)) })) : []
  }

  async spaceWorkingOn(space: string, item: OpenItem | null): Promise<void> {
    const found = await this.activityIn(space)
    if (!found) return
    const workers = await this.loadWorkers()
    workers.open(found.at.doc, item)
    if (item) await this.spaces.here(space)
  }

  async spaceWorkers(space: string): Promise<WorkingOn[]> {
    const found = this.workers ? await this.activityIn(space) : null
    if (!found) return []
    return this.workers!.in(found.at.doc, (name) => this.spaces.isMember(found.at.doc, name), (uid) => found.activity.itemAt(found.at, uid))
  }

  private workingOn(doc: string): { item: string | null; tried: () => void } {
    const mount = this.sharedMounts().find((one) => one.doc === doc)
    const open = this.workers?.openIn(doc) ?? null
    const uid = open && mount ? (this.activity?.uidAt(mount, open, (deck) => this.folderOfDeck(deck)) ?? null) : null
    return { item: uid, tried: () => this.workers?.tell(doc, open) }
  }

  private liveNotes: LiveNotes | null = null

  private async loadLiveNotes(): Promise<LiveNotes> {
    const { LiveNotes: Live } = await import('./liveNotes')
    return (this.liveNotes ??= new Live({
      clock: this.clock,
      find: (path) => this.sharedNoteAt(path),
      source: (doc, uid) => {
        const state = this.engine.state(doc)
        return state && { state, synced: this.engine.syncedNote(doc, uid) }
      },
      file: (path) => this.noteFile(path),
      isOpen: (doc) => this.presenceOf(doc) !== null,
      isLive: () => this.isLive(),
      canWrite: (doc) => this.presenceOf(doc)?.canWrite(doc) ?? false,
      mayWrite: (doc, name) => this.spaces.mayWrite(doc, name),
      send: async (doc, uid, live) => {
        await this.presenceOf(doc)?.sendPresence(doc, new TextEncoder().encode(JSON.stringify({ here: true, on: uid, live })))
      },
      changed: (session) => this.deps.onLiveNote?.(session),
      keep: (doc, ending) => this.engine.keepLive(doc, ending)
    }))
  }

  private presenceOf(doc: string): ServerTransport | null {
    const { server, transport } = this.live.server
    if (!server?.features.includes('presence') || !(transport instanceof ServerTransport)) return null
    return this.sharedMounts().some((mount) => mount.doc === doc) ? transport : null
  }

  private sharedNoteAt(path: string): { doc: string; uid: string } | null {
    const mount = sharedSpaceOf(this.sharedMounts(), path)
    const uid = mount && this.presenceOf(mount.doc) && this.activity?.uidAt(mount, { path }, () => null)
    return mount && uid ? { doc: mount.doc, uid } : null
  }

  private noteFile(path: string): LiveFile | null {
    const { library } = this.deps.platform
    const item = library?.item(path)
    if (!library || item?.kind !== 'note') return null
    try {
      const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(library.read(path))
      return { text, write: (next) => library.write(path, new TextEncoder().encode(next), item) !== null }
    } catch {
      return null
    }
  }

  async liveNoteJoin(path: string, text: string, base: string): Promise<string | null> {
    if (!this.sharedMounts().length || !this.engine.sharedSpaces.mounts().length) return null
    await this.loadActivity()
    return this.sharedNoteAt(path) ? (await this.loadLiveNotes()).join(path, text, base) : null
  }

  liveNoteSync(session: string, step: LiveStep): LiveAnswer | null {
    this.lastActive = this.clock()
    return this.liveNotes?.sync(session, step) ?? null
  }

  liveNoteLeave(session: string): void {
    this.liveNotes?.leave(session)
    if (!this.liveNotes?.isWatched && this.isLive()) this.libraryTouched()
  }

  private folderOfDeck(id: number): string | null {
    if (!this.deps.platform.library) return null
    const folders = (this.deps.service.settings().deckFolders ?? {}) as Record<string, string>
    return folders[String(id)] ?? ''
  }

  private async sawWorker(doc: string, name: string, on: unknown): Promise<void> {
    const workers = await this.loadWorkers()
    workers.saw(doc, name, on)
    this.tellActivity()
  }

  private tellActivity(): void {
    const docs = new Set([...this.membersChanged, ...this.engine.takeActivityChanges(), ...(this.workers?.takeChanged() ?? [])])
    if (!docs.size) return
    this.membersChanged.clear()
    for (const { doc, path } of this.sharedMounts()) if (docs.has(doc)) this.deps.onSpaceActivity?.(path)
  }

  private tellOpened(): void {
    const untold = this.workers?.untold() ?? []
    for (const { doc, path } of untold.length ? this.sharedMounts() : []) if (untold.includes(doc)) void this.spaces.here(path)
  }

  // --- the versions of a card in a shared deck ---

  /** The versions of a card that the sync recorded, oldest first; empty when it is in no synced deck. */
  cardVersions(cardId: number): SyncCardVersion[] {
    const uid = this.deps.store.cardUid(cardId)
    if (!uid) throw new Error('There is no such card.')
    return this.engine.versionsOf(uid)
  }

  /** When offline changes of two authors to the card were merged, who they were; null otherwise. */
  cardConflict(cardId: number): string | null {
    const uid = this.deps.store.cardUid(cardId)
    if (!uid) throw new Error('There is no such card.')
    return this.engine.conflictOf(uid)
  }

  /** Restores an old version of a card; the restored content is a new change by this device. */
  restoreCardVersion(cardId: number, wanted: SyncCardVersion): void {
    const uid = this.deps.store.cardUid(cardId)
    const card = this.deps.store.getCard(cardId)
    if (!uid || !card) throw new Error('There is no such card.')
    // the version as the user saw it in the history: its position moves when the history changes, its content does not
    const version = this.engine.versionsOf(uid).find((v) => v.by === wanted.by && v.at === wanted.at && v.front === wanted.front && v.back === wanted.back && v.tags === wanted.tags && v.variants === wanted.variants)
    if (!version) throw new Error('That version is not in the card’s history any more.')
    this.deps.service.updateCard(cardId, { deckId: card.deckId, front: version.front, back: version.back, tags: version.tags, variants: version.variants ? (JSON.parse(version.variants) as never) : [] })
    this.engine.flush()
  }

  // --- in the background ---

  /** Starts syncing in the background when a place is set up. */
  start(): void {
    this.isStopped = false
    this.timer = setInterval(() => this.tick(), TICK_MS)
    if (this.connected().length) void this.retryPendingRekeys().then(() => this.now())
  }

  /**
   * Writes what changed here into the sync's documents now, whether or not a target can be reached: a change
   * counts from when it was made, not from when it is sent.
   */
  note(): void {
    const connected = this.connected()
    if (!connected.length) return
    try {
      if (this.engine.flush()) this.lastActive = this.clock()
    } catch (e) {
      for (const place of connected) this.live[place].error = e instanceof Error ? e.message : String(e)
    }
  }

  private tick(): void {
    this.note()
    this.followOpenSpaces()
    this.spaces.tell()
    this.tellOpened()
    this.tellActivity()
    const connected = this.connected()
    if (!connected.length || this.running) return
    const now = this.clock()
    // while no target can be reached, changes wait: the documents need not stay in memory for that
    const stuck = connected.every((place) => this.live[place].error !== null)
    if (now - this.lastActive > RELEASE_MS && (stuck || !this.engine.hasWork(connected.map((place) => this.target(place))))) this.engine.release()
    let changed: boolean | null = null
    const libraryChanged = (): boolean => (changed ??= this.typingWait() <= 0 && this.engine.libraryChanged())
    const due = connected.filter((place) => {
      const live = this.live[place]
      const { kind } = this.config[place]!.target
      // a server is asked less often than a folder on this computer
      const isLive = place === 'server' && live.error === null && this.isLive()
      if (now < live.nextAt || (!isLive && now - live.lastAttempt < SERVER_GAP_MS[kind])) return false
      const interval = isLive ? LIVE_INTERVAL_MS : kind === 'folder' ? FOLDER_INTERVAL_MS : INTERVAL_MS
      if (this.locked(place)) return false
      if (!live.poked && place === 'server' && this.typingWait() > 0) return false
      return live.poked || now - live.lastAttempt >= interval || libraryChanged() || this.engine.hasWork([this.target(place)])
    })
    if (due.includes('server') && now - this.live.server.lastAttempt >= LIVE_INTERVAL_MS) this.readEverything()
    if (due.length) void this.syncChanges(due)
  }

  /** Stops the background sync; waits for a running one to end. */
  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    if (this.soon) clearTimeout(this.soon)
    this.soon = null
    this.isStopped = true
    if (this.waking) clearTimeout(this.waking.timer)
    this.waking = null
    this.watchFolders([])
    this.signInAttempt?.cancel()
    await this.running
    this.liveNotes?.stop()
    this.note()
    for (const place of SYNC_PLACES) this.close(place)
    await this.keychainWrites
  }
}
