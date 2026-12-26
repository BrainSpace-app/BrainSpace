import { asPlugin } from './pluginEvents'
import type { Handlers } from './serviceHandlers'
import type { PluginSettings } from './pluginStore'
import { CARD_TYPE_SETTING } from '../shared/cardTypes'
import { NOTE_EXTENSION } from '../shared/notes'

// What a plug-in's script can ask of the app, over its `host` messages (src/shared/pluginBackend.ts). The allowlist
// limits what the script can ask the APP for. It is not a sandbox: the script is an ordinary process with the user's
// rights (files, network, programs). No Electrobun import.

/** The channels of the app's API a plug-in's script may call. */
export const ALLOWED =
  /^(decks:(list|recent|create|rename|move|setLook|getOptions|setOptions|delete|forget)|cards:(add|update|delete|suspend|reset|move|search|get|intervals|setVariants|addVariants)|study:(session|answer|undo)|stats:(get|heatmap)|undo:change|settings:get|notes:(read|tree|search|backlinks|write|createNote|createFolder))$/

/** The settings a plug-in's script may read. Unknown keys are never passed on: a new setting stays hidden until it is added here on purpose. */
export const PLUGIN_READABLE_SETTINGS: readonly string[] = [CARD_TYPE_SETTING]

function readableSettings(all: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(PLUGIN_READABLE_SETTINGS.filter((key) => Object.hasOwn(all, key)).map((key) => [key, all[key]]))
}

/** The most text a plug-in may write to a note in one call. */
export const PLUGIN_NOTE_BYTES = 2 * 1024 * 1024

/** The notes channels whose first argument is a path (of a note, or of the folder to work in). */
const NOTE_PATH_CHANNELS = new Set(['notes:read', 'notes:write', 'notes:backlinks', 'notes:createNote', 'notes:createFolder'])
const NOTE_WRITES = new Set(['notes:write', 'notes:createNote', 'notes:createFolder'])

/** What a plug-in may do to notes beyond what `Notes` already keeps (paths inside the folder): no hidden names, and a write is a `.md` note of limited size. */
function checkNotesCall(channel: string, args: unknown[]): void {
  if (!NOTE_PATH_CHANNELS.has(channel)) return
  const [path, text] = args
  if (typeof path !== 'string') throw new Error(`${channel} needs a path`)
  if (path.split('/').some((part) => part.startsWith('.'))) throw new Error('A plug-in may not reach hidden files or folders in the notes folder')
  if (channel !== 'notes:write') return
  if (!path.toLowerCase().endsWith(NOTE_EXTENSION)) throw new Error(`A plug-in may only write ${NOTE_EXTENSION} notes`)
  if (typeof text !== 'string') throw new Error('notes:write needs the text of the note')
  if (Buffer.byteLength(text, 'utf8') > PLUGIN_NOTE_BYTES) throw new Error('A note written by a plug-in may hold at most 2 MB of text')
}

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
  mcp: (id: string) => McpEndpoint | null | Promise<McpEndpoint | null>
  /** Tells the window that cards, decks or notes changed. */
  changed: () => void
  /** Runs an exported handler of a plug-in this one requires; `from` is the caller. */
  callPlugin: (from: string, target: string, name: string, args: unknown[]) => Promise<unknown>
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
        checkNotesCall(channel, rest)
        const result = await asPlugin(id, () => (handler as (...a: unknown[]) => unknown)(...rest))
        if (NOTE_WRITES.has(channel)) ctx.changed()
        return channel === 'settings:get' ? readableSettings(result as Record<string, unknown>) : result
      }
      case 'settings.all':
        return ctx.settings.allWithSecrets(id)
      case 'settings.set':
        await ctx.settings.setWithSecrets(id, String(args[0]), args[1])
        return null
      case 'paths':
        return { data: ctx.settings.dir(id), media: ctx.mediaDir }
      // the internal MCP server with the tools a plug-in's assistant gets, and a token of this plug-in's own
      case 'mcp':
        return ctx.mcp(id)
      case 'changed':
        ctx.changed()
        return null
      case 'plugin.call': {
        const [target, handler, ...rest] = args
        if (typeof target !== 'string' || typeof handler !== 'string') throw new Error('plugin.call needs a plug-in id and a handler name')
        return ctx.callPlugin(id, target, handler, rest)
      }
      default:
        throw new Error(`The app does not answer ${name}`)
    }
  }
}
