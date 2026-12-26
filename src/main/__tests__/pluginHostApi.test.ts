import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CHANNEL_PERMISSIONS, hostHandler, PLUGIN_NOTE_BYTES, PLUGIN_READABLE_SETTINGS, type HostContext, type HostHandler } from '../pluginHostApi'
import { PluginSettings } from '../pluginStore'
import { MemorySecrets } from '../secrets'
import { DEFAULT_CARD_TYPE_SETTINGS } from '../../shared/cardTypes'
import type { Permission } from '../../shared/plugins'
import { Notes } from '../notes'
import { Store } from '../db'
import { Service } from '../service'
import { serviceHandlers } from '../serviceHandlers'

const cardTypeSettings = { ...DEFAULT_CARD_TYPE_SETTINGS, on: false }

let dir: string
let calls: string[]
let ctx: HostContext
let host: HostHandler
let keychain: MemorySecrets

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'brainspace-host-api-'))
  calls = []
  keychain = new MemorySecrets()
  const answer = (name: string, value: unknown) => (): unknown => {
    calls.push(name)
    return value
  }
  ctx = {
    api: 1,
    permissions: [],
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
    settings: new PluginSettings(join(dir, 'plugin-data'), keychain),
    mediaDir: join(dir, 'media'),
    mcp: () => ({ url: 'http://127.0.0.1:1/mcp', token: 'internal' }),
    changed: vi.fn(),
    callPlugin: vi.fn((from: string, target: string, name: string, args: unknown[]) => Promise.resolve({ from, target, name, args }))
  }
  host = hostHandler('demo', ctx)
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('the allowlist', () => {
  it('offers exactly the channels api 1 always had, each with the permission api 2 needs for it', () => {
    expect(Object.keys(CHANNEL_PERMISSIONS).sort()).toEqual(
      [
        'decks:list', 'decks:recent', 'decks:create', 'decks:rename', 'decks:move', 'decks:setLook', 'decks:getOptions', 'decks:setOptions', 'decks:delete', 'decks:forget',
        'cards:add', 'cards:update', 'cards:delete', 'cards:suspend', 'cards:reset', 'cards:move', 'cards:search', 'cards:get', 'cards:intervals', 'cards:setVariants', 'cards:addVariants',
        'study:session', 'study:answer', 'study:undo', 'stats:get', 'stats:heatmap', 'undo:change', 'settings:get',
        'notes:read', 'notes:tree', 'notes:search', 'notes:backlinks', 'notes:write', 'notes:createNote', 'notes:createFolder'
      ].sort()
    )
    expect(Object.values(CHANNEL_PERMISSIONS).filter((permission) => permission !== null)).toHaveLength(34)
  })

  it('offers only channels the app has, so a call never fails with "The app does not have"', () => {
    const store = new Store(join(dir, 'allowlist.db'))
    const have = Object.keys(serviceHandlers(new Service(store), { notify: () => {} } as never))
    store.close()
    const offered = Object.keys(CHANNEL_PERMISSIONS).filter((channel) => !channel.startsWith('notes:'))
    expect(offered.length).toBeGreaterThan(20)
    expect(offered.filter((channel) => !have.includes(channel))).toEqual([])
  })
})

