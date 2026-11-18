import type { Handlers } from './serviceHandlers'
import type { PluginSettings } from './pluginStore'

// What a plug-in's script can ask of the app, over its `host` messages (src/shared/pluginBackend.ts). A plug-in only gets
// the parts of the app's own API that read and change cards, studying and notes; never files, windows or other
// plug-ins. No Electrobun import.

/** The channels of the app's API a plug-in's script may call. */
const ALLOWED =
  /^(decks:(list|recent|create|rename|move|setLook|setDashboard|getOptions|setOptions|delete|forget)|cards:(add|update|delete|suspend|reset|move|search|get|intervals|setVariants|addVariants)|study:(session|answer|undo)|stats:(get|heatmap)|undo:change|settings:get|notes:(read|tree|search|backlinks))$/

export interface McpEndpoint {
  url: string
  token: string
}

export interface HostContext {
  /** The app's handlers: the window's own API, or on a scratch database while a plug-in is being checked. */
  handlers: () => Handlers
  settings: PluginSettings
  mediaDir: string
  /** Where the internal MCP server listens, for plug-ins that let an AI use BrainSpace's tools. */
  mcp: () => McpEndpoint | null | Promise<McpEndpoint | null>
  /** Tells the window that cards or decks changed. */
  changed: () => void
}

export type HostHandler = (name: string, args: unknown[]) => Promise<unknown>

export function hostHandler(id: string, ctx: HostContext): HostHandler {
  return async (name, args) => {
    switch (name) {
      case 'invoke': {
        const [channel, ...rest] = args
        if (typeof channel !== 'string' || !ALLOWED.test(channel)) throw new Error(`A plug-in may not call ${String(channel)}`)
        const handler = ctx.handlers()[channel]
        if (!handler) throw new Error(`The app does not have ${channel}`)
        return (handler as (...a: unknown[]) => unknown)(...rest)
      }
      case 'settings.all':
        return ctx.settings.all(id)
      case 'settings.set':
        ctx.settings.set(id, String(args[0]), args[1])
        return null
      case 'paths':
        return { data: ctx.settings.dir(id), media: ctx.mediaDir }
      case 'mcp':
        return ctx.mcp()
      case 'changed':
        ctx.changed()
        return null
      default:
        throw new Error(`The app does not answer ${name}`)
    }
  }
}
