import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { MCP_SETTING } from '../shared/mcpTools'
import { MIN_SYNC_PASSWORD, type SyncConnect, type SyncConnected, type SyncInspect, type SyncStatus, type SyncTarget } from '../shared/sync'
import { changePassword, createVault, EncryptedCodec, recoveryKey, unlockVault } from '../sync/crypto'
import { SyncEngine, type SyncResult } from '../sync/engine'
import { DeviceIdTaken, FileTransport, plainCodec, readFormat, writeFormat, type Files } from '../sync/files'
import { folderFiles } from '../sync/folder'
import type { SyncMedia } from '../sync/transport'
import { webdavFiles, webdavUrl } from '../sync/webdav'
import type { Store } from './db'
import { layoutImages, renameLayoutImages } from './deckFile'
import type { MediaStore } from './media'
import type { Service } from './service'
import type { SecretStore } from './secrets'
import { pluginFiles, type PluginSyncHost } from './pluginSync'
import { openDatabase } from './sqlite'

// Sync in the app: keeps the target and its secrets (in the settings, never sent to the window), builds the
// transport, and runs the engine at start, after changes, when the target changes and every few minutes.

/** The setting that holds the sync's configuration; private, like the dialog mode's API key. */
export const SYNC_SETTING = 'sync'

/** The folder made inside a chosen folder that holds other things. */
const FOLDER_NAME = 'BrainSpace'
const TICK_MS = 5_000
/** How often the target is looked at when nothing changed here: a folder on this computer often, a server less so. */
const FOLDER_INTERVAL_MS = 20_000
const INTERVAL_MS = 5 * 60_000
const RETRY_MS = 15_000
const WEBDAV_GAP_MS = 30_000
/** The engine's documents leave the memory after this long without anything to sync. */
const RELEASE_MS = 2 * 60_000

interface Stored {
  /** This installation's id on the target. */
  device: string
  target: SyncTarget | null
  /** The target's vault key (base64) when it is encrypted. */
  vault: string | null
  lastSync: number | null
  /** Whether the target is encrypted, kept also when the vault key is in the keychain. */
  encrypted?: boolean
  /** Whether the secrets are in the system's keychain. */
  keychain?: boolean
  /**
   * Without a keychain: the target's keys.json as it was, which the sync password opens after a start, also while
   * the target cannot be reached. A WebDAV password is not kept at all then.
   */
  local?: { keys: string } | null
}

/** What must not be readable from a copy of the database; in the keychain as JSON. */
interface Secrets {
  vault: string | null
  /** The WebDAV password. */
  password: string | null
}

const secretsOf = (config: Stored): Secrets => ({ vault: config.vault, password: config.target?.kind === 'webdav' ? config.target.password : null })

const hasSecrets = (config: Stored): boolean => !!config.vault || !!(config.target?.kind === 'webdav' && config.target.password)

const withoutSecrets = (config: Stored): Stored => ({
  ...config,
  vault: null,
  encrypted: !!config.vault || !!config.encrypted,
  target: config.target?.kind === 'webdav' ? { ...config.target, password: '' } : config.target
})

const withSecrets = (config: Stored, secrets: Partial<Secrets>): Stored => ({
  ...config,
  vault: secrets.vault ?? null,
  target: config.target?.kind === 'webdav' ? { ...config.target, password: secrets.password ?? '' } : config.target
})

const unusable = (problem: string): Files => {
  const fail = (): Promise<never> => Promise.reject(new Error(problem))
  return { list: fail, read: fail, write: fail, remove: fail }
}

const base64 = (data: Uint8Array): string => Buffer.from(data).toString('base64')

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

const mediaFiles = (media: MediaStore): SyncMedia => ({
  has: (name) => {
    const path = media.path(name)
    return !!path && existsSync(path)
  },
  read: (name) => {
    const path = media.path(name)
    return path && existsSync(path) ? new Uint8Array(readFileSync(path)) : null
  },
  write: (name, data) => {
    const path = media.path(name)
    if (path) writeFileSync(path, data)
  }
})

/**
 * Takes the sync out of a copy of the database: its secrets, and its state, which belongs to this installation
 * (a copy restored elsewhere must not write to the target as this device). Takes out the MCP server's token too.
 */