describe('permissions of api 2', () => {
  const stubs = Object.fromEntries(Object.keys(CHANNEL_PERMISSIONS).map((channel) => [channel, (..._args: unknown[]) => (channel === 'settings:get' ? {} : 'done')]))
  const calls: string[] = []
  const withPermissions = (permissions: Permission[], api = 2): HostHandler => {
    calls.length = 0
    return hostHandler('demo', {
      ...ctx,
      api,
      permissions,
      handlers: () => Object.fromEntries(Object.entries(stubs).map(([channel, run]) => [channel, (...a: unknown[]) => (calls.push(channel), run(...a))]))
    })
  }

  it.each<[Permission, string, string, unknown[]]>([
    ['cards.read', 'cards:get', 'invoke', ['cards:get', 1]],
    ['cards.write', 'cards:add', 'invoke', ['cards:add', { front: 'a' }]],
    ['cards.delete', 'cards:delete', 'invoke', ['cards:delete', 1]],
    ['notes.read', 'notes:read', 'invoke', ['notes:read', 'Week.md']],
    ['notes.write', 'notes:write', 'invoke', ['notes:write', 'Week.md', 'text']],
    ['mcp', 'mcp', 'mcp', []]
  ])('refuses a call that needs %s without it, and allows it with it', async (permission, call, name, args) => {
    await expect(withPermissions([])(name, args)).rejects.toThrow(`The plug-in needs the permission “${permission}” in plugin.json to call ${call}`)
    expect(calls).toEqual([])
    expect(await withPermissions([permission])(name, args)).toBeTruthy()
    expect(calls).toEqual(name === 'invoke' ? [call] : [])
  })

  it('gives each permission only its own channels, so cards.write does not allow cards.read', async () => {
    await expect(withPermissions(['cards.write'])('invoke', ['decks:list'])).rejects.toThrow('“cards.read”')
    await expect(withPermissions(['cards.read'])('invoke', ['decks:forget', 1])).rejects.toThrow('“cards.write”')
    await expect(withPermissions(['cards.write', 'cards.read'])('invoke', ['decks:delete', 1])).rejects.toThrow('“cards.delete”')
    await expect(withPermissions(['notes.read'])('invoke', ['notes:createFolder', '', 'Plans'])).rejects.toThrow('“notes.write”')
    expect(calls).toEqual([])
  })

  it('lets every api 2 plug-in read its settings, and needs no permission for that', async () => {
    expect(await withPermissions([])('invoke', ['settings:get'])).toEqual({})
  })

  it('keeps the other host calls open, since the permissions cover calls to the app', async () => {
    expect(await withPermissions([])('paths', [])).toEqual({ data: join(dir, 'plugin-data', 'demo'), media: join(dir, 'media') })
  })
})

describe('permissions of api 1', () => {
  it('lets a plug-in call every channel without declaring permissions, as before', async () => {
    ctx.handlers = () => ({ 'cards:delete': () => 'deleted', 'notes:createFolder': () => 'Plans', 'decks:delete': () => 'gone' })
    expect(await host('invoke', ['cards:delete', 1])).toBe('deleted')
    expect(await host('invoke', ['decks:delete', 1])).toBe('gone')
    expect(await host('invoke', ['notes:createFolder', '', 'Plans'])).toBe('Plans')
    expect(await host('mcp', [])).toEqual({ url: 'http://127.0.0.1:1/mcp', token: 'internal' })
  })
})

