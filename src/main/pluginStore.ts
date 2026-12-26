import { chmodSync, closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Permission, PluginCheck } from '../shared/plugins'
import type { SecretStore } from './secrets'

// What the app remembers about plug-ins, apart from their code: the user's switch and the latest check in
// <data dir>/plugins.json, and each plug-in's own settings in <data dir>/plugin-data/<id>/. Updating a plug-in
// replaces its code only; uninstalling can remove its data too. No Electrobun import.

export interface PluginAgreement {
  hash: string
  api: number
  version: string
  permissions: Permission[]
}

export interface StoredPlugin {
  enabled: boolean
  check: PluginCheck | null
  switchedOff?: boolean
  agreed?: PluginAgreement
}

export interface StoredPluginState {
  plugins: Record<string, StoredPlugin>
  /** Plug-ins being loaded right now. One still here at the next start crashed the app while loading. */
  loading: string[]
  developerMode: boolean
  agreementRequired: boolean
}

const DEFAULT_PLUGIN: StoredPlugin = { enabled: true, check: null }

const EMPTY: StoredPluginState = { plugins: {}, loading: [], developerMode: false, agreementRequired: true }

export class PluginStateFile {
  private state: StoredPluginState

  constructor(private readonly file: string) {
    this.state = this.read()
  }

  private read(): StoredPluginState {
    try {
      const raw = JSON.parse(readFileSync(this.file, 'utf8')) as Partial<StoredPluginState>
      return {
        plugins: raw.plugins && typeof raw.plugins === 'object' ? raw.plugins : {},
        loading: Array.isArray(raw.loading) ? raw.loading.filter((id): id is string => typeof id === 'string') : [],
        developerMode: raw.developerMode === true,
        agreementRequired: raw.agreementRequired === true || !raw.plugins
      }
    } catch {
      // missing or unreadable: as if no plug-in was ever set up
      return { ...EMPTY, plugins: {}, loading: [] }
    }
  }

  /** Written at once, and by renaming, so that a crash right after leaves the whole file or none of the change. */
  private write(): void {
    mkdirSync(dirname(this.file), { recursive: true })
    const temp = `${this.file}.tmp`
    writeFileSync(temp, JSON.stringify(this.state, null, 2))
    renameSync(temp, this.file)
  }

  get(id: string): StoredPlugin | undefined {
    return this.state.plugins[id]
  }

  set(id: string, change: Partial<StoredPlugin>): StoredPlugin {
    const next: StoredPlugin = { ...DEFAULT_PLUGIN, ...this.state.plugins[id], ...change }
    this.state.plugins[id] = next
    this.write()
    return next
  }

  get developerMode(): boolean {
    return this.state.developerMode
  }

  setDeveloperMode(on: boolean): void {
    this.state.developerMode = on
    this.write()
  }

  get agreementRequired(): boolean {
    return this.state.agreementRequired
  }

  requireAgreement(agreed: Map<string, PluginAgreement>): void {
    for (const [id, agreement] of agreed) this.state.plugins[id] = { ...DEFAULT_PLUGIN, ...this.state.plugins[id], agreed: agreement }
    this.state.agreementRequired = true
    this.write()
  }

  forget(id: string): void {
    delete this.state.plugins[id]
    this.state.loading = this.state.loading.filter((l) => l !== id)
    this.write()
  }

  /** The plug-ins that were still loading when the app last ended. */
  get interrupted(): string[] {
    return [...this.state.loading]
  }

  markLoading(id: string): void {
    if (!this.state.loading.includes(id)) this.state.loading.push(id)
    this.write()
  }

  doneLoading(id: string): void {
    if (!this.state.loading.includes(id)) return
    this.state.loading = this.state.loading.filter((l) => l !== id)
    this.write()
  }
}

const FOLDER_MODE = 0o700
const FILE_MODE = 0o600
const KEYCHAIN_INDEX = '$keychain'

const isSecret = (key: string): boolean => key.startsWith('_')

const reason = (e: unknown): string => (e instanceof Error ? e.message : String(e))

/** What is kept of one plug-in's secrets in this process. */
interface Slot {
  /** The plug-in's calls that touch the keychain, one after the other. */
  chain: Promise<unknown>
  /** Raised when the plug-in's data is removed: a call queued before does nothing any more. */
  epoch: number
  /** The secrets read or written, as JSON text by key. */
  cache: Map<string, string>
}