export function scrubBackup(file: string): void {
  const db = openDatabase(file, { fileMustExist: true })
  try {
    db.prepare(`DELETE FROM settings WHERE key IN (?, ?)`).run(SYNC_SETTING, MCP_SETTING)
    db.exec(`DELETE FROM sync_log; DELETE FROM sync_docs; DELETE FROM sync_dirty; UPDATE sync_state SET tracking = 0, applying = 0`)
  } finally {
    db.close()
  }
}

export interface SyncDeps {
  store: Store
  service: Service
  media: MediaStore
  /** Where the copy of the database made before the first sync goes. */
  backupDir: string
  /** Tells the window the status. */
  emit: (status: SyncStatus) => void
  /** Tells the window that data changed. */
  changed: () => void
  /** The system's keychain for the vault key and a WebDAV password; without one they stay in the settings. */
  secrets?: SecretStore | null
  clock?: () => number
  /** The sync targets of plug-ins. */
  pluginTargets?: PluginSyncHost
  /** For tests. */
  fetch?: typeof fetch
}

export class SyncController {
  private engine: SyncEngine
  private readonly clock: () => number
  private config: Stored
  private transport: FileTransport | null = null
  private unwatch: (() => void) | null = null
  private timer: ReturnType<typeof setInterval> | null = null
  private running: Promise<void> | null = null
  private syncing = false
  private error: string | null = null
  private failures = 0
  private nextAt = 0
  private lastAttempt = 0
  private lastActive = 0
  /** The target said it may have something new. */
  private poked = false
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

  constructor(private readonly deps: SyncDeps) {
    this.clock = deps.clock ?? Date.now
    const stored = deps.service.settings()[SYNC_SETTING] as Partial<Stored> | undefined
    this.config = {
      device: stored?.device ?? crypto.randomUUID(),
      target: stored?.target ?? null,
      vault: stored?.vault ?? null,
      lastSync: stored?.lastSync ?? null,
      encrypted: stored?.encrypted,
      local: stored?.local ?? null
    }
    this.keychain = stored?.keychain === true && !!deps.secrets
    this.secretsRead = !this.keychain
    this.secretsLoaded = this.keychain
      ? this.loadSecrets().finally(() => {
          this.secretsRead = true
          this.tell()
        })
      : Promise.resolve()
    if (!this.keychain) this.persist()
    this.engine = this.makeEngine()
  }

  private makeEngine(): SyncEngine {
    return new SyncEngine({ store: this.deps.store, device: this.config.device, media: mediaFiles(this.deps.media), layoutImages, renameLayoutImages, clock: this.clock })
  }

  /**
   * Another installation syncs under this device's id, e.g. one made from a copy of this database: this one takes a
   * new id and sends everything it has again, into its new folder.
   */
  private newDevice(): void {
    this.engine.release()
    const before = this.secretName()
    this.save({ device: crypto.randomUUID() })
    if (this.keychain) this.queueKeychain(() => this.deps.secrets!.delete(before))
    this.engine = this.makeEngine()
    this.engine.retarget()
    this.open()
  }

  private save(change: Partial<Stored>): void {
    this.config = { ...this.config, ...change }
    this.persist()
  }

  /** Stores a change that leaves the secrets as they are, without touching the keychain or the target. */
  private remember(change: Pick<Partial<Stored>, 'lastSync'>): void {
    this.config = { ...this.config, ...change }
    this.writeSettings()
  }

  // --- the secrets ---

  /**
   * Stores the configuration without its secrets, so a copy of the database file opens nothing. They go to the
   * keychain; without one, only what the sync password opens is kept (`local`), and the sync is unlocked after a start.
   */
  private persist(): void {
    this.writeSettings()
    if (this.keychain) this.queueKeychain(() => this.writeSecrets())
    else if (!hasSecrets(this.config)) return
    else if (this.deps.secrets && !this.keychainFailed) this.queueKeychain(() => this.moveToKeychain())
    else this.queueKeychain(() => this.sealLocally())
  }

  private writeSettings(): void {
    this.deps.service.setSetting(SYNC_SETTING, { ...withoutSecrets(this.config), keychain: this.keychain })
  }

  private queueKeychain(write: () => Promise<void>): void {
    this.keychainWrites = this.keychainWrites.then(write).catch(() => {
      // the keychain cannot be used here (e.g. Linux without a Secret Service): the sync is unlocked after each start
      this.keychainFailed = true
      this.keychain = false
      this.writeSettings()
      this.tell()
      return this.sealLocally().catch(() => {})
    })
  }

