import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import type { McpToolSpec } from '../shared/plugins'

// The MCP tools plug-ins add (their manifests' `mcpTools`): turned into zod shapes, and the interface the MCP servers
// (mcp.ts) use to reach them without knowing the plug-in manager. No Electrobun import.

export interface PluginTool {
  pluginId: string
  pluginName: string
  tool: McpToolSpec
}

export interface PluginTools {
  /** The tools of the plug-ins that are on and passed their checks. */
  list(): PluginTool[]
  /** Runs a tool in its plug-in's script; its answer is text or a value. */
  call(pluginId: string, tool: string, args: Record<string, unknown>): Promise<unknown>
}

export const NO_PLUGIN_TOOLS: PluginTools = {
  list: () => [],
  call: (id) => Promise.reject(new Error(`There is no plug-in ${id}`))
}

/** The zod shape of a tool's arguments. */
export function argumentShape(spec: McpToolSpec): Record<string, z.ZodType> {
  const shape: Record<string, z.ZodType> = {}
  for (const [name, arg] of Object.entries(spec.arguments)) {
    const base = arg.type === 'number' ? z.number() : arg.type === 'boolean' ? z.boolean() : z.string()
    const described = base.describe(arg.description)
    shape[name] = arg.optional ? described.optional() : described
  }
  return shape
}

const answerText = (value: unknown): string => (typeof value === 'string' ? value : JSON.stringify(value ?? null, null, 2))

/**
 * Registers the plug-ins' tools on an MCP server. A tool whose name is taken (by the app or another plug-in) is left
 * out, and a broken one never stops the others.
 */
export function registerPluginTools(server: Pick<McpServer, 'registerTool'>, plugins: PluginTools, taken: ReadonlySet<string>): void {
  const names = new Set(taken)
  for (const { pluginId, tool } of plugins.list()) {
    if (names.has(tool.name)) continue
    try {
      server.registerTool(tool.name, { description: tool.description, inputSchema: argumentShape(tool) }, async (args: Record<string, unknown>) => {
        try {
          return { content: [{ type: 'text' as const, text: answerText(await plugins.call(pluginId, tool.name, args)) }] }
        } catch (e) {
          return { isError: true, content: [{ type: 'text' as const, text: e instanceof Error ? e.message : String(e) }] }
        }
      })
      names.add(tool.name)
    } catch (e) {
      console.error(`MCP tool ${tool.name} of ${pluginId} could not be added`, e)
    }
  }
}