/**
 * A plug-in's own settings, a JSON file in its data folder. Keys starting with "_" are secrets and are never given
 * to the window. With a keychain, the host API (the async methods) keeps them there as `<plug-in id>/<key>` and the
 * file only lists their names under "$keychain", as a keychain cannot be listed. When the keychain cannot keep a
 * secret, the call fails and nothing is written: the secret never goes to the file. A secret an older version left in
 * the file stays there, and is still given out, until it has been moved to the keychain and read back. Without a
 * keychain (`null`: the scratch copy of a check, tests) secrets are kept in the file like the other settings.
 *
 * The file is not encrypted; on macOS and Linux only the user can read it (folder 0700, file 0600). On Windows the
 * modes do nothing and the user's profile folder permissions apply.
 *
 * The calls of one plug-in run one after the other, so that its view of the file and the keychain is the only one;
 * plug-ins do not wait for each other.
 */
export class PluginSettings {
  private readonly slots = new Map<string, Slot>()

  constructor(
    private readonly dataDir: string,
    private readonly secrets: SecretStore | null = null
  ) {}

  dir(id: string): string {
    return join(this.dataDir, id)
  }

  private file(id: string): string {
    return join(this.dir(id), 'settings.json')
  }

  private slot(id: string): Slot {
    let slot = this.slots.get(id)
    if (!slot) this.slots.set(id, (slot = { chain: Promise.resolve(), epoch: 0, cache: new Map() }))
    return slot
  }

  /** Tightens what an earlier version left readable by others. Never throws: the settings are read either way. */
  private restrict(path: string, mode: number): void {
    if (process.platform === 'win32') return
    try {
      if (statSync(path).mode & 0o077) chmodSync(path, mode)
    } catch {
      // missing, or a volume that does not allow it
    }
  }

  private read(id: string): Record<string, unknown> {
    this.restrict(this.dir(id), FOLDER_MODE)
    this.restrict(this.file(id), FILE_MODE)
    try {
      const value = JSON.parse(readFileSync(this.file(id), 'utf8')) as unknown
      return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
    } catch {
      return {}
    }
  }

