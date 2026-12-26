import type { ExtensionPoint, PluginManifest } from '../shared/plugins'
import type { Hooks } from './hooks'
import { PluginTimeout } from './plugins'

// The hooks (hooks.ts) over plug-in processes. The manager (pluginManager.ts) runs it over every plug-in that is on and
// forgives their failures; the checks (pluginChecks.ts) run it over the one plug-in being checked, strictly, so that
// a failure is found instead of skipped.

export interface HookTarget {
  id: string
  name: string
  manifest: PluginManifest
  call(point: string, args: unknown[], timeoutMs: number): Promise<unknown>
}

export interface HookTimeouts {
  /** `notify` and `filter`: they sit in the path of a user's answer. */
  notify: number
  filter: number
  /** `provide` and `callPlugin`: they may call out to the internet. */
  provide: number
}

export const HOOK_TIMEOUTS: HookTimeouts = { notify: 2000, filter: 2000, provide: 120_000 }

export interface HookObserver {
  failed(target: HookTarget, message: string): void
  worked(target: HookTarget): void
}

export interface ProcessHooksOptions {
  /** A failure throws instead of being skipped. */
  strict: boolean
  timeouts?: Partial<HookTimeouts>
  observer?: HookObserver
}

type Asked = { ok: true; value: unknown } | { ok: false }

const reason = (e: unknown): string => (e instanceof Error ? e.message : String(e))

export class ProcessHooks implements Hooks {
  private readonly timeouts: HookTimeouts
  private readonly strict: boolean
  private readonly observer?: HookObserver

  constructor(
    private readonly targets: () => HookTarget[],
    { strict, timeouts, observer }: ProcessHooksOptions
  ) {
    this.timeouts = { ...HOOK_TIMEOUTS, ...timeouts }
    this.strict = strict
    this.observer = observer
  }

  private hooking(point: ExtensionPoint, timedOut?: Set<string>): HookTarget[] {
    return this.targets().filter((t) => t.manifest.extends.includes(point) && !timedOut?.has(t.id))
  }

  private fail(target: HookTarget, point: string, message: string): Asked {
    if (this.strict) throw new Error(`${target.name} (${point}): ${message}`)
    this.observer?.failed(target, `${point}: ${message}`)
    return { ok: false }
  }

  private async ask(target: HookTarget, point: ExtensionPoint, args: unknown[], timeoutMs: number, timedOut?: Set<string>): Promise<Asked> {
    try {
      return { ok: true, value: await target.call(point, args, timeoutMs) }
    } catch (e) {
      if (e instanceof PluginTimeout) timedOut?.add(target.id)
      return this.fail(target, point, reason(e))
    }
  }

  private async tell(targets: HookTarget[], point: ExtensionPoint, payload: unknown, timedOut?: Set<string>): Promise<void> {
    await Promise.all(
      targets.map(async (target) => {
        if ((await this.ask(target, point, [payload], this.timeouts.notify, timedOut)).ok) this.observer?.worked(target)
      })
    )
  }

  notify(point: ExtensionPoint, payload: unknown, except?: string, timedOut?: Set<string>): Promise<void> {
    return this.tell(this.hooking(point, timedOut).filter((t) => t.id !== except), point, payload, timedOut)
  }

  /** Like `notify`, to one plug-in only (when it hooks into `point`). */
  notifyOne(id: string, point: ExtensionPoint, payload: unknown): Promise<void> {
    return this.tell(this.hooking(point).filter((t) => t.id === id), point, payload)
  }

  async filter<T>(point: ExtensionPoint, value: T, accept: (answer: unknown, before: T) => T | null, timedOut?: Set<string>): Promise<T> {
    let current = value
    for (const target of this.hooking(point, timedOut)) {
      const answer = await this.ask(target, point, [current], this.timeouts.filter, timedOut)
      if (!answer.ok) continue
      if (answer.value === null || answer.value === undefined) {
        this.observer?.worked(target)
        continue
      }
      const accepted = accept(answer.value, current)
      if (accepted === null) {
        this.fail(target, point, 'it answered with something the app cannot use')
        continue
      }
      current = accepted
      this.observer?.worked(target)
    }
    return current
  }

  async provide(point: ExtensionPoint, ...args: unknown[]): Promise<unknown> {
    for (const target of this.hooking(point)) {
      const answer = await this.ask(target, point, args, this.timeouts.provide)
      if (!answer.ok || answer.value === null || answer.value === undefined) continue
      this.observer?.worked(target)
      return answer.value
    }
    return undefined
  }

  has(point: ExtensionPoint): boolean {
    return this.hooking(point).length > 0
  }

  ids(point: ExtensionPoint): string[] {
    return this.hooking(point).map((t) => t.id)
  }

  async callPlugin(id: string, point: ExtensionPoint, ...args: unknown[]): Promise<unknown> {
    const target = this.hooking(point).find((t) => t.id === id)
    if (!target) throw new Error(`The plug-in ${id} is not on or does not offer ${point}`)
    const answer = await target.call(point, args, this.timeouts.provide)
    this.observer?.worked(target)
    return answer
  }
}
