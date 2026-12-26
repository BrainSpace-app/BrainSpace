import { createHash, randomUUID } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs'
import { extname, join, posix } from 'node:path'
import {
  MAX_PLUGIN_ICON_BYTES,
  PLUGIN_EVENTS,
  PLUGIN_ICON_TYPES,
  type AppReadyEvent,
  type CheckStep,
  type ExtensionPoint,
  type InstallPreview,
  type InstallResult,
  type Permission,
  type PluginCheck,
  type PluginInfo,
  type PluginManifest,
  type PluginNotice,
  type PluginStatus,
  type PluginUiSource,
  appTooOld,
  parseManifest
} from '../shared/plugins'
import { acceptedShortcuts, menuItemKey } from '../shared/pluginShortcuts'
import type { PluginBackgroundGroup } from '../shared/pluginBackgrounds'
import type { PluginThemeGroup } from '../shared/pluginThemes'
import { pluginTypeKey } from '../shared/cardTypes'
import type { Hooks } from './hooks'
import { announceTo } from './pluginEvents'
import { runPluginChecks, type CheckOptions } from './pluginChecks'
import { ProcessHooks, type HookTarget, type HookTimeouts } from './pluginHooks'
import { hostHandler, type McpEndpoint } from './pluginHostApi'
import { contentHash, readManifest, stageArchive, stageFolder, type StagedPlugin } from './pluginInstall'
import { PluginSettings, PluginStateFile, type PluginAgreement, type StoredPlugin } from './pluginStore'
import type { SecretStore } from './secrets'
import type { PluginTool, PluginTools } from './pluginTools'
import { PluginProcess, type InstalledPlugin } from './plugins'
import { safeMediaName } from './media'
import type { Handlers } from './serviceHandlers'

// The plug-ins of the app: finds the installed ones, checks each one every time it loads (pluginChecks.ts), runs the ones
// that pass, and turns off the ones that fail, telling the user which and why. It is also the app's `Hooks`
// (hooks.ts) over all running plug-ins; the core calls it and works the same when a plug-in is slow or broken. No
// Electrobun import.

export type Emit = (name: string, payload?: unknown) => void

export interface PluginTiming {
  checks: Pick<CheckOptions, 'processMs' | 'coreMs' | 'hookMs'>
  hooks: Partial<HookTimeouts>
  /** How long the window may take to confirm that it loaded a plug-in, once it asked for them and loaded what the plug-in requires. */
  windowMs: number
  /** How long a request of the window to a plug-in may go without an answer. */
  requestMs: number
  /** How long an unpacked plug-in waits for the user's decision before it is removed. */
  stagedMs: number
}

const switchedOffByUser = (state: StoredPlugin | null): boolean => state?.switchedOff ?? (state?.enabled === false && state.check?.ok === true)

export interface PluginManagerOptions {
  pluginsDir: string
  /** The app's data folder: plugins.json is in it, the plug-ins' own data in plugin-data/. */
  dataDir: string
  mediaDir: string
  /** The app's handlers, which the plug-ins' scripts may call (see pluginHostApi.ts). */
  handlers: () => Handlers
  emit: Emit
  /** The internal MCP server, started when a plug-in asks for it. */
  mcpEndpoint: () => Promise<McpEndpoint | null> | McpEndpoint | null
  /** The program that runs the plug-ins' scripts; the app's own runtime when left out. */
  runtime?: string
  /** The system's keychain for the plug-ins' secrets (settings starting with "_"); without one (tests) they stay in their settings file. */
  secrets?: SecretStore | null
  appVersion?: () => Promise<string | null>
  timing?: Partial<PluginTiming>
}

const DEFAULT_TIMING: PluginTiming = { checks: {}, hooks: {}, windowMs: 20_000, requestMs: 120_000, stagedMs: 600_000 }
const STRIKES_TO_TURN_OFF = 5
const RUNTIME_ERRORS_KEPT = 20
const UPLOAD_MS = 600_000

interface Entry {
  id: string
  dir: string
  plugin: InstalledPlugin | null
  /** Why the plug-in could not be read at all. */
  problem: string | null
  process: PluginProcess | null
  /** On and passed the script checks: its hooks, window module and routes work. */
  live: boolean
  checking: boolean
  awaitingWindow: boolean
  activatedAt: number
  windowTimer: ReturnType<typeof setTimeout> | null
  strikes: number
  runtimeErrors: string[]
  check: PluginCheck | null
  /** What the plug-in's files looked like when they were read, to notice that they changed. */
  signature: string
  /** A different signature seen once: it must hold still for a poll before the plug-in is reloaded. */
  seen: string | null
  /** Set while the plug-in waits for what it requires: why it goes live once that is live, told to it as the reason of `app.ready`. */
  pendingCause: AppReadyEvent['reason'] | null
  held: boolean
}

interface Staged {
  plugin: StagedPlugin
  timer: ReturnType<typeof setTimeout>
}

interface Review {
  id: string
  agreement: PluginAgreement
}

const HELD = 'It was copied in or changed outside BrainSpace and does not run until you agree to it in the plug-in manager'
const CHANGED_AGAIN = 'The files of this plug-in changed again. Close this and review it once more.'

const agreementTo = (dir: string, manifest: PluginManifest): PluginAgreement => ({
  hash: contentHash(dir, manifest),
  api: manifest.api,
  version: manifest.version,
  permissions: manifest.permissions
})

const reason = (e: unknown): string => (e instanceof Error ? e.message : String(e))

