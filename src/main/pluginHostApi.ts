import { asPlugin } from './pluginEvents'
import type { PluginFetches } from './pluginFetch'
import type { Handlers } from './serviceHandlers'
import type { PluginSettings } from './pluginStore'
import { CARD_TYPE_SETTING } from '../shared/cardTypes'
import { NOTE_EXTENSION } from '../shared/notes'
import type { EnforcedPermission, Permission } from '../shared/plugins'

// What a plug-in's script can ask of the app, over its `host` messages (src/shared/pluginBackend.ts). The allowlist
// limits what the script can ask the APP for, and from api 2 each channel needs the permission its table names. It is
// not the sandbox (pluginSandbox.ts): a script outside that is an ordinary process with the user's rights (files,
// network, programs). No Electrobun import.

export const CHANNEL_PERMISSIONS = {
  'decks:list': 'cards.read',
  'decks:recent': 'cards.read',
  'decks:getOptions': 'cards.read',
  'decks:create': 'cards.write',
  'decks:rename': 'cards.write',
  'decks:move': 'cards.write',
  'decks:setLook': 'cards.write',
  'decks:setOptions': 'cards.write',
  'decks:delete': 'cards.delete',
  'decks:forget': 'cards.write',
  'cards:add': 'cards.write',
  'cards:update': 'cards.write',
  'cards:delete': 'cards.delete',
  'cards:suspend': 'cards.write',
  'cards:reset': 'cards.write',
  'cards:move': 'cards.write',
  'cards:search': 'cards.read',
  'cards:get': 'cards.read',
  'cards:intervals': 'cards.read',
  'cards:setVariants': 'cards.write',
  'cards:addVariants': 'cards.write',
  'study:session': 'cards.read',
  'study:answer': 'cards.write',
  'study:undo': 'cards.write',
  'stats:get': 'cards.read',
  'stats:heatmap': 'cards.read',
  'undo:change': 'cards.write',
  'settings:get': null,
  'notes:read': 'notes.read',
  'notes:tree': 'notes.read',
  'notes:search': 'notes.read',
  'notes:backlinks': 'notes.read',
  'notes:write': 'notes.write',
  'notes:createNote': 'notes.write',
  'notes:createFolder': 'notes.write'
} as const satisfies Record<string, EnforcedPermission | null>

export type Channel = keyof typeof CHANNEL_PERMISSIONS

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
  api: number
  permissions: readonly Permission[]
  /** The app's handlers: the window's own API, or on a scratch database while a plug-in is being checked. */
  handlers: () => Handlers
  settings: PluginSettings
  mediaDir: string
  /** Where the internal MCP server listens, for plug-ins that let an AI use BrainSpace's tools. */
  mcp: () => McpEndpoint | null | Promise<McpEndpoint | null>
  /** Tells the window that cards, decks or notes changed. */
  changed: () => void
  /** Runs an exported handler of a plug-in this one requires; `from` is the caller. */
  callPlugin: (from: string, target: string, name: string, args: unknown[]) => Promise<unknown>
  fetches?: PluginFetches
}

export type HostHandler = (name: string, args: unknown[]) => Promise<unknown>

function requirePermission(ctx: HostContext, call: string, needed: EnforcedPermission | null): void {
  if (ctx.api < 2 || needed === null || ctx.permissions.includes(needed)) return
  throw new Error(`The plug-in needs the permission “${needed}” in plugin.json to call ${call}`)
}

function fetchesOf(ctx: HostContext): PluginFetches {
  if (!ctx.fetches) throw new Error('A plug-in cannot connect to the internet while BrainSpace checks it')
  return ctx.fetches
}

export function hostHandler(id: string, ctx: HostContext): HostHandler {
  return async (name, args) => {
    switch (name) {
      case 'invoke': {
        const [channel, ...rest] = args
        if (typeof channel !== 'string' || !Object.hasOwn(CHANNEL_PERMISSIONS, channel)) throw new Error(`A plug-in may not call ${String(channel)}`)
        requirePermission(ctx, channel, CHANNEL_PERMISSIONS[channel as Channel])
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
      // the internal MCP server with its whole tool set, so a plug-in that gets this can do whatever those tools do
      case 'mcp':
        requirePermission(ctx, 'mcp', 'mcp')
        return ctx.mcp()
      case 'fetch.open':
        return fetchesOf(ctx).open(args[0])
      case 'fetch.read':
        return fetchesOf(ctx).read(args[0])
      case 'fetch.cancel':
        fetchesOf(ctx).cancel(args[0])
        return null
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