  /** Keeps the target's keys.json, which the sync password opens after a start; read again from the target when `fresh`. */
  private async sealLocally(fresh = false): Promise<void> {
    const { target, vault, local } = this.config
    if (!target || !vault || (local && !fresh)) return
    const keys = await this.files(target).read('keys.json')
    if (!keys) return
    this.config = { ...this.config, local: { keys: new TextDecoder().decode(keys) } }
    this.writeSettings()
  }

  /** The name of the secrets in the keychain; a sync server's are next to it under `<device>/server`. */
  private secretName(): string {
    return `${this.config.device}/cloud`
  }

  private async writeSecrets(): Promise<void> {
    if (this.config.target) await this.deps.secrets!.set(this.secretName(), JSON.stringify({ ...secretsOf(this.config), tokens: null }))
    else await this.deps.secrets!.delete(this.secretName())
  }

  private async moveToKeychain(): Promise<void> {
    if (this.keychain) return
    await this.writeSecrets()
    this.keychain = true
    this.persist()
  }

  private async loadSecrets(): Promise<void> {
    if (!this.config.target) return
    try {
      const saved = await this.deps.secrets!.get(this.secretName())
      if (saved) this.config = withSecrets(this.config, JSON.parse(saved) as Secrets)
    } catch (e) {
      this.error = `The sync's keys cannot be read from the system's keychain: ${e instanceof Error ? e.message : String(e)}`
    }
  }

  private files(target: SyncTarget): Files {
    if (target.kind === 'folder') return folderFiles(target.path)
    if (target.kind === 'webdav') return webdavFiles({ ...target, fetch: this.deps.fetch })
    const problem = this.pluginProblem(target)
    const host = this.deps.pluginTargets
    if (problem || !host) return unusable(problem ?? 'Plug-in sync targets are not available.')
    const described = host.describe(target.pluginId, target.targetId)!
    return pluginFiles({
      name: `“${described.label}” (${described.pluginName})`,
      call: (op, args) => host.call(target.pluginId, target.targetId, op, args)
    })
  }

  /** Why a plug-in's target cannot be used now, or null. The data here stays and syncs once the plug-in is on again. */
  private pluginProblem(target: Extract<SyncTarget, { kind: 'plugin' }>): string | null {
    const described = this.deps.pluginTargets?.describe(target.pluginId, target.targetId)
    if (!described) return `The sync target comes from the plug-in “${target.pluginId}”, which is not installed or no longer offers it. Your data here is kept; install the plug-in again or disconnect.`
    if (!described.live) return `The sync target “${described.label}” comes from the plug-in ${described.pluginName}, which is not running. Turn it on in Settings under Plug-ins; syncing goes on then, and your data here is kept.`
    return null
  }

  status(): SyncStatus {
    const { target } = this.config
    return {
      target: !target ? null : this.publicTarget(target),
      encrypted: !!this.config.vault || !!this.config.encrypted,
      state: !target ? 'off' : this.syncing ? 'syncing' : this.error ? 'error' : 'idle',
      lastSync: this.config.lastSync,
      error: this.error,
      pending: !!target && this.engine.hasWork(),
      unreadable: this.transport?.problems.length ?? 0,
      skipped: this.engine.skipped(),
      locked: this.locked(),
      asksAfterStart: !!target && (this.config.encrypted || target.kind === 'webdav') && !this.keychain && (this.keychainFailed || !this.deps.secrets)
    }
  }

  private publicTarget(target: SyncTarget): NonNullable<SyncStatus['target']> {
    if (target.kind === 'folder') return target
    if (target.kind === 'webdav') return { kind: 'webdav', url: target.url, user: target.user }
    const described = this.deps.pluginTargets?.describe(target.pluginId, target.targetId)
    return {
      kind: 'plugin',
      pluginId: target.pluginId,
      targetId: target.targetId,
      label: described?.label ?? target.targetId,
      pluginName: described?.pluginName ?? target.pluginId,
      problem: this.pluginProblem(target)
    }
  }

  /** What has to be entered before the target can be used: the secrets were not kept, as there is no keychain. */
  private locked(): SyncStatus['locked'] {
    const { target } = this.config
    if (!target || !this.secretsRead) return null
    const syncPassword = !!this.config.encrypted && !this.config.vault
    const webdavPassword = target.kind === 'webdav' && !target.password
    return syncPassword || webdavPassword ? { syncPassword, webdavPassword } : null
  }