  /** The whole file or none of the change, also after a crash: written to a temporary file, flushed, then renamed. */
  private write(id: string, data: Record<string, unknown>): void {
    mkdirSync(this.dir(id), { recursive: true, mode: FOLDER_MODE })
    const temp = `${this.file(id)}.tmp`
    rmSync(temp, { force: true })
    const fd = openSync(temp, 'w', FILE_MODE)
    try {
      writeFileSync(fd, JSON.stringify(data, null, 2))
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    renameSync(temp, this.file(id))
  }

  private update(id: string, change: (data: Record<string, unknown>) => void): void {
    const data = this.read(id)
    change(data)
    this.write(id, data)
  }

  private indexed(data: Record<string, unknown>): string[] {
    const keys = data[KEYCHAIN_INDEX]
    return Array.isArray(keys) ? keys.filter((key): key is string => typeof key === 'string' && isSecret(key)) : []
  }

  private setIndexed(data: Record<string, unknown>, keys: string[]): void {
    if (keys.length) data[KEYCHAIN_INDEX] = keys
    else delete data[KEYCHAIN_INDEX]
  }

  /** What is in the file, without the index. */
  private stored(id: string): Record<string, unknown> {
    const settings = this.read(id)
    delete settings[KEYCHAIN_INDEX]
    return settings
  }

  /** What the window may see. */
  visible(id: string): Record<string, unknown> {
    return Object.fromEntries(Object.entries(this.stored(id)).filter(([key]) => !isSecret(key)))
  }

  private static check(key: string): void {
    if (!/^_?[a-zA-Z][\w.-]{0,63}$/.test(key)) throw new Error(`invalid setting ${key}`)
  }

  exists(id: string): boolean {
    return existsSync(this.dir(id))
  }

  /**
   * Runs `work` after the plug-in's earlier calls. `still` throws once the plug-in's data was removed since this
   * call was made: work that waited for the keychain calls it before it writes anything.
   */
  private serial<T>(id: string, work: (still: () => void) => Promise<T>): Promise<T> {
    const slot = this.slot(id)
    const epoch = slot.epoch
    const still = (): void => {
      if (slot.epoch !== epoch) throw new Error('The plug-in was uninstalled.')
    }
    const run = slot.chain.then(() => {
      still()
      return work(still)
    })
    slot.chain = run.catch(() => {})
    return run
  }

  /**
   * The settings with the secrets from the keychain, for the host API. Secrets an older version left in the file are
   * moved first; where that fails they stay in the file and are given out as they are. A secret that cannot be read
   * is left out.
   */
  allWithSecrets(id: string): Promise<Record<string, unknown>> {
    return this.serial(id, async (still) => {
      if (this.secrets) await this.moveToKeychain(id, still)
      const data = this.read(id)
      const settings = this.stored(id)
      if (this.secrets) {
        const missing = this.indexed(data).filter((key) => !Object.hasOwn(settings, key))
        await Promise.all(
          missing.map(async (key) => {
            const secret = await this.readSecret(id, key)
            if (secret !== undefined) settings[key] = secret
          })
        )
      }
      return settings
    })
  }

  /** A secret that the keychain cannot keep or delete is an error, and the file is left as it was. */
  setWithSecrets(id: string, key: string, value: unknown): Promise<void> {
    PluginSettings.check(key)
    return this.serial(id, async (still) => {
      const remove = value === undefined || value === null
      if (this.secrets && isSecret(key)) {
        if (remove) await this.removeSecret(id, key, still)
        else await this.storeSecret(id, key, value, still)
        return
      }
      this.update(id, (data) => {
        if (remove) {
          delete data[key]
          if (isSecret(key)) this.setIndexed(data, this.indexed(data).filter((k) => k !== key))
        } else data[key] = value
      })
    })
  }

  /**
   * Removes the plug-in's data folder and its secrets. The folder goes now; the keychain entries go after the
   * plug-in's calls that are still waiting, and before any call made after a reinstall. Never rejects.
   */
  remove(id: string): Promise<void> {
    const slot = this.slot(id)
    const secrets = this.secrets
    const keys = secrets ? this.indexed(this.read(id)) : []
    slot.epoch++
    slot.cache.clear()
    rmSync(this.dir(id), { recursive: true, force: true })
    const run = slot.chain.then(async () => {
      if (secrets) await Promise.allSettled(keys.map((key) => secrets.delete(this.secretName(id, key))))
    })
    slot.chain = run
    return run
  }

  private secretName(id: string, key: string): string {
    return `${id}/${key}`
  }

  /** The index entry comes first, so that a value the keychain kept but could not confirm is still found and deleted. */
  private async storeSecret(id: string, key: string, value: unknown, still: () => void): Promise<void> {
    const secrets = this.secrets!
    const { cache } = this.slot(id)
    const name = this.secretName(id, key)
    const text = JSON.stringify(value)
    if (!this.indexed(this.read(id)).includes(key)) this.update(id, (data) => this.setIndexed(data, [...this.indexed(data), key]))
    try {
      await secrets.set(name, text)
      if ((await secrets.get(name)) !== text) throw new Error('It did not keep the value.')
    } catch (e) {
      cache.delete(key)
      throw new Error(`The system's keychain could not keep ${key} (${reason(e)}). Nothing was saved.`, { cause: e })
    }
    still()
    cache.set(key, text)
    this.update(id, (data) => delete data[key])
  }

  private async removeSecret(id: string, key: string, still: () => void): Promise<void> {
    const { cache } = this.slot(id)
    if (this.indexed(this.read(id)).includes(key)) {
      try {
        await this.secrets!.delete(this.secretName(id, key))
      } catch (e) {
        throw new Error(`The system's keychain could not delete ${key} (${reason(e)}). It was not removed.`, { cause: e })
      }
      still()
      cache.delete(key)
    }
    this.update(id, (data) => {
      delete data[key]
      this.setIndexed(data, this.indexed(data).filter((k) => k !== key))
    })
  }

  private async readSecret(id: string, key: string): Promise<unknown> {
    const { cache } = this.slot(id)
    try {
      const text = cache.get(key) ?? (await this.secrets!.get(this.secretName(id, key)))
      if (text === null) return undefined
      cache.set(key, text)
      return JSON.parse(text) as unknown
    } catch {
      return undefined
    }
  }

  /** Each secret still in the file goes to the keychain, is read back, and only then leaves the file. Stops at the first failure. */
  private async moveToKeychain(id: string, still: () => void): Promise<void> {
    for (const [key, value] of Object.entries(this.stored(id))) {
      if (!isSecret(key)) continue
      try {
        await this.storeSecret(id, key, value, still)
      } catch {
        return
      }
    }
  }
}