function pause(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

/** Moves a folder; on Windows a program that has just ended may hold it for a moment. */
function moveDir(from: string, to: string): void {
  for (let attempt = 0; ; attempt++) {
    try {
      return renameSync(from, to)
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code
      if (code === 'EXDEV') {
        cpSync(from, to, { recursive: true })
        rmSync(from, { recursive: true, force: true })
        return
      }
      if (attempt >= 5 || (code !== 'EBUSY' && code !== 'EPERM' && code !== 'ENOTEMPTY')) throw e
      pause(100)
    }
  }
}

/** The size and time of change of the files a plug-in is made of, as one text; 'gone' when its folder is. */
function signatureOf(dir: string, manifest: PluginManifest | undefined): string {
  if (!existsSync(dir)) return 'gone'
  const files = ['plugin.json', manifest?.main, manifest?.ui, manifest?.styles, manifest?.icon].filter((f): f is string => !!f)
  return files
    .map((file) => {
      try {
        const { mtimeMs, size } = statSync(join(dir, file))
        return `${file}:${size}:${Math.round(mtimeMs)}`
      } catch {
        return `${file}:missing`
      }
    })
    .join('|')
}

/** The files plugin.json names, also when one of them is missing, so that its return is noticed. */
function declaredManifest(dir: string): PluginManifest | undefined {
  try {
    return parseManifest(JSON.parse(readFileSync(join(dir, 'plugin.json'), 'utf8')))
  } catch {
    return undefined
  }
}

const watchedManifest = (entry: Entry): PluginManifest | undefined => entry.plugin?.manifest ?? declaredManifest(entry.dir)

const icons = new Map<string, { version: string; address: string | null }>()

/** A plug-in's icon file as a `data:` address, read again when the file changes; null when it is too large or cannot be read. */
function iconAddress(path: string): string | null {
  try {
    const { size, mtimeMs } = statSync(path)
    const version = `${size}:${Math.round(mtimeMs)}`
    const cached = icons.get(path)
    if (cached?.version === version) return cached.address
    const type = PLUGIN_ICON_TYPES[extname(path).slice(1).toLowerCase()]
    const address = type && size <= MAX_PLUGIN_ICON_BYTES ? `data:${type};base64,${readFileSync(path).toString('base64')}` : null
    icons.set(path, { version, address })
    return address
  } catch {
    return null
  }
}

const revisionOf = (signature: string): string => createHash('sha1').update(signature).digest('hex').slice(0, 8)


export class PluginManager implements Hooks {
  private readonly entries = new Map<string, Entry>()
  private readonly state: PluginStateFile
  private readonly settings: PluginSettings
  private readonly noticeList = new Map<string, PluginNotice>()
  private readonly hooks: ProcessHooks
  private readonly timing: PluginTiming
  private readonly stagingDir: string
  private readonly backupDir: string
  private queue: Promise<unknown> = Promise.resolve()
  /** The window has asked for the plug-ins' modules: it is there to confirm that it loaded them. */
  private windowSeen = false
  private scanned = false
  private watcher: ReturnType<typeof setInterval> | null = null
  /** Work in the queue: the folders are in motion while it runs, so they are not looked at. */
  private busy = 0
  private readonly arriving = new Map<string, string>()
  private readonly staged = new Map<string, Staged>()
  private readonly reviews = new Map<string, Review>()
  private appVersion: string | null = null

  constructor(private readonly o: PluginManagerOptions) {
    this.state = new PluginStateFile(join(o.dataDir, 'plugins.json'))
    this.settings = new PluginSettings(join(o.dataDir, 'plugin-data'), o.secrets ?? null)
    this.stagingDir = join(o.dataDir, 'plugin-staging')
    this.backupDir = join(o.dataDir, 'plugin-backup')
    const timing = o.timing ?? {}
    this.timing = { ...DEFAULT_TIMING, ...timing, checks: { ...timing.checks }, hooks: { ...timing.hooks } }
    this.hooks = new ProcessHooks(() => this.targets(), {
      strict: false,
      timeouts: this.timing.hooks,
      observer: {
        failed: (target, message) => this.strike(this.entries.get(target.id), message),
        worked: (target) => this.relieve(this.entries.get(target.id))
      }
    })
  }

  // --- what the window asks ---

  list(): PluginInfo[] {
    const infos = [...this.entries.values()].map((e) => this.info(e))
    const shortcuts = acceptedShortcuts(infos.map((i) => ({ id: i.id, live: i.status === 'ok', items: i.menuItems })))
    return infos
      .map((i) => ({ ...i, menuItems: i.menuItems.map((item) => ({ ...item, shortcut: shortcuts.get(menuItemKey(i.id, item.id)) ?? null })) }))
      .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
  }

  /** The themes of the plug-ins that are on and passed their checks. */
  themes(): PluginThemeGroup[] {
    return [...this.entries.values()]
      .filter((e) => e.live && e.plugin?.manifest.themes.length)
      .map((e) => ({ pluginId: e.id, pluginName: e.plugin!.manifest.name, themes: e.plugin!.manifest.themes }))
      .sort((a, b) => a.pluginName.localeCompare(b.pluginName) || a.pluginId.localeCompare(b.pluginId))
  }

  spaceBackgrounds(): PluginBackgroundGroup[] {
    return [...this.entries.values()]
      .filter((e) => e.live && e.plugin?.manifest.spaceBackgrounds.length)
      .map((e) => ({ pluginId: e.id, pluginName: e.plugin!.manifest.name, backgrounds: e.plugin!.manifest.spaceBackgrounds }))
      .sort((a, b) => a.pluginName.localeCompare(b.pluginName) || a.pluginId.localeCompare(b.pluginId))
  }

  notices(): PluginNotice[] {
    return [...this.noticeList.values()]
  }

  dismissNotice(id: string): void {
    if (this.noticeList.delete(id)) this.changed()
  }

  /** The modules the window loads: of the plug-ins that are on and passed the script checks. */
  uiSources(): PluginUiSource[] {
    this.windowSeen = true
    this.armWindowTimers()
    const sources: PluginUiSource[] = []
    for (const entry of this.requiredFirst()) {
      const manifest = entry.plugin?.manifest
      if (!entry.live || !manifest?.ui) continue
      sources.push({ id: manifest.id, version: manifest.version, revision: revisionOf(entry.signature), module: manifest.ui, styles: manifest.styles ?? null, extends: manifest.extends, requires: manifest.requires })
    }
    return sources
  }

  /** What the window says about loading a plug-in's module; a failure turns the plug-in off. */
  reportUi(id: string, ok: boolean, error: string | null): void {
    const entry = this.entries.get(id)
    if (!entry?.live) return
    this.clearWindowTimer(entry)
    const wasAwaiting = entry.awaitingWindow
    entry.awaitingWindow = false
    const step: CheckStep = { name: 'window', ok, ms: Date.now() - entry.activatedAt, ...(ok ? {} : { error: `The window could not load it: ${error || 'it threw an error'}` }) }
    const steps = [...(entry.check?.steps ?? []).filter((s) => s.name !== 'window'), step]
    if (!ok) return this.turnOff(entry, { at: Date.now(), ok: false, steps, error: step.error })
    entry.check = { at: Date.now(), ok: true, steps }
    this.state.set(id, { check: entry.check })
    if (wasAwaiting) this.state.doneLoading(id)
    this.armWindowTimers()
    this.changed()
  }

  /** The visible settings of a plug-in (never those whose name starts with "_"). */
  pluginSettings(id: string): Record<string, unknown> {
    this.installed(id)
    return this.settings.visible(id)
  }

  async setPluginSetting(id: string, key: string, value: unknown): Promise<void> {
    this.installed(id)
    await this.settings.setWithSecrets(id, key, value)
  }

  /** A request of a plug-in's window module to its script. */
  async call(id: string, name: string, args: unknown[] = []): Promise<unknown> {
    const entry = this.running(id)
    if (!entry.process) throw new Error(`${entry.plugin!.manifest.name} has no script to ask`)
    return entry.process.call(name, args, { timeoutMs: this.timing.requestMs })
  }

  /** A script's request to an exported handler of a plug-in it requires. */
  async callBetween(from: string, target: string, name: string, args: unknown[]): Promise<unknown> {
    const caller = this.entries.get(from)?.plugin?.manifest
    if (!caller?.requires.includes(target)) throw new Error(`${caller?.name ?? from} does not list ${target} in requires, so it may not call it`)
    const entry = this.running(target)
    const manifest = entry.plugin!.manifest
    if (!manifest.exports.includes(name)) throw new Error(`${manifest.name} does not export ${name}`)
    if (!entry.process) throw new Error(`${manifest.name} has no script to ask`)
    return entry.process.call(name, args, { timeoutMs: this.timing.requestMs })
  }

  /** A file the window sends to the plug-in's script, which stores it in the plug-in's folder of files. */
  async upload(id: string, body: Uint8Array): Promise<unknown> {
    const entry = this.running(id)
    if (!entry.process) throw new Error(`${entry.plugin!.manifest.name} has no script to take the file`)
    return entry.process.call('upload', [Buffer.from(body).toString('base64')], { timeoutMs: UPLOAD_MS })
  }

  async removeUpload(id: string, name: string): Promise<void> {
    const entry = this.running(id)
    if (!entry.process) throw new Error(`${entry.plugin!.manifest.name} has no script`)
    await entry.process.call('removeUpload', [name], { timeoutMs: this.timing.requestMs })
  }

  /** Where a file of the plug-in's window module is, when the manifest names it and the plug-in is on. */
  uiFile(id: string, file: string): string | null {
    const entry = this.entries.get(id)
    const manifest = entry?.plugin?.manifest
    if (!entry?.live || !manifest) return null
    const wanted = posix.normalize(file.replace(/\\/g, '/'))
    const declared = [manifest.ui, manifest.styles].filter((f): f is string => !!f).find((f) => posix.normalize(f.replace(/\\/g, '/')) === wanted)
    return declared ? join(entry.dir, declared) : null
  }

  /** The text of a file of the plug-in's window module (its script or styles), which the window loads from memory. */
  readUiFile(id: string, file: string): string {
    const path = this.uiFile(id, file)
    if (!path) throw new Error(`${id} has no window file ${file}`)
    const text = readFileSync(path, 'utf8')
    if (!this.mayRun(id)) throw new Error(HELD)
    return text
  }

  /** A file the plug-in stored in its folder of files. */
  dataFile(id: string, name: string): string | null {
    if (!this.entries.get(id)?.plugin) return null
    const clean = safeMediaName(name)
    return clean ? join(this.settings.dir(id), 'files', clean) : null
  }

  // --- what the core and the other parts ask ---

  /** The card types (`pluginTypeKey`) of the plug-ins that are running: what may be asked while studying. */
  liveCardTypes(): Set<string> {
    return new Set([...this.entries.values()].flatMap((e) => (e.live && e.plugin ? e.plugin.manifest.cardTypes.map((t) => pluginTypeKey(e.id, t.id)) : [])))
  }

  /** The plug-in is on and passed the checks of its script. */
  isUsable(id: string): boolean {
    return this.entries.get(id)?.live === true
  }

  /** The tools plug-ins add to the MCP servers. */
  readonly tools: PluginTools = {
    list: (): PluginTool[] =>
      [...this.entries.values()].flatMap((e) =>
        e.live && e.process && e.plugin ? e.plugin.manifest.mcpTools.map((tool) => ({ pluginId: e.id, pluginName: e.plugin!.manifest.name, tool })) : []
      ),
    call: (id, tool, args) => this.callPlugin(id, 'mcp.tool', tool, args)
  }

  /** What the sync needs to know about a plug-in's target; null when no installed plug-in offers it. */
  describeSyncTarget(pluginId: string, targetId: string): { pluginName: string; label: string; live: boolean } | null {
    const entry = this.entries.get(pluginId)
    const manifest = entry?.plugin?.manifest
    const target = manifest?.syncTargets.find((t) => t.id === targetId)
    return entry && manifest && target ? { pluginName: manifest.name, label: target.label, live: entry.live } : null
  }

  hookPluginsFor(point: ExtensionPoint): PluginManifest[] {
    return this.targets()
      .filter((t) => t.manifest.extends.includes(point))
      .map((t) => t.manifest)
  }

  notify(point: ExtensionPoint, payload: unknown, except?: string): Promise<void> {
    return this.hooks.notify(point, payload, except)
  }

  filter<T>(point: ExtensionPoint, value: T, accept: (answer: unknown, before: T) => T | null): Promise<T> {
    return this.hooks.filter(point, value, accept)
  }

  provide(point: ExtensionPoint, ...args: unknown[]): Promise<unknown> {
    return this.hooks.provide(point, ...args)
  }

  has(point: ExtensionPoint): boolean {
    return this.hooks.has(point)
  }

  ids(point: ExtensionPoint): string[] {
    return this.hooks.ids(point)
  }

  callPlugin(id: string, point: ExtensionPoint, ...args: unknown[]): Promise<unknown> {
    return this.hooks.callPlugin(id, point, ...args)
  }

  // --- life ---

  /** Finds the plug-ins and checks the ones that are on, one after the other. Never throws and is not waited for. */
  async start(): Promise<void> {
    try {
      this.appVersion = await this.readAppVersion()
      this.clearStagingDir()
      this.scan()
      if (!this.state.agreementRequired) this.agreeToInstalled()
      this.turnOffInterrupted()
      for (const entry of [...this.entries.values()]) {
        if (!entry.plugin || !this.isOn(entry.id)) continue
        await this.exclusive(() => (this.entries.get(entry.id) === entry && !entry.live && this.isOn(entry.id) ? this.load(entry, 'start') : false))
      }
    } catch (e) {
      console.error('Loading the plug-ins failed', e)
    }
  }

  /** Stops every plug-in; the window had no time to confirm those still loading, which is no crash. */
  stop(): void {
    this.unwatch()
    for (const token of [...this.staged.keys()]) this.discardStaged(token)
    for (const entry of this.entries.values()) {
      this.clearWindowTimer(entry)
      entry.process?.stop()
      this.state.doneLoading(entry.id)
    }
  }

  setEnabled(id: string, on: boolean): Promise<void> {
    return this.exclusive(async () => {
      const entry = this.installed(id)
      if (!on) {
        this.deactivate(entry)
        this.state.set(id, { enabled: false, switchedOff: true })
        this.state.doneLoading(id)
        return this.changed()
      }
      this.dismissNotice(id)
      const fresh = this.adopt(id, entry.dir)
      this.state.set(id, { enabled: true, switchedOff: false })
      await this.load(fresh, 'enable')
    })
  }

  /**
   * Reads a plug-in's files again, stops what runs of it and starts it anew after the checks, so that a changed plug-in
   * takes effect without uninstalling it. A plug-in that is off stays off: the result tells whether it can be turned on.
   */
  reload(id: string): Promise<void> {
    return this.exclusive(async () => {
      const entry = this.installed(id)
      const fresh = this.adopt(id, entry.dir)
      if (this.isOn(id)) return void (await this.load(fresh, 'reload'))
      if (!fresh.plugin || fresh.held) return this.changed()
      this.keepOff(fresh, await this.verify(fresh))
    })
  }

  /** Looks for changes in the plug-ins' folders every `ms`; a plug-in whose files changed is reloaded. */
  watch(ms = 1500): void {
    this.unwatch()
    this.watcher = setInterval(() => void this.pollChanges(), ms)
    this.watcher.unref?.()
  }

  private unwatch(): void {
    if (this.watcher) clearInterval(this.watcher)
    this.watcher = null
  }

  /**
   * One look at the plug-ins' folders: a plug-in whose files differ from what was read is reloaded, one whose folder is
   * gone is dropped, and a new folder with a plugin.json is taken in. A change must hold still for two looks, so that
   * a build that is still writing its files is not loaded half done. Never throws.
   */
  async pollChanges(): Promise<void> {
    if (!this.scanned || this.busy > 0) return
    try {
      for (const entry of [...this.entries.values()]) {
        if (entry.checking) continue
        const now = signatureOf(entry.dir, watchedManifest(entry))
        if (now === entry.signature) {
          entry.seen = null
          continue
        }
        if (entry.seen !== now) {
          entry.seen = now
          continue
        }
        entry.seen = null
        if (now === 'gone') await this.exclusive(() => this.drop(entry.id))
        else await this.reload(entry.id)
      }
      await this.takeInNewFolders()
    } catch (e) {
      console.error('Looking for changed plug-ins failed', e)
    }
  }

  /** A plug-in whose folder was removed by hand. */
  private drop(id: string): void {
    const entry = this.entries.get(id)
    if (!entry) return
    this.deactivate(entry)
    this.entries.delete(id)
    this.state.forget(id)
    this.noticeList.delete(id)
    this.changed()
  }

  private async takeInNewFolders(): Promise<void> {
    if (!existsSync(this.o.pluginsDir)) return
    for (const folder of readdirSync(this.o.pluginsDir, { withFileTypes: true })) {
      const id = folder.name
      if (!folder.isDirectory() || id.startsWith('.') || this.entries.has(id)) continue
      const dir = join(this.o.pluginsDir, id)
      const signature = signatureOf(dir, undefined)
      if (signature.endsWith('missing')) continue
      if (this.arriving.get(id) !== signature) {
        this.arriving.set(id, signature)
        continue
      }
      this.arriving.delete(id)
      await this.exclusive(async () => {
        const entry = this.adopt(id, dir)
        if (entry.problem) {
          entry.check = this.problemCheck(entry)
          this.addNotice(entry.id, entry.id, entry.problem)
          return this.changed()
        }
        await this.load(entry, 'install')
      })
    }
  }

  uninstall(id: string, removeData: boolean): Promise<void> {
    return this.exclusive(() => {
      const entry = this.installed(id)
      this.deactivate(entry)
      this.entries.delete(id)
      this.state.forget(id)
      this.noticeList.delete(id)
      rmSync(entry.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
      // the keychain entries go in the background, in order with the plug-in's other calls
      if (removeData) void this.settings.remove(id)
      this.changed()
    })
  }

  /** Unpacks a .bsplugin file, a folder (a path) or the bytes of an archive for the user to look at; nothing of it runs. Throws when it is no plug-in. */
  stage(source: string | Uint8Array): Promise<InstallPreview> {
    return Promise.resolve().then(() => {
      const plugin = this.unpack(source)
      const token = randomUUID()
      const timer = setTimeout(() => this.discardStaged(token), this.timing.stagedMs)
      timer.unref?.()
      this.staged.set(token, { plugin, timer })
      return this.previewOf(token, plugin.manifest)
    })
  }

  /** Installs or updates with a plug-in that was staged, or starts one that was reviewed. Throws only when a reviewed one changed again. */
  installStaged(token: string): Promise<InstallResult> {
    return this.exclusive(async () => {
      const review = this.reviews.get(token)
      if (review) return this.agree(token, review)
      const entry = this.staged.get(token)
      if (!entry || !existsSync(entry.plugin.dir)) {
        this.discardStaged(token)
        return this.refused('This plug-in is no longer waiting to be installed. Choose it again.')
      }
      clearTimeout(entry.timer)
      this.staged.delete(token)
      try {
        return await this.put(entry.plugin)
      } catch (e) {
        return this.refused(reason(e))
      }
    })
  }

  /** The user chose not to install a staged plug-in. */
  discardStaged(token: string): void {
    this.reviews.delete(token)
    const entry = this.staged.get(token)
    if (!entry) return
    clearTimeout(entry.timer)
    this.staged.delete(token)
    rmSync(entry.plugin.dir, { recursive: true, force: true })
  }

  /** Installs or updates at once from a .bsplugin file, a folder (a path) or the bytes of an archive. Never throws. */
  install(source: string | Uint8Array): Promise<InstallResult> {
    return this.exclusive(async () => {
      try {
        return await this.put(this.unpack(source))
      } catch (e) {
        return this.refused(reason(e))
      }
    })
  }

  get developerMode(): boolean {
    return this.state.developerMode
  }

  setDeveloperMode(on: boolean): Promise<void> {
    return this.exclusive(async () => {
      this.state.setDeveloperMode(on)
      for (const entry of [...this.entries.values()]) {
        if (!entry.plugin || (on ? !entry.held : this.isAgreed(entry))) continue
        const fresh = this.adopt(entry.id, entry.dir)
        if (this.isOn(entry.id)) await this.load(fresh, 'reload')
      }
      this.changed()
    })
  }

  review(id: string): Promise<InstallPreview> {
    return this.exclusive(() => {
      const entry = this.installed(id)
      if (!entry.plugin) throw new Error(entry.problem ?? 'The plug-in cannot be read')
      const hash = contentHash(entry.dir, entry.plugin.manifest)
      const manifest = readManifest(entry.dir)
      const token = randomUUID()
      this.reviews.set(token, { id, agreement: { hash, api: manifest.api, version: manifest.version, permissions: manifest.permissions } })
      return { ...this.previewOf(token, manifest), inPlace: true }
    })
  }

  mayRun(id: string): boolean {
    const entry = this.entries.get(id)
    return entry?.live === true && this.stillAgreed(entry)
  }

  private async agree(token: string, { id, agreement }: Review): Promise<InstallResult> {
    this.reviews.delete(token)
    const { plugin, dir } = this.installed(id)
    if (!plugin || contentHash(dir, plugin.manifest) !== agreement.hash) throw new Error(CHANGED_AGAIN)
    const wasOn = this.isOn(id)
    this.state.set(id, { agreed: agreement })
    const fresh = this.adopt(id, dir)
    if (wasOn) await this.load(fresh, 'install')
    else this.changed()
    if (fresh.held) throw new Error(CHANGED_AGAIN)
    const failed = wasOn && !this.isOn(id)
    return {
      id,
      name: this.nameOf(id),
      version: agreement.version,
      updated: false,
      previousVersion: null,
      ok: !failed,
      ...(failed ? { error: fresh.check?.error } : {})
    }
  }

  private agreeToInstalled(): void {
    const agreed = new Map<string, PluginAgreement>()
    for (const { id, dir, plugin } of this.entries.values()) {
      if (!plugin) continue
      try {
        agreed.set(id, agreementTo(dir, plugin.manifest))
      } catch (e) {
        console.error(`The files of the plug-in ${id} cannot be read`, e)
      }
    }
    this.state.requireAgreement(agreed)
  }

  private isAgreed(entry: Entry): boolean {
    if (this.state.developerMode || !this.state.agreementRequired) return true
    const agreed = this.state.get(entry.id)?.agreed
    if (!agreed || !entry.plugin) return false
    try {
      return contentHash(entry.dir, entry.plugin.manifest) === agreed.hash
    } catch {
      return false
    }
  }

  private stillAgreed(entry: Entry): boolean {
    if (this.isAgreed(entry)) return true
    this.hold(entry)
    return false
  }

  private hold(entry: Entry): void {
    this.deactivate(entry)
    entry.held = true
    entry.pendingCause = null
    this.state.doneLoading(entry.id)
    this.addNotice(entry.id, this.nameOf(entry.id), HELD)
    this.changed()
  }

  // --- checking and turning off ---

  /** Checks a plug-in and starts it once what it requires is live; until then it waits. Starts the plug-ins that waited for it. */
  private async load(entry: Entry, cause: AppReadyEvent['reason']): Promise<boolean> {
    if (entry.held) {
      this.hold(entry)
      return false
    }
    entry.pendingCause = null
    const cycle = this.cycleOf(entry)
    if (cycle) {
      this.failCycle(cycle)
      return false
    }
    if (this.unmet(entry).length) {
      this.wait(entry, cause)
      return false
    }
    const check = await this.verify(entry)
    if (entry.held) {
      this.changed()
      return false
    }
    if (!check.ok) {
      this.turnOff(entry, check)
      return false
    }
    if (this.unmet(entry).length) {
      this.wait(entry, cause, check)
      return false
    }
    this.activate(entry, check, cause)
    await this.resume()
    return true
  }

  private wait(entry: Entry, cause: AppReadyEvent['reason'], check?: PluginCheck): void {
    entry.pendingCause = cause
    if (check) {
      entry.check = check
      this.state.set(entry.id, { check })
      this.state.doneLoading(entry.id)
    }
    this.changed()
  }

  /** Starts the plug-ins that are on and waited for something that is live now, one after the other. */
  private async resume(): Promise<void> {
    for (;;) {
      const next = [...this.entries.values()].find((e) => e.pendingCause && e.plugin && this.isOn(e.id) && !e.live && !e.checking && this.unmet(e).length === 0)
      if (!next) return
      await this.load(next, next.pendingCause!)
    }
  }

  private async verify(entry: Entry): Promise<PluginCheck> {
    const plugin = entry.plugin
    if (!plugin) return this.problemCheck(entry)
    this.deactivate(entry)
    entry.checking = true
    entry.strikes = 0
    this.state.markLoading(entry.id)
    this.changed()
    let check: PluginCheck
    try {
      check = await runPluginChecks(plugin, { runtime: this.o.runtime, mayStart: () => this.stillAgreed(entry), ...this.timing.checks })
    } catch (e) {
      check = { at: Date.now(), ok: false, steps: [{ name: 'core', ok: false, error: `The check itself failed: ${reason(e)}`, ms: 0 }], error: `The check itself failed: ${reason(e)}` }
    }
    entry.checking = false
    return check
  }

  private activate(entry: Entry, check: PluginCheck, cause: AppReadyEvent['reason']): void {
    const manifest = entry.plugin!.manifest
    entry.check = check
    entry.live = true
    entry.activatedAt = Date.now()
    this.state.set(entry.id, { enabled: true, check })
    if (manifest.main && !manifest.methods.length) {
      entry.process = this.spawn(entry.plugin!)
      if (manifest.keepAlive) entry.process.ensureStarted()
    }
    if (manifest.ui) {
      entry.awaitingWindow = true
      if (this.windowSeen) this.armWindowTimer(entry)
    } else {
      this.state.doneLoading(entry.id)
    }
    announceTo(this.hooks, entry.id, 'app.ready', { reason: cause })
    this.changed()
  }

  private spawn(plugin: InstalledPlugin): PluginProcess {
    const { id, keepAlive } = plugin.manifest
    const entry = this.entries.get(id)!
    const host = hostHandler(id, {
      handlers: this.o.handlers,
      settings: this.settings,
      mediaDir: this.o.mediaDir,
      mcp: this.o.mcpEndpoint,
      changed: () => this.o.emit('data:changed'),
      callPlugin: (from, target, name, args) => this.callBetween(from, target, name, args)
    })
    return new PluginProcess(plugin, {
      runtime: this.o.runtime,
      timeoutMs: this.timing.requestMs,
      ...(keepAlive ? { idleMs: 0 } : {}),
      env: { BRAINSPACE_PLUGIN_ID: id, BRAINSPACE_PLUGIN_DATA: this.settings.dir(id), BRAINSPACE_MEDIA_DIR: this.o.mediaDir },
      onHost: host,
      mayStart: () => this.stillAgreed(entry),
      onEvent: (name, payload) => this.o.emit(PLUGIN_EVENTS.message, { id, name, payload }),
      onEnded: (message) => this.strike(entry, message)
    })
  }

  /** Stops what runs of a plug-in and takes it out of the app's hooks; the user's switch is not touched. */
  private deactivate(entry: Entry): void {
    this.clearWindowTimer(entry)
    entry.process?.stop()
    entry.process = null
    entry.live = false
    entry.awaitingWindow = false
    for (const dependent of this.dependentsOf(entry.id)) {
      if (!dependent.live) continue
      dependent.pendingCause = 'reload'
      this.deactivate(dependent)
      this.state.doneLoading(dependent.id)
    }
  }

  private keepOff(entry: Entry, check: PluginCheck): void {
    entry.check = check
    this.state.set(entry.id, { check })
    this.state.doneLoading(entry.id)
    this.changed()
  }

  private turnOff(entry: Entry, check: PluginCheck, announce = true): void {
    this.deactivate(entry)
    entry.checking = false
    entry.check = check
    this.state.set(entry.id, { enabled: false, check })
    this.state.doneLoading(entry.id)
    if (announce) this.addNotice(entry.id, entry.plugin?.manifest.name ?? entry.id, check.error ?? 'It failed its checks')
    this.changed()
  }

  private strike(entry: Entry | undefined, message: string): void {
    if (!entry?.live) return
    entry.runtimeErrors = [...entry.runtimeErrors, message].slice(-RUNTIME_ERRORS_KEPT)
    entry.strikes++
    if (entry.strikes >= STRIKES_TO_TURN_OFF) {
      const error = `It was turned off after causing problems again and again. The last one: ${message}`
      return this.turnOff(entry, { at: Date.now(), ok: false, steps: entry.check?.steps ?? [], error })
    }
    this.changed()
  }

  private relieve(entry: Entry | undefined): void {
    if (entry && entry.strikes > 0) entry.strikes--
  }

  private armWindowTimers(): void {
    for (const entry of this.entries.values()) if (entry.awaitingWindow && !entry.windowTimer) this.armWindowTimer(entry)
  }

  private armWindowTimer(entry: Entry): void {
    this.clearWindowTimer(entry)
    if ([...this.requirementsOf(entry)].some((required) => required.awaitingWindow)) return
    entry.windowTimer = setTimeout(() => this.reportUi(entry.id, false, 'the window did not confirm that it loaded the plug-in'), this.timing.windowMs)
    entry.windowTimer.unref?.()
  }

  private clearWindowTimer(entry: Entry): void {
    if (entry.windowTimer) clearTimeout(entry.windowTimer)
    entry.windowTimer = null
  }

  // --- finding ---

  private newEntry(id: string, dir: string): Entry {
    return { id, dir, plugin: null, problem: null, process: null, live: false, checking: false, awaitingWindow: false, activatedAt: 0, windowTimer: null, strikes: 0, runtimeErrors: [], check: this.state.get(id)?.check ?? null, signature: 'gone', seen: null, pendingCause: null, held: false }
  }

  /** (Re)reads a plug-in's folder into an entry, replacing the one there. */
  private adopt(id: string, dir: string): Entry {
    const old = this.entries.get(id)
    if (old) this.deactivate(old)
    const entry = this.newEntry(id, dir)
    if (old) {
      entry.runtimeErrors = old.runtimeErrors
      entry.check = old.check
    }
    try {
      const manifest = readManifest(dir)
      if (manifest.id !== id) throw new Error(`The folder is named ${id}, but the plug-in’s id is ${manifest.id}`)
      const tooOld = this.tooOld(manifest)
      if (tooOld) throw new Error(tooOld)
      entry.plugin = { manifest, dir }
    } catch (e) {
      entry.problem = reason(e)
    }
    entry.signature = signatureOf(dir, watchedManifest(entry))
    entry.held = !!entry.plugin && !this.isAgreed(entry)
    if (old?.held && !entry.held) this.noticeList.delete(id)
    this.entries.set(id, entry)
    return entry
  }

  private scan(): void {
    if (this.scanned) return
    this.scanned = true
    if (!existsSync(this.o.pluginsDir)) return
    for (const folder of readdirSync(this.o.pluginsDir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (!folder.isDirectory() || folder.name.startsWith('.')) continue
      const entry = this.adopt(folder.name, join(this.o.pluginsDir, folder.name))
      if (entry.problem) {
        entry.check = this.problemCheck(entry)
        this.addNotice(entry.id, entry.id, entry.problem)
      }
    }
  }

  private turnOffInterrupted(): void {
    for (const id of this.state.interrupted) {
      const entry = this.entries.get(id)
      if (!entry) {
        this.state.doneLoading(id)
        continue
      }
      this.turnOff(entry, { at: Date.now(), ok: false, steps: entry.check?.steps ?? [], error: 'The app crashed while this plug-in was loading' })
    }
  }

  private problemCheck(entry: Entry): PluginCheck {
    const error = entry.problem ?? 'The plug-in cannot be read'
    return { at: Date.now(), ok: false, steps: [{ name: 'manifest', ok: false, error, ms: 0 }], error }
  }

  private isOn(id: string): boolean {
    return this.state.get(id)?.enabled ?? true
  }

  private installed(id: string): Entry {
    const entry = this.entries.get(id)
    if (!entry) throw new Error(`The plug-in ${id} is not installed`)
    return entry
  }

  private running(id: string): Entry {
    const entry = this.installed(id)
    if (!entry.live || !entry.plugin) {
      const name = entry.plugin?.manifest.name ?? id
      if (entry.held && this.isOn(id)) throw new Error(`${name} is not running. ${HELD}`)
      const waiting = this.waitingReason(entry)
      if (waiting) throw new Error(`${name} is not running. ${waiting}`)
      throw new Error(this.isOn(id) && !entry.check?.ok ? `${name} is still being checked` : `${name} is turned off`)
    }
    return entry
  }

  private targets(): HookTarget[] {
    const targets: HookTarget[] = []
    for (const entry of this.entries.values()) {
      const process = entry.process
      if (!entry.live || !process || !entry.plugin) continue
      const { manifest } = entry.plugin
      targets.push({ id: manifest.id, name: manifest.name, manifest, call: (point, args, timeoutMs) => process.call(point, args, { timeoutMs }) })
    }
    return targets
  }

  // --- what plug-ins need of each other ---

  private unmet(entry: Entry): string[] {
    return (entry.plugin?.manifest.requires ?? []).filter((id) => !this.entries.get(id)?.live)
  }

  private dependentsOf(id: string): Entry[] {
    return [...this.entries.values()].filter((e) => e.plugin?.manifest.requires.includes(id))
  }

  /** On, not running, and not for want of a check: it waits for what it requires. */
  private isWaiting(entry: Entry): boolean {
    return !!entry.plugin && this.isOn(entry.id) && !entry.held && !entry.live && !entry.checking && this.unmet(entry).length > 0
  }

  private nameOf(id: string): string {
    return this.entries.get(id)?.plugin?.manifest.name ?? id
  }

  private waitingReason(entry: Entry): string | null {
    if (!this.isWaiting(entry)) return null
    return this.unmet(entry)
      .map((id) => `Needs ${this.nameOf(id)}, which ${this.whyNotLive(id)}`)
      .join('; ')
  }

  private whyNotLive(id: string): string {
    const entry = this.entries.get(id)
    if (!entry) return 'is not installed'
    if (!entry.plugin || !this.isOn(id)) return entry.check && !entry.check.ok ? 'failed its checks' : 'is off'
    if (entry.held) return 'waits for your agreement'
    return this.isWaiting(entry) ? 'is waiting for what it needs' : 'is still loading'
  }

  private requirementsOf(entry: Entry): Set<Entry> {
    const seen = new Set<Entry>()
    const queue = [entry]
    for (let next = queue.pop(); next; next = queue.pop()) {
      for (const id of next.plugin?.manifest.requires ?? []) {
        const required = this.entries.get(id)
        if (required?.plugin && !required.held && this.isOn(id) && !seen.has(required)) {
          seen.add(required)
          queue.push(required)
        }
      }
    }
    return seen
  }

  private requiredFirst(): Entry[] {
    return [...this.entries.values()].sort((a, b) => this.requirementsOf(a).size - this.requirementsOf(b).size)
  }

  /** The plug-ins that need each other, with this one among them, or null. Only plug-ins that are on count. */
  private cycleOf(entry: Entry): Entry[] | null {
    const forward = this.requirementsOf(entry)
    if (!forward.has(entry)) return null
    return [...forward].filter((member) => this.requirementsOf(member).has(entry))
  }

  private cycleCheck(cycle: Entry[], after = ''): PluginCheck {
    const names = cycle.map((e) => this.nameOf(e.id)).sort()
    const error = `These plug-ins need each other: ${names.join(', ')}${after}`
    return { at: Date.now(), ok: false, steps: [{ name: 'manifest', ok: false, error, ms: 0 }], error }
  }

  private failCycle(cycle: Entry[]): void {
    const check = this.cycleCheck(cycle, '. They are switched off and stay off, also after a restart, even one you switched on yourself, until you switch one on again once they no longer need each other')
    for (const member of cycle) if (this.isOn(member.id)) this.turnOff(member, check)
  }

  // --- installing ---

  private refused(error: string): InstallResult {
    return { id: '', name: '', version: '', updated: false, previousVersion: null, ok: false, error }
  }

  private unpack(source: string | Uint8Array): StagedPlugin {
    if (typeof source !== 'string') return stageArchive(source, this.stagingDir)
    return statSync(source).isDirectory() ? stageFolder(source, this.stagingDir) : stageArchive(readFileSync(source), this.stagingDir)
  }

  private previewOf(token: string, manifest: PluginManifest): InstallPreview {
    const entry = this.entries.get(manifest.id)
    const current = entry?.held ? this.state.get(manifest.id)?.agreed : entry?.plugin?.manifest
    const before: Permission[] = current?.permissions ?? []
    return {
      token,
      id: manifest.id,
      name: manifest.name,
      version: manifest.version,
      author: manifest.author,
      description: manifest.description,
      permissions: manifest.permissions,
      extends: manifest.extends,
      hasBackend: !!manifest.main,
      hasUi: !!manifest.ui,
      installed: current ? { version: current.version, permissions: before } : null,
      newPermissions: manifest.permissions.filter((p) => !before.includes(p))
    }
  }

  private clearStagingDir(): void {
    if (!existsSync(this.stagingDir)) return
    const kept = new Set([...this.staged.values()].map((s) => s.plugin.dir))
    for (const name of readdirSync(this.stagingDir)) {
      const dir = join(this.stagingDir, name)
      if (name.startsWith('.staging-') && !kept.has(dir)) rmSync(dir, { recursive: true, force: true })
    }
  }

  private async readAppVersion(): Promise<string | null> {
    try {
      return (await this.o.appVersion?.()) ?? null
    } catch {
      return null
    }
  }

  private tooOld(manifest: PluginManifest): string | null {
    if (!appTooOld(manifest.minAppVersion, this.appVersion)) return null
    return `${manifest.name} needs BrainSpace ${manifest.minAppVersion} or newer, and this is ${this.appVersion}. Update BrainSpace to use it.`
  }

  private async put(staged: StagedPlugin): Promise<InstallResult> {
    const { manifest } = staged
    const id = manifest.id
    this.appVersion = await this.readAppVersion()
    const tooOld = this.tooOld(manifest)
    if (tooOld) {
      rmSync(staged.dir, { recursive: true, force: true })
      throw new Error(tooOld)
    }
    const agreed = agreementTo(staged.dir, manifest)
    const target = join(this.o.pluginsDir, id)
    const result = (ok: boolean, previous: string | null, error?: string): InstallResult => ({
      id,
      name: manifest.name,
      version: manifest.version,
      updated: previous !== null,
      previousVersion: previous,
      ok,
      ...(error ? { error } : {})
    })

    const before = this.entries.get(id)
    const previousVersion = before?.plugin?.manifest.version ?? (existsSync(target) ? '' : null)
    const previousState = this.state.get(id) ? { ...this.state.get(id)! } : null
    let backup: string | null = null
    try {
      mkdirSync(this.o.pluginsDir, { recursive: true })
      if (before) this.deactivate(before)
      if (existsSync(target)) {
        backup = join(this.backupDir, `${id}-${Date.now()}`)
        mkdirSync(this.backupDir, { recursive: true })
        moveDir(target, backup)
      }
      moveDir(staged.dir, target)
    } catch (e) {
      rmSync(staged.dir, { recursive: true, force: true })
      if (backup && !existsSync(target)) moveDir(backup, target)
      if (before) this.adopt(id, target)
      return result(false, previousVersion, `The plug-in could not be put in place: ${reason(e)}`)
    }

    const userOff = switchedOffByUser(previousState)
    this.state.set(id, { enabled: !userOff, check: null, switchedOff: userOff, agreed })
    const entry = this.adopt(id, target)
    entry.runtimeErrors = []
    const cycle = this.cycleOf(entry)
    const check = cycle ? this.cycleCheck(cycle) : await this.verify(entry)
    if (check.ok) {
      this.dismissNotice(id)
      if (userOff) this.keepOff(entry, check)
      else if (this.unmet(entry).length) this.wait(entry, 'install', check)
      else {
        this.activate(entry, check, 'install')
        await this.resume()
      }
      if (backup) rmSync(backup, { recursive: true, force: true })
      return result(true, previousVersion)
    }
    if (!backup) {
      this.turnOff(entry, check)
      if (cycle) this.failCycle(cycle)
      return result(false, previousVersion, check.error)
    }

    const error = check.error ?? 'It failed its checks'
    rmSync(target, { recursive: true, force: true })
    moveDir(backup, target)
    if (previousState) this.state.set(id, { agreed: undefined, ...previousState })
    else this.state.forget(id)
    const restored = this.adopt(id, target)
    if (previousState?.enabled !== false) await this.load(restored, 'reload')
    const oldVersion = previousVersion ? ` Version ${previousVersion} is still installed.` : ''
    this.addNotice(id, manifest.name, `The update to ${manifest.version} failed its checks and was not installed.${oldVersion} ${error}`)
    this.changed()
    return result(false, previousVersion, error)
  }

  // --- telling ---

  private addNotice(id: string, name: string, why: string): void {
    const notice: PluginNotice = { id, name, reason: why, at: Date.now() }
    this.noticeList.set(id, notice)
    this.o.emit(PLUGIN_EVENTS.notice, notice)
  }

  private changed(): void {
    this.o.emit(PLUGIN_EVENTS.changed)
  }

  private info(entry: Entry): PluginInfo {
    const m = entry.plugin?.manifest
    const enabled = this.isOn(entry.id) && !entry.problem
    const waiting = this.isWaiting(entry)
    const status: PluginStatus = entry.checking || entry.awaitingWindow ? 'checking' : entry.live ? 'ok' : entry.held && enabled ? 'unconfirmed' : waiting ? 'waiting' : !enabled ? (entry.check && !entry.check.ok ? 'failed' : 'disabled') : 'checking'
    return {
      id: entry.id,
      name: m?.name ?? entry.id,
      version: m?.version ?? '',
      author: m?.author ?? '',
      description: m?.description ?? entry.problem ?? '',
      icon: m?.icon ? iconAddress(join(entry.dir, m.icon)) : null,
      extends: m?.extends ?? [],
      permissions: m?.permissions ?? [],
      enabled,
      status,
      check: entry.check,
      runtimeErrors: entry.runtimeErrors,
      mcpTools: m?.mcpTools.map((t) => t.name) ?? [],
      importFormats: m?.importFormats ?? [],
      exportFormats: m?.exportFormats ?? [],
      menuItems: m?.menuItems.map((item) => ({ id: item.id, label: item.label, shortcut: item.shortcut ?? null })) ?? [],
      themes: m?.themes.map((t) => ({ id: t.id, label: t.label })) ?? [],
      spaceBackgrounds: m?.spaceBackgrounds.map((b) => ({ id: b.id, label: b.label })) ?? [],
      cardTypes: m?.cardTypes ?? [],
      syncTargets: m?.syncTargets ?? [],
      graphViews: m?.graphViews ?? [],
      statsBlocks: m?.statsBlocks ?? [],
      hasUi: !!m?.ui,
      hasBackend: !!m?.main,
      requires: m?.requires ?? [],
      exports: m?.exports ?? [],
      waitingFor: waiting ? this.unmet(entry) : [],
      waitingReason: this.waitingReason(entry),
      neededBy: this.dependentsOf(entry.id).map((e) => e.id).sort()
    }
  }

  private exclusive<T>(work: () => T | Promise<T>): Promise<T> {
    this.busy++
    const run = this.queue.then(work, work)
    this.queue = run.catch(() => {})
    return run.finally(() => this.busy--)
  }
}
