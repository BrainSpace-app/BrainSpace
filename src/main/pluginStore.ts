import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { PluginCheck } from '../shared/plugins'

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

/** A plug-in's own settings, a JSON file in its data folder. Keys starting with "_" are never given to the window. */
export class PluginSettings {
  constructor(private readonly dataDir: string) {}

  dir(id: string): string {
    return join(this.dataDir, id)
  }

  private file(id: string): string {
    return join(this.dir(id), 'settings.json')
  }

  all(id: string): Record<string, unknown> {
    try {
      const value = JSON.parse(readFileSync(this.file(id), 'utf8')) as unknown
      return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
    } catch {
      return {}
    }
  }

  /** What the window may see. */
  visible(id: string): Record<string, unknown> {
    return Object.fromEntries(Object.entries(this.all(id)).filter(([key]) => !key.startsWith('_')))
  }

  set(id: string, key: string, value: unknown): void {
    if (!/^_?[a-zA-Z][\w.-]{0,63}$/.test(key)) throw new Error(`invalid setting ${key}`)
    const all = this.all(id)
    if (value === undefined || value === null) delete all[key]
    else all[key] = value
    mkdirSync(this.dir(id), { recursive: true })
    writeFileSync(this.file(id), JSON.stringify(all, null, 2))
  }

  exists(id: string): boolean {
    return existsSync(this.dir(id))
  }
}