describe('hostHandler', () => {
  it('calls a channel on the allowlist', async () => {
    expect(await host('invoke', ['cards:add', { front: 'a' }])).toBe(7)
    expect(calls).toEqual(['cards:add'])
  })

  it('refuses channels outside the allowlist without calling them', async () => {
    for (const channel of ['settings:set', 'files:open', 'decks:setDashboard', 'cards:addX', 'xcards:add', 'cards:add\n', 7]) {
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
    expect(await ctx.settings.allWithSecrets('other')).toEqual({})
    await host('settings.set', ['shown', null])
    expect(await host('settings.all', [])).toEqual({ _secret: 'x' })
  })

  it("keeps a plug-in's secrets in the keychain and gives them back to the plug-in only", async () => {
    await host('settings.set', ['_openaiKey', 'sk-secret'])
    await host('settings.set', ['language', 'de'])
    expect(keychain.values.get('demo/_openaiKey')).toBe('"sk-secret"')
    expect(readFileSync(join(dir, 'plugin-data', 'demo', 'settings.json'), 'utf8')).not.toContain('sk-secret')
    expect(await host('settings.all', [])).toEqual({ _openaiKey: 'sk-secret', language: 'de' })
    expect(ctx.settings.visible('demo')).toEqual({ language: 'de' })
    await host('settings.set', ['_openaiKey', null])
    expect(await host('settings.all', [])).toEqual({ language: 'de' })
    expect(keychain.values.size).toBe(0)
  })

  it('moves a secret from an older settings file when the plug-in reads its settings', async () => {
    const file = join(dir, 'plugin-data', 'demo', 'settings.json')
    mkdirSync(join(dir, 'plugin-data', 'demo'), { recursive: true })
    writeFileSync(file, JSON.stringify({ _openaiKey: 'sk-secret' }))
    expect(await host('settings.all', [])).toEqual({ _openaiKey: 'sk-secret' })
    expect(keychain.values.get('demo/_openaiKey')).toBe('"sk-secret"')
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ $keychain: ['_openaiKey'] })
  })

  it('tells the plug-in when the keychain cannot keep a secret, writes it nowhere else, and still gives out what it has', async () => {
    await host('settings.set', ['_a', 'x'])
    keychain.get = () => Promise.reject(new Error('locked'))
    keychain.set = () => Promise.reject(new Error('locked'))
    await expect(host('settings.set', ['_b', 'y'])).rejects.toThrow(/keychain could not keep _b.*locked/)
    expect(await host('settings.all', [])).toEqual({ _a: 'x' })
    expect(readFileSync(join(dir, 'plugin-data', 'demo', 'settings.json'), 'utf8')).not.toContain('"y"')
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

  beforeEach(() => {
    root = join(dir, 'Notes')
    notes = new Notes(root)
    // the same calls as notesHandlers.ts makes, on a real folder (that file imports electrobun)
    const handlers: Record<string, (...args: never[]) => unknown> = {
      'notes:tree': () => notes.tree(),
      'notes:read': (path: string) => notes.read(path),
      'notes:search': (query: string) => notes.search(query),
      'notes:backlinks': (path: string) => notes.backlinks(path),
      'notes:write': (path: string, text: string) => notes.write(path, text),
      'notes:createNote': (folder: string, name: string) => notes.createNote(folder, name),
      'notes:createFolder': (parent: string, name: string) => notes.createFolder(parent, name),
      'notes:delete': () => calls.push('notes:delete'),
      'notes:rename': () => calls.push('notes:rename'),
      'notes:move': () => calls.push('notes:move'),
      'notes:saveImage': () => calls.push('notes:saveImage'),
      'notes:reveal': () => calls.push('notes:reveal'),
      'notes:chooseFolder': () => calls.push('notes:chooseFolder'),
      'notes:dates': () => calls.push('notes:dates'),
      'notes:folder': () => calls.push('notes:folder')
    }
    ctx.handlers = () => handlers
  })

  it('creates folders and notes, writes them and reads them back, telling the window each time', async () => {
    expect(await host('invoke', ['notes:createFolder', '', 'Plans'])).toBe('Plans')
    expect(await host('invoke', ['notes:createNote', 'Plans', 'Week 1'])).toBe('Plans/Week 1.md')
    await host('invoke', ['notes:write', 'Plans/Week 1.md', '# Week 1\n'])
    expect(readFileSync(join(root, 'Plans', 'Week 1.md'), 'utf8')).toBe('# Week 1\n')
    expect(await host('invoke', ['notes:read', 'Plans/Week 1.md'])).toBe('# Week 1\n')
    expect(ctx.changed).toHaveBeenCalledTimes(3)
  })

  it('does not tell the window about reads or a write that failed', async () => {
    mkdirSync(root, { recursive: true })
    await host('invoke', ['notes:tree'])
    await expect(host('invoke', ['notes:write', 'Missing.md', 'x'])).rejects.toThrow('moved or deleted')
    expect(ctx.changed).not.toHaveBeenCalled()
  })

  it('refuses what would remove or relocate the user’s files, or reach the notes folder itself', async () => {
    for (const channel of ['notes:delete', 'notes:rename', 'notes:move', 'notes:saveImage', 'notes:reveal', 'notes:chooseFolder', 'notes:dates', 'notes:folder']) {
      await expect(host('invoke', [channel, 'a.md', 'b'])).rejects.toThrow(`A plug-in may not call ${channel}`)
    }
    expect(calls).toEqual([])
  })

  it('refuses paths that leave the notes folder', async () => {
    mkdirSync(root, { recursive: true })
    writeFileSync(join(dir, 'secret.md'), 'secret')
    for (const path of ['../secret.md', 'a/../../secret.md', '/etc/x.md', 'a\\..\\x.md', join(dir, 'secret.md')]) {
      await expect(host('invoke', ['notes:write', path, 'x'])).rejects.toThrow()
      await expect(host('invoke', ['notes:read', path])).rejects.toThrow()
    }
    await expect(host('invoke', ['notes:createNote', '..', 'x'])).rejects.toThrow()
    await expect(host('invoke', ['notes:createFolder', 'a/..', 'x'])).rejects.toThrow()
    expect(readFileSync(join(dir, 'secret.md'), 'utf8')).toBe('secret')
    expect(existsSync(join(dir, 'x.md'))).toBe(false)
  })

  it('writes only .md notes that exist, and never creates or reaches hidden names', async () => {
    mkdirSync(join(root, '.private'), { recursive: true })
    writeFileSync(join(root, 'data.txt'), 'plain')
    writeFileSync(join(root, '.hidden.md'), 'hidden')
    writeFileSync(join(root, '.private', 'a.md'), 'private')
    await expect(host('invoke', ['notes:write', 'data.txt', 'x'])).rejects.toThrow('only write .md notes')
    await expect(host('invoke', ['notes:write', 'NoExtension', 'x'])).rejects.toThrow('only write .md notes')
    for (const path of ['.hidden.md', '.private/a.md']) {
      await expect(host('invoke', ['notes:write', path, 'x'])).rejects.toThrow('hidden')
      await expect(host('invoke', ['notes:read', path])).rejects.toThrow('hidden')
      await expect(host('invoke', ['notes:backlinks', path])).rejects.toThrow('hidden')
    }
    await expect(host('invoke', ['notes:createNote', '.private', 'b'])).rejects.toThrow('hidden')
    await expect(host('invoke', ['notes:createFolder', '.private', 'b'])).rejects.toThrow('hidden')
    await expect(host('invoke', ['notes:createNote', '', '.b'])).rejects.toThrow('cannot start with a dot')
    await expect(host('invoke', ['notes:createFolder', '', '.b'])).rejects.toThrow('cannot start with a dot')
    expect(readFileSync(join(root, 'data.txt'), 'utf8')).toBe('plain')
    expect(readFileSync(join(root, '.hidden.md'), 'utf8')).toBe('hidden')
    expect(existsSync(join(root, '.private', 'b.md'))).toBe(false)
    expect(ctx.changed).not.toHaveBeenCalled()
  })

  it('gives the plug-in the reason when a name would not work on Windows, also in the folders above the new one', async () => {
    await expect(host('invoke', ['notes:createFolder', '', 'NUL'])).rejects.toThrow('a name Windows keeps for itself')
    await expect(host('invoke', ['notes:createFolder', '', 'Plans.'])).rejects.toThrow('cannot end with a dot')
    await expect(host('invoke', ['notes:createNote', '', 'con'])).rejects.toThrow('a name Windows keeps for itself')
    await expect(host('invoke', ['notes:createNote', 'NUL/deep', 'x'])).rejects.toThrow('a name Windows keeps for itself')
    await expect(host('invoke', ['notes:createFolder', 'Plans./deep', 'x'])).rejects.toThrow('cannot end with a dot')
    expect(existsSync(join(root, 'NUL'))).toBe(false)
    expect(existsSync(join(root, 'Plans.'))).toBe(false)
    expect(ctx.changed).not.toHaveBeenCalled()
  })

  it('refuses a write over 2 MB of text, counted in bytes', async () => {
    notes.createNote('', 'Big')
    await host('invoke', ['notes:write', 'Big.md', 'a'.repeat(PLUGIN_NOTE_BYTES)])
    await expect(host('invoke', ['notes:write', 'Big.md', 'a'.repeat(PLUGIN_NOTE_BYTES + 1)])).rejects.toThrow('at most 2 MB')
    await expect(host('invoke', ['notes:write', 'Big.md', 'é'.repeat(PLUGIN_NOTE_BYTES / 2 + 1)])).rejects.toThrow('at most 2 MB')
    expect(readFileSync(join(root, 'Big.md'), 'utf8')).toHaveLength(PLUGIN_NOTE_BYTES)
  })

  it('refuses arguments that are not text', async () => {
    notes.createNote('', 'A')
    await expect(host('invoke', ['notes:write', 'A.md', { not: 'text' }])).rejects.toThrow('needs the text')
    await expect(host('invoke', ['notes:write', 7, 'x'])).rejects.toThrow('needs a path')
    await expect(host('invoke', ['notes:read'])).rejects.toThrow('needs a path')
  })

  it('keeps the read channels as they were', async () => {
    notes.createNote('', 'Plan')
    notes.write('Plan.md', 'find me [[Other]]')
    notes.createNote('', 'Other')
    expect(await host('invoke', ['notes:tree'])).toEqual([
      { kind: 'note', path: 'Other.md', name: 'Other' },
      { kind: 'note', path: 'Plan.md', name: 'Plan' }
    ])
    expect(await host('invoke', ['notes:search', 'find'])).toEqual([{ path: 'Plan.md', name: 'Plan', line: 1, snippet: 'find me [[Other]]' }])
    expect(await host('invoke', ['notes:backlinks', 'Other.md'])).toEqual([{ path: 'Plan.md', name: 'Plan', line: 'find me [[Other]]' }])
    expect(ctx.changed).not.toHaveBeenCalled()
  })
})
