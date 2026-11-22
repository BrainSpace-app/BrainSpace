import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { hostHandler, PLUGIN_READABLE_SETTINGS, type HostContext, type HostHandler } from '../pluginHostApi'
import { PluginSettings } from '../pluginStore'
import { DEFAULT_CARD_TYPE_SETTINGS } from '../../shared/cardTypes'

const cardTypeSettings = { ...DEFAULT_CARD_TYPE_SETTINGS, on: false }

let dir: string
let calls: string[]
let ctx: HostContext
let host: HostHandler

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'brainspace-host-api-'))
  calls = []
  const answer = (name: string, value: unknown) => (): unknown => {
    calls.push(name)
    return value
  }
  ctx = {
    handlers: () => ({
      'settings:get': answer('settings:get', {
        cardTypes: cardTypeSettings,
        notesFolder: '/notes',
        recentDecks: [],
        mcp: { enabled: true, port: 1234, token: 'bearer-secret' },
        sync: { password: 'x', vaultKey: 'y', token: 'z' },
        somethingNew: 'not listed',
        apiKey: 'sk-1',
        someApiKey: 'sk-2',
        updateToken: 't'
      }),
      'cards:add': answer('cards:add', 7),
      'settings:set': answer('settings:set', null),
      'files:open': answer('files:open', null)
    }),
    settings: new PluginSettings(join(dir, 'plugin-data')),
    mediaDir: join(dir, 'media'),
    mcp: () => ({ url: 'http://127.0.0.1:1/mcp', token: 'internal' }),
    changed: vi.fn(),
    callPlugin: vi.fn((from: string, target: string, name: string, args: unknown[]) => Promise.resolve({ from, target, name, args }))
  }
  host = hostHandler('demo', ctx)
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('hostHandler', () => {
  it('calls a channel on the allowlist', async () => {
    expect(await host('invoke', ['cards:add', { front: 'a' }])).toBe(7)
    expect(calls).toEqual(['cards:add'])
  })

  it('refuses channels outside the allowlist without calling them', async () => {
    for (const channel of ['settings:set', 'files:open', 'cards:addX', 'xcards:add', 'cards:add\n', 7]) {
      await expect(host('invoke', [channel])).rejects.toThrow('A plug-in may not call')
    }
    expect(calls).toEqual([])
  })

  it('hands out only the settings on the allow list with settings:get', async () => {
    const settings = (await host('invoke', ['settings:get'])) as Record<string, unknown>
    expect(PLUGIN_READABLE_SETTINGS).toEqual(['cardTypes'])
    expect(settings).toEqual({ cardTypes: cardTypeSettings })
  })

  it('drops the MCP setting, a sync setting with secrets, settings that do not exist yet and keys the old deny list caught', async () => {
    const settings = (await host('invoke', ['settings:get'])) as Record<string, unknown>
    for (const key of ['mcp', 'sync', 'somethingNew', 'apiKey', 'someApiKey', 'updateToken', 'notesFolder', 'recentDecks']) {
      expect(settings).not.toHaveProperty(key)
    }
  })

  it('does not invent a listed setting that is not stored', async () => {
    ctx.handlers = () => ({ 'settings:get': () => ({ mcp: { token: 't' } }) })
    expect(await host('invoke', ['settings:get'])).toEqual({})
  })

  it("keeps a plug-in's own settings per plug-in, with `_` for those the window may not see", async () => {
    await host('settings.set', ['_secret', 'x'])
    await host('settings.set', ['shown', 1])
    expect(await host('settings.all', [])).toEqual({ _secret: 'x', shown: 1 })
    expect(ctx.settings.visible('demo')).toEqual({ shown: 1 })
    expect(ctx.settings.all('other')).toEqual({})
    await host('settings.set', ['shown', null])
    expect(await host('settings.all', [])).toEqual({ _secret: 'x' })
  })

  it('refuses setting keys that are not plain names', async () => {
    for (const key of ['', '_', '1a', '../x', 'a b']) await expect(host('settings.set', [key, 1])).rejects.toThrow('invalid setting')
  })

  it('answers paths, mcp and changed, and refuses anything else', async () => {
    expect(await host('paths', [])).toEqual({ data: join(dir, 'plugin-data', 'demo'), media: join(dir, 'media') })
    expect(await host('mcp', [])).toEqual({ url: 'http://127.0.0.1:1/mcp', token: 'internal' })
    await host('changed', [])
    expect(ctx.changed).toHaveBeenCalledOnce()
    await expect(host('exec', ['ls'])).rejects.toThrow('does not answer')
  })

  it('passes plugin.call on with the caller, the target, the handler and its arguments', async () => {
    expect(await host('plugin.call', ['base', 'list', 1, { a: 2 }])).toEqual({ from: 'demo', target: 'base', name: 'list', args: [1, { a: 2 }] })
    await expect(host('plugin.call', [7, 'list'])).rejects.toThrow('needs a plug-in id and a handler name')
    await expect(host('plugin.call', ['base'])).rejects.toThrow('needs a plug-in id and a handler name')
  })
})

describe('notes channels', () => {
  let root: string
  let notes: Notes

