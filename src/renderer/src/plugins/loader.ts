import * as React from 'react'
import * as ReactDOM from 'react-dom'
import * as ReactDOMClient from 'react-dom/client'
import * as jsxRuntime from 'react/jsx-runtime'
import type { PluginInfo, PluginUiSource } from '../../../shared/plugins'
import type { PluginModule, PluginRegistrations, PluginUiApi } from '../../../shared/pluginUi'
import { errorMessage } from '../util'
import { refreshPluginInfos } from './info'
import { registrationsFor, registry } from './registry'
import { services } from './services'
import { hasReportedFailure } from './report'

export const LOAD_TIMEOUT_MS = 10_000

declare global {
  interface Window {
    __brainspaceHost?: { react: typeof React; jsxRuntime: typeof jsxRuntime; reactDom: typeof ReactDOM & typeof ReactDOMClient }
    BrainSpacePlugin?: unknown
  }
}

/** How a plug-in's files get into the page, given their text; replaced in tests. */
export interface LoaderEnv {
  loadStyles(css: string, pluginId: string): void
  loadScript(code: string, pluginId: string): Promise<void>
  remove(pluginId: string): void
}

const withTimeout = <T>(work: Promise<T>, what: string, ms = LOAD_TIMEOUT_MS): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${what} took longer than ${ms / 1000} seconds`)), ms)
    work.then(
      (value) => (clearTimeout(timer), resolve(value)),
      (error: unknown) => (clearTimeout(timer), reject(error instanceof Error ? error : new Error(errorMessage(error))))
    )
  })

export const domEnv: LoaderEnv = {
  loadStyles: (css, pluginId) => {
    const style = document.createElement('style')
    style.textContent = css
    style.dataset.plugin = pluginId
    document.head.append(style)
  },
  // a blob: URL, so that the window's content security policy names no port (src/renderer/index.html)
  loadScript: (code, pluginId) => {
    const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))
    return withTimeout(
      new Promise<void>((resolve, reject) => {
        const script = document.createElement('script')
        script.src = url
        script.dataset.plugin = pluginId
        let thrown: string | null = null
        // scripts run one at a time, so an error while this one runs is its own
        const onError = (e: ErrorEvent): void => {
          thrown = e.message || 'unknown error'
        }
        window.addEventListener('error', onError)
        const done = (error?: Error): void => {
          window.removeEventListener('error', onError)
          if (error) reject(error)
          else resolve()
        }
        script.onload = () => done(thrown === null ? undefined : new Error(`The plug-in’s module threw while loading: ${thrown}`))
        script.onerror = () => done(new Error('The plug-in’s module could not be loaded'))
        document.head.append(script)
      }),
      'Loading the plug-in’s module'
    )
      .catch((e) => {
        document.querySelectorAll(`script[data-plugin="${pluginId}"]`).forEach((el) => el.remove())
        throw e
      })
      .finally(() => URL.revokeObjectURL(url))
  },
  remove: (pluginId) => document.querySelectorAll(`[data-plugin="${pluginId}"]`).forEach((el) => el.remove())
}

interface Entry {
  key: string
  requires: string[]
  /** The result was told to the main process. */
  reported: boolean
  dispose: (() => void)[]
  /** `activate` has finished; `exports` is what it returned. */
  activated: boolean
  exports: unknown
  failed: boolean
  module: PluginModule | null
  disposed: boolean
}

interface Waiter {
  resolve: (exports: unknown) => void
  reject: (error: Error) => void
}

const keyOf = (s: PluginUiSource): string => [s.version, s.revision, s.module, s.styles ?? '', s.extends.join(), s.requires.join()].join('|')

/** The sources with every plug-in after the ones it requires. */
function inLoadOrder(sources: readonly PluginUiSource[]): PluginUiSource[] {
  const byId = new Map(sources.map((s) => [s.id, s]))
  const ordered: PluginUiSource[] = []
  const seen = new Set<string>()
  const visit = (source: PluginUiSource): void => {
    if (seen.has(source.id)) return
    seen.add(source.id)
    for (const id of source.requires) {
      const required = byId.get(id)
      if (required) visit(required)
    }
    ordered.push(source)
  }
  sources.forEach(visit)
  return ordered
}

function whileLive(entry: Entry, register: PluginRegistrations): PluginRegistrations {
  const guarded = Object.entries(register).map(([kind, add]) => [
    kind,
    (value: never) => {
      if (!entry.disposed) (add as (value: never) => void)(value)
    }
  ])
  return Object.fromEntries(guarded) as PluginRegistrations
}

function deactivateInBackground(id: string, module: PluginModule | null): void {
  if (!module?.deactivate) return
  withTimeout(Promise.resolve().then(() => module.deactivate?.()), 'deactivate of the plug-in').catch((e) => console.error(`Plug-in ${id}: deactivate failed`, e))
}

function teardown(id: string, entry: Entry): void {
  if (entry.disposed) return
  entry.disposed = true
  for (const dispose of entry.dispose) dispose()
  entry.dispose = []
  deactivateInBackground(id, entry.module)
}

/** The plug-in's window module as `activate` gets it. */
function createApi(source: PluginUiSource, entry: Entry, require: PluginUiApi['require'], declared: { menuItemIds: readonly string[]; cardTypeIds: readonly string[]; statsBlockIds: readonly string[]; graphViewIds: readonly string[] }): PluginUiApi {
  const { id } = source
  const fileBase = async (): Promise<string> => `${await window.api.mediaBase()}/plugin/${encodeURIComponent(id)}`
  entry.dispose.push(() => services.removePlugin(id))
  return {
    id,
    version: source.version,
    call: (name, ...args) => window.api.pluginCall(id, name, args) as Promise<never>,
    on: (event, handler) => {
      if (entry.disposed) return () => {}
      const off = window.api.onPluginMessage((message) => {
        if (message.id !== id || message.name !== event) return
        try {
          handler(message.payload)
        } catch (e) {
          console.error(`Plug-in ${id}: handler of “${event}” threw`, e)
        }
      })
      entry.dispose.push(off)
      return off
    },
    app: window.api,
    settings: {
      all: () => window.api.pluginSettings(id),
      set: (key, value) => window.api.pluginSetSetting(id, key, value)
    },
    fileUrl: async (name) => `${await fileBase()}/files/${encodeURIComponent(name)}`,
    uploadUrl: async () => `${await fileBase()}/upload`,
    register: whileLive(entry, registrationsFor(id, source.extends, registry, declared.menuItemIds, declared.cardTypeIds, declared.statsBlockIds, declared.graphViewIds)),
    services: services.forPlugin(id, source.extends, () => !entry.disposed),
    require
  }
}

/**
 * Loads the window modules of the plug-ins the main process names, one at a time (a module sets the global
 * `BrainSpacePlugin`, which is read right after it ran), and unloads those that are gone or changed. Each load ends
 * with a report to the main process, which turns a plug-in that failed off.
 */
export class PluginLoader {
  private entries = new Map<string, Entry>()
  private queue: Promise<void> = Promise.resolve()
  /** Plug-ins whose current "checking" state was already answered with a reload. */
  private rechecked = new Set<string>()
  private waiters = new Map<string, Waiter[]>()
  private infos: readonly PluginInfo[] = []

  constructor(private env: LoaderEnv = domEnv) {}

  /** Makes what is loaded match `sources`; calls queue up and run in order. */
  sync(sources: readonly PluginUiSource[], infos: readonly PluginInfo[]): Promise<void> {
    const run = this.queue.then(() => this.apply(sources, infos))
    this.queue = run.catch(() => {})
    return run
  }

  loaded(): string[] {
    return [...this.entries.keys()]
  }

  private async apply(sources: readonly PluginUiSource[], infos: readonly PluginInfo[]): Promise<void> {
    const wanted = new Map(sources.map((s) => [s.id, s]))
    this.infos = infos
    for (const info of infos) {
      if (info.status !== 'checking') this.rechecked.delete(info.id)
    }
    const checking = new Set(infos.filter((i) => i.status === 'checking').map((i) => i.id))
    for (const [id, entry] of [...this.entries]) {
      if (this.entries.get(id) !== entry) continue
      const source = wanted.get(id)
      // a plug-in that is checked again reports again; once per check
      const again = checking.has(id) && !this.rechecked.has(id) && entry.reported
      if (!source || keyOf(source) !== entry.key || again) this.unload(id)
    }
    for (const id of checking) this.rechecked.add(id)
    for (const source of inLoadOrder(sources)) {
      if (!this.entries.has(source.id)) await this.load(source)
    }
  }

  /** Unloads a plug-in and those that require it, which activate again against what it gives afresh. */
  unload(pluginId: string): void {
    const entry = this.entries.get(pluginId)
    if (entry) teardown(pluginId, entry)
    this.entries.delete(pluginId)
    registry.removePlugin(pluginId)
    this.env.remove(pluginId)
    for (const [id, other] of [...this.entries]) if (other.requires.includes(pluginId)) this.unload(id)
  }

  private require(from: PluginUiSource, id: string): Promise<unknown> {
    if (!from.requires.includes(id)) return Promise.reject(new Error(`${from.id} did not list ${id} in requires`))
    const required = this.entries.get(id)
    if (required?.activated) return Promise.resolve(required.exports)
    if (!required && this.infos.some((i) => i.id === id && !i.hasUi)) return Promise.reject(new Error(`${id} has no window module`))
    const ready = new Promise<unknown>((resolve, reject) => this.waiters.set(id, [...(this.waiters.get(id) ?? []), { resolve, reject }]))
    return withTimeout(ready, `Waiting for the plug-in ${id} to be ready`)
  }

  private settle(id: string, outcome: { exports: unknown } | { error: Error }): void {
    for (const waiter of this.waiters.get(id) ?? []) {
      if ('error' in outcome) waiter.reject(outcome.error)
      else waiter.resolve(outcome.exports)
    }
    this.waiters.delete(id)
  }

  private declaredIdsOf(pluginId: string): { menuItemIds: string[]; cardTypeIds: string[]; statsBlockIds: string[]; graphViewIds: string[] } {
    const info = this.infos.find((i) => i.id === pluginId)
    return {
      menuItemIds: info?.menuItems.map((item) => item.id) ?? [],
      cardTypeIds: info?.cardTypes.map((type) => type.id) ?? [],
      statsBlockIds: info?.statsBlocks.map((block) => block.id) ?? [],
      graphViewIds: info?.graphViews.map((view) => view.id) ?? []
    }
  }

  private async load(source: PluginUiSource): Promise<void> {
    const { id } = source
    const failedRequirement = source.requires.find((required) => this.entries.get(required)?.failed)
    if (failedRequirement) {
      console.error(`Plug-in ${id} was not loaded: the plug-in ${failedRequirement} it requires failed to load`)
      return
    }
    const entry: Entry = { key: keyOf(source), requires: source.requires, reported: false, dispose: [], activated: false, exports: undefined, failed: false, module: null, disposed: false }
    this.entries.set(id, entry)
    let failure: string | null = null
    try {
      if (source.styles) this.env.loadStyles(await window.api.pluginUiFile(id, source.styles), id)
      const code = await window.api.pluginUiFile(id, source.module)
      window.BrainSpacePlugin = undefined
      await this.env.loadScript(code, id)
      const module = window.BrainSpacePlugin as PluginModule | undefined
      window.BrainSpacePlugin = undefined
      if (!module || typeof module.activate !== 'function') throw new Error('The plug-in’s module does not define BrainSpacePlugin.activate')
      registry.markLoaded(id)
      entry.module = module
      entry.exports = await withTimeout(Promise.resolve().then(() => module.activate(createApi(source, entry, (required) => this.require(source, required), this.declaredIdsOf(id)))), 'activate of the plug-in')
      entry.activated = true
      this.settle(id, { exports: entry.exports })
    } catch (e) {
      failure = errorMessage(e)
    }
    if (failure !== null) {
      entry.failed = true
      this.settle(id, { error: new Error(`The plug-in ${id} failed to load: ${failure}`) })
      teardown(id, entry)
      registry.removePlugin(id)
      this.env.remove(id)
    }
    // a part that already failed told the main process itself
    if (failure !== null || !hasReportedFailure(id)) {
      await window.api.pluginUiReport(id, failure === null, failure).catch((e) => console.error('Reporting the plug-in failed', e))
    }
    entry.reported = true
  }
}

export const pluginLoader = new PluginLoader()

/** Gives plug-in modules React, then keeps the loaded plug-ins in step with what the main process lists. */
export function startPluginLoader(loader: PluginLoader = pluginLoader): () => void {
  window.__brainspaceHost = { react: React, jsxRuntime, reactDom: { ...ReactDOM, ...ReactDOMClient } }
  let latest = 0
  let stopped = false
  const refresh = async (): Promise<void> => {
    const mine = ++latest
    const [sources, infos] = await Promise.all([window.api.pluginUiSources(), refreshPluginInfos()])
    if (mine === latest && !stopped) await loader.sync(sources, infos)
  }
  const failed = (e: unknown): void => console.error('Loading the plug-ins failed', e)
  void refresh().catch(failed)
  const off = window.api.onPluginsChanged(() => void refresh().catch(failed))
  return () => {
    stopped = true
    off()
  }
}
