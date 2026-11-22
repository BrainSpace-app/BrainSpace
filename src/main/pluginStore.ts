import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { PluginCheck } from '../shared/plugins'
import type { SecretStore } from './secrets'

// What the app remembers about plug-ins, apart from their code: the user's switch and the latest check in
// <data dir>/plugins.json, and each plug-in's own settings in <data dir>/plugin-data/<id>/. Updating a plug-in
// replaces its code only; uninstalling can remove its data too. No Electrobun import.

export interface StoredPlugin {
  enabled: boolean
  check: PluginCheck | null
}

export interface StoredPluginState {
  plugins: Record<string, StoredPlugin>
  /** Plug-ins being loaded right now. One still here at the next start crashed the app while loading. */
  loading: string[]
}

const DEFAULT_PLUGIN: StoredPlugin = { enabled: true, check: null }

const EMPTY: StoredPluginState = { plugins: {}, loading: [] }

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
        loading: Array.isArray(raw.loading) ? raw.loading.filter((id): id is string => typeof id === 'string') : []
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

/**
 * A plug-in's own settings, a JSON file in its data folder. Keys starting with "_" are never given to the window.
 * With a keychain, the host API (the async methods) keeps those keys in the keychain as `<plug-in id>/<key>`, and the
 * file only lists them under "$keychain", as a keychain cannot be listed. Without one, or when it fails, they stay in
 * the file and are moved at a later call. The file is not encrypted; on macOS and Linux only the user can read it
 * (folder 0700, file 0600). On Windows the modes do nothing and the user's profile folder permissions apply.
 */
export class PluginSettings {
  /** The keychain failed in this process: the secrets stay in the file and it is not asked again. */
  private keychainFailed = false
  /** The async methods, one after the other, so that a move to the keychain cannot overwrite a newer value. */
  private chain: Promise<unknown> = Promise.resolve()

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

  private write(id: string, data: Record<string, unknown>): void {
    mkdirSync(this.dir(id), { recursive: true, mode: FOLDER_MODE })
    const temp = `${this.file(id)}.tmp`
    rmSync(temp, { force: true })
    writeFileSync(temp, JSON.stringify(data, null, 2), { mode: FILE_MODE })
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

  all(id: string): Record<string, unknown> {
    const settings = this.read(id)
    delete settings[KEYCHAIN_INDEX]
    return settings
  }

  /** What the window may see. */
  visible(id: string): Record<string, unknown> {
    return Object.fromEntries(Object.entries(this.all(id)).filter(([key]) => !isSecret(key)))
  }

  private static check(key: string): void {
    if (!/^_?[a-zA-Z][\w.-]{0,63}$/.test(key)) throw new Error(`invalid setting ${key}`)
  }

  set(id: string, key: string, value: unknown): void {
    PluginSettings.check(key)
    this.update(id, (data) => {
      if (value === undefined || value === null) delete data[key]
      else data[key] = value
    })
  }

  exists(id: string): boolean {
    return existsSync(this.dir(id))
  }

  /** The settings with the secrets from the keychain, for the host API. A secret that cannot be read is left out. */
  allWithSecrets(id: string): Promise<Record<string, unknown>> {
    return this.serial(async () => {
      await this.moveToKeychain(id)
      const data = this.read(id)
      const settings = this.all(id)
      for (const key of this.indexed(data)) {
        if (Object.hasOwn(settings, key)) continue
        const secret = await this.readSecret(id, key)
        if (secret !== undefined) settings[key] = secret
      }
      return settings
    })
  }

  /** Like `set`, but a secret goes to the keychain where there is one. Setting null removes it. */
  async setWithSecrets(id: string, key: string, value: unknown): Promise<void> {
    PluginSettings.check(key)
    if (!isSecret(key)) return this.set(id, key, value)
    return this.serial(async () => {
      await this.moveToKeychain(id)
      if (value === undefined || value === null) return this.removeSecret(id, key)
      if (!(await this.storeSecret(id, key, value))) this.set(id, key, value)
    })
  }

  /** Deletes the keychain entries of a plug-in, for its uninstall. A failing keychain leaves them. */
  deleteSecrets(id: string): Promise<void> {
    return this.serial(async () => {
      for (const key of this.indexed(this.read(id))) {
        try {
          await this.attempt((secrets) => secrets.delete(this.secretName(id, key)))
        } catch {
          // the entry stays; the uninstall goes on
        }
      }
    })
  }

  private serial<T>(work: () => Promise<T>): Promise<T> {
    const run = this.chain.then(work)
    this.chain = run.catch(() => {})
    return run
  }

  private secretName(id: string, key: string): string {
    return `${id}/${key}`
  }

  private keychain(): SecretStore {
    if (!this.secrets || this.keychainFailed) throw new Error('There is no keychain to use.')
    return this.secrets
  }

  private async attempt<T>(work: (secrets: SecretStore) => Promise<T>): Promise<T> {
    const secrets = this.keychain()
    try {
      return await work(secrets)
    } catch (e) {
      this.keychainFailed = true
      throw e
    }
  }

  private async storeSecret(id: string, key: string, value: unknown): Promise<boolean> {
    try {
      await this.attempt((secrets) => secrets.set(this.secretName(id, key), JSON.stringify(value)))
    } catch {
      return false
    }
    this.update(id, (data) => {
      delete data[key]
      this.setIndexed(data, [...new Set([...this.indexed(data), key])])
    })
    return true
  }

  private async removeSecret(id: string, key: string): Promise<void> {
    if (this.indexed(this.read(id)).includes(key)) await this.attempt((secrets) => secrets.delete(this.secretName(id, key)))
    this.update(id, (data) => {
      delete data[key]
      this.setIndexed(data, this.indexed(data).filter((k) => k !== key))
    })
  }

  private async readSecret(id: string, key: string): Promise<unknown> {
    try {
      const text = await this.attempt((secrets) => secrets.get(this.secretName(id, key)))
      return text === null ? undefined : (JSON.parse(text) as unknown)
    } catch {
      return undefined
    }
  }

  /** Each secret still in the file goes to the keychain, is read back, and only then leaves the file. */
  private async moveToKeychain(id: string): Promise<void> {
    if (!this.secrets || this.keychainFailed) return
    for (const [key, value] of Object.entries(this.all(id))) {
      if (!isSecret(key)) continue
      const text = JSON.stringify(value)
      try {
        await this.attempt(async (secrets) => {
          const name = this.secretName(id, key)
          await secrets.set(name, text)
          if ((await secrets.get(name)) !== text) throw new Error('The keychain did not keep the value.')
        })
      } catch {
        return
      }
      this.update(id, (data) => {
        if (JSON.stringify(data[key]) !== text) return
        delete data[key]
        this.setIndexed(data, [...new Set([...this.indexed(data), key])])
      })
    }
  }
}
