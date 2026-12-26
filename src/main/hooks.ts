import type { ExtensionPoint } from '../shared/plugins'

// How the app's own code asks plug-ins (src/main/pluginManager.ts) to take part: it tells them what happens, lets them
// adjust results, or asks which of them can do something. The core works the same without any (`NO_HOOKS`), and a
// plug-in that fails or is slow never changes what the core does: its answer is left out.

export interface Hooks {
  /**
   * Tells every plug-in that hooks into `point`, except `except` (a plug-in's id); waits for them (briefly), and goes on
   * whatever they answer.
   */
  notify(point: ExtensionPoint, payload: unknown, except?: string, timedOut?: Set<string>): Promise<void>
  /**
   * Gives `value` to the plug-ins that hook into `point`, one after the other, each getting what the one before made
   * of it. An answer that `accept` does not take is dropped, so a bad plug-in cannot hand the core nonsense.
   */
  filter<T>(point: ExtensionPoint, value: T, accept: (answer: unknown, before: T) => T | null, timedOut?: Set<string>): Promise<T>
  /** The first plug-in that hooks into `point` and answers `args`; undefined when none does. */
  provide(point: ExtensionPoint, ...args: unknown[]): Promise<unknown>
  /** Whether a plug-in offers `point`, to show or hide what depends on it. */
  has(point: ExtensionPoint): boolean
  /** The plug-ins that hook into `point`, with their formats and tools, for the core's menus. */
  ids(point: ExtensionPoint): string[]
  /** Calls one plug-in's own function by name (its import and export formats). */
  callPlugin(id: string, point: ExtensionPoint, ...args: unknown[]): Promise<unknown>
}

export const NO_HOOKS: Hooks = {
  notify: async () => {},
  filter: (_point, value) => Promise.resolve(value),
  provide: () => Promise.resolve(undefined),
  has: () => false,
  ids: () => [],
  callPlugin: (id) => Promise.reject(new Error(`There is no plug-in ${id}`))
}