  /** Opens the sync after a start on a device without a keychain, with the sync password (or recovery key) and the WebDAV password where needed. */
  async unlock(input: { password: string | null; webdavPassword: string | null }): Promise<SyncStatus> {
    await this.secretsLoaded
    const { local, encrypted } = this.config
    let target = this.config.target
    if (!target) throw new Error('Sync is not set up.')
    if (target.kind === 'webdav' && input.webdavPassword) target = { ...target, password: input.webdavPassword }
    let vault = this.config.vault
    let kept = local
    if (encrypted && !vault) {
      if (!input.password) throw new Error('Enter the sync password or the recovery key.')
      const opened = await this.openVault(target, local, input.password)
      vault = base64(opened.key)
      if (opened.fromTarget) kept = null
    }
    if (target.kind === 'webdav' && !target.password) throw new Error('Enter the WebDAV password.')
    this.config = { ...this.config, target, vault, local: kept }
    this.error = null
    this.persist()
    return this.now()
  }

  /**
   * The vault key from the keys.json kept here, else from the target's: the sync password may have been changed on
   * another device, and then only the target's opens with the new one.
   */
  private async openVault(target: SyncTarget, local: Stored['local'], password: string): Promise<{ key: Uint8Array; fromTarget: boolean }> {
    if (!local) return { key: await unlockVault(this.files(target), password), fromTarget: true }
    try {
      return { key: await unlockVault(keysOnly(local.keys), password), fromTarget: false }
    } catch (e) {
      const key = await unlockVault(this.files(target), password).catch(() => {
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
    if (target.kind === 'plugin') {
      const format = await readFormat(this.files(target))
      return { target, exists: !!format, encrypted: format?.encryption === 'aes-256-gcm' }
    }
    if (target.kind === 'webdav') {
      const clean = { ...target, url: webdavUrl(target.url), user: target.user.trim() }
      const format = await readFormat(this.files(clean))
      return { target: clean, exists: !!format, encrypted: format?.encryption === 'aes-256-gcm' }
    }
    if (!existsSync(target.path)) throw new Error('That folder does not exist.')
    // the folder itself when it is a sync folder or empty, else a BrainSpace folder in it
    const inner = { kind: 'folder' as const, path: join(target.path, FOLDER_NAME) }
    for (const candidate of [target, inner]) {
      const format = await readFormat(this.files(candidate))
      if (format) return { target: candidate, exists: true, encrypted: format.encryption === 'aes-256-gcm' }
    }
    const empty = readdirSync(target.path).filter((name) => !name.startsWith('.')).length === 0
    return { target: empty ? target : inner, exists: false, encrypted: false }
  }

  /** Sets the target up (a new one gets its format, and its keys when a password is given) and syncs for the first time. */
  async connect(input: SyncConnect): Promise<SyncConnected> {
    await this.secretsLoaded
    if (this.config.target) throw new Error('Sync is already set up. Stop syncing first.')
    const { target } = input.target.kind === 'folder' ? { target: input.target } : await this.inspect(input.target)
    if (target.kind === 'folder') mkdirSync(target.path, { recursive: true })
    const files = this.files(target)
    const format = await readFormat(files)
    let vault: Uint8Array | null = null
    let recovery: string | null = null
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
    if (this.engine.started()) this.engine.retarget()
    this.save({ target, vault: vault ? base64(vault) : null, encrypted: !!vault, lastSync: null, local: null })
    this.open()
    await this.now()
    return { status: this.status(), recoveryKey: recovery }
  }

  /** A copy of the database as it was: the first sync merges it with what the target has. */
  private async backUpBeforeFirstSync(): Promise<void> {
    if (!this.deps.store.connection().prepare(`SELECT 1 FROM cards LIMIT 1`).get()) return
    mkdirSync(this.deps.backupDir, { recursive: true })
    const copy = join(this.deps.backupDir, `before-sync-${new Date(this.clock()).toISOString().replace(/[:.]/g, '-')}.db`)
    await this.deps.store.backup(copy)
    scrubBackup(copy)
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

  /** Builds the transport for the configured target and watches the target. */
  private open(): void {
    this.close()
    const { target, vault } = this.config
    if (!target) return
    if (this.locked()) return
    const files = this.files(target)
    this.transport = new FileTransport(files, this.config.device, vault ? new EncryptedCodec(files, new Uint8Array(Buffer.from(vault, 'base64'))) : plainCodec)
    this.unwatch = this.transport.watch(() => {
      this.poked = true
    })
  }

  private close(): void {
    this.unwatch?.()
    this.unwatch = null
    this.transport = null
  }

  /** Syncs now, or waits for the sync that is running; errors show in the status. */
  now(): Promise<SyncStatus> {
    this.running ??= this.run().finally(() => {
      this.running = null
      this.tell()
    })
    return this.running.then(() => this.status())
  }

  private async run(): Promise<void> {
    await this.secretsLoaded
    if (!this.transport) {
      try {
        this.open()
      } catch (e) {
        this.fail(e)
        return
      }
    }
    if (!this.transport) return
    const target = this.config.target
    this.poked = false
    this.lastAttempt = this.clock()
    this.syncing = true
    this.tell()
    try {
      if (target?.kind === 'plugin') {
        const problem = this.pluginProblem(target)
        if (problem) throw new Error(problem)
      }
      const result = await this.syncOnce()
      this.error = null
      this.failures = 0
      this.nextAt = 0
      this.remember({ lastSync: this.clock() })
      if (result.changed || result.pulled || result.pushed) this.lastActive = this.clock()
      if (result.changed) this.deps.changed()
    } catch (e) {
      this.fail(e)
    } finally {
      this.syncing = false
    }
  }

  private fail(e: unknown): void {
    this.error = e instanceof Error ? e.message : String(e)
    // wait longer after each failure, e.g. while offline
    this.nextAt = this.clock() + Math.min(INTERVAL_MS, RETRY_MS * 2 ** this.failures++)
  }

  private async syncOnce(): Promise<SyncResult> {
    try {
      return await this.engine.sync(this.transport!)
    } catch (e) {
      if (!(e instanceof DeviceIdTaken)) throw e
      this.newDevice()
      return this.engine.sync(this.transport!)
    }
  }

  async changePassword(password: string): Promise<SyncStatus> {
    await this.secretsLoaded
    const { target, vault } = this.config
    if (!target || !vault) throw new Error('This sync target is not encrypted.')
    checkNewPassword(password)
    await changePassword(this.files(target), new Uint8Array(Buffer.from(vault, 'base64')), password)
    if (!this.keychain) await this.sealLocally(true)
    return this.status()
  }

  /** Ends the sync on this device. The data here and the target's files stay. */
  async disconnect(): Promise<SyncStatus> {
    await this.secretsLoaded
    await this.running
    this.close()
    this.engine.forget()
    this.error = null
    this.failures = 0
    this.save({ target: null, vault: null, encrypted: false, lastSync: null, local: null })
    return this.tell()
  }

  /** Starts syncing in the background when a target is set up. */
  start(): void {
    this.timer = setInterval(() => this.tick(), TICK_MS)
    if (this.config.target) void this.now()
  }

  /**
   * Writes what changed here into the sync's documents now, whether or not the target can be reached: a change
   * counts from when it was made, not from when it is sent.
   */
  note(): void {
    if (!this.config.target) return
    try {
      if (this.engine.flush()) this.lastActive = this.clock()
    } catch (e) {
      this.error = e instanceof Error ? e.message : String(e)
    }
  }

  private tick(): void {
    this.note()
    if (!this.transport || this.running) return
    const now = this.clock()
    // while the target cannot be reached, changes wait: the documents need not stay in memory for that
    if (now - this.lastActive > RELEASE_MS && (this.error !== null || !this.engine.hasWork())) this.engine.release()
    // a server is asked less often than a folder on this computer
    if (now < this.nextAt || now - this.lastAttempt < (this.config.target?.kind === 'folder' ? 0 : WEBDAV_GAP_MS)) return
    const interval = this.config.target?.kind === 'folder' ? FOLDER_INTERVAL_MS : INTERVAL_MS
    if (this.poked || now - this.lastAttempt >= interval || this.engine.hasWork()) void this.now()
  }

  /** Stops the background sync; waits for a running one to end. */
  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    await this.running
    this.note()
    this.close()
    await this.keychainWrites
  }
}
