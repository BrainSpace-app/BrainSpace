// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import type { BrainSpaceApi } from '../../../shared/api'
import type { PluginInfo, PluginUiSource } from '../../../shared/plugins'
import type { PluginModule, PluginUiApi } from '../../../shared/pluginUi'
import { domEnv, PluginLoader, type LoaderEnv } from './loader'
import { registry } from './registry'

const source = (over: Partial<PluginUiSource> = {}): PluginUiSource => ({
  id: 'demo',
  version: '1.0.0',
  revision: 'abcd1234',
  module: 'ui.js',
  styles: null,
  extends: ['page'],
  requires: [],
  ...over
})

const info = (over: Partial<PluginInfo> = {}): PluginInfo => ({
  id: 'demo',
  name: 'Demo',
  version: '1.0.0',
  author: '',
  description: '',
  icon: null,
  extends: ['page'],
  permissions: [],
  enabled: true,
  status: 'ok',
  check: null,
  runtimeErrors: [],
  mcpTools: [],
  importFormats: [],
  exportFormats: [],
  cardTypes: [],
  syncTargets: [],
  graphViews: [],
  statsBlocks: [],
  hasUi: true,
  hasBackend: false,
  requires: [],
  exports: [],
  waitingFor: [],
  waitingReason: null,
  neededBy: [],
  menuItems: [],
  themes: [],
  ...over
})

let modules: Record<string, PluginModule | undefined>
let env: LoaderEnv & { scripts: string[] }
let loadStyles: Mock<LoaderEnv['loadStyles']>
let loadScript: Mock<LoaderEnv['loadScript']>
let uiFile: ReturnType<typeof vi.fn>
let remove: Mock<LoaderEnv['remove']>
let pluginCall: ReturnType<typeof vi.fn>
let report: ReturnType<typeof vi.fn>
let loader: PluginLoader

beforeEach(() => {
  modules = {}
  const scripts: string[] = []
  loadStyles = vi.fn<LoaderEnv['loadStyles']>()
  remove = vi.fn<LoaderEnv['remove']>()
  pluginCall = vi.fn((_id: string, name: string, args: unknown[]) => Promise.resolve([name, args]))
  loadScript = vi.fn<LoaderEnv['loadScript']>((code, id) => {
    scripts.push(code)
    window.BrainSpacePlugin = modules[id]
    return Promise.resolve()
  })
  env = { scripts, loadStyles, loadScript, remove }
  report = vi.fn(() => Promise.resolve())
  uiFile = vi.fn((id: string, file: string) => Promise.resolve(`text of ${id}/${file}`))
  window.api = {
    mediaBase: () => Promise.resolve('http://127.0.0.1:1234/token'),
    pluginUiFile: uiFile,
    pluginUiReport: report,
    pluginCall,
    onPluginMessage: vi.fn(() => () => {})
  } as unknown as BrainSpaceApi
  loader = new PluginLoader(env)
})

afterEach(() => {
  registry.clear()
  vi.useRealTimers()
})

describe('loading a plug-in’s window module', () => {
  it('gets the module’s text from the main process, activates it and reports success', async () => {
    modules.demo = { activate: (api) => api.register.page({ id: 'main', title: 'Main', render: () => null }) }
    await loader.sync([source()], [info()])
    expect(uiFile).toHaveBeenCalledWith('demo', 'ui.js')
    expect(env.scripts).toEqual(['text of demo/ui.js'])
    expect(registry.get('page').map((c) => c.pluginId)).toEqual(['demo'])
    expect(report).toHaveBeenCalledWith('demo', true, null)
  })

  it('loads styles first', async () => {
    modules.demo = { activate: () => {} }
    await loader.sync([source({ styles: 'ui.css' })], [info()])
    expect(loadStyles).toHaveBeenCalledWith('text of demo/ui.css', 'demo')
    expect(loadStyles.mock.invocationCallOrder[0]).toBeLessThan(loadScript.mock.invocationCallOrder[0])
  })

  it('gives the plug-in its API: calls go to its script, files and uploads to the media server', async () => {
    let seen: Parameters<PluginModule['activate']>[0] | undefined
    modules.demo = { activate: (api) => void (seen = api) }
    await loader.sync([source()], [info()])
    expect(await seen!.call('hello', 1, 2)).toEqual(['hello', [1, 2]])
    expect(pluginCall).toHaveBeenCalledWith('demo', 'hello', [1, 2])
    expect(await seen!.fileUrl('a b.png')).toBe('http://127.0.0.1:1234/token/plugin/demo/files/a%20b.png')
    expect(await seen!.uploadUrl()).toBe('http://127.0.0.1:1234/token/plugin/demo/upload')
    expect(seen!.app).toBe(window.api)
  })

  it('only passes on messages of its own plug-in and event', async () => {
    type Listener = (m: { id: string; name: string; payload: unknown }) => void
    let listener: Listener = () => {}
    window.api.onPluginMessage = vi.fn((handler: Listener) => ((listener = handler), () => {}))
    const got = vi.fn()
    modules.demo = { activate: (api) => void api.on('tick', got) }
    await loader.sync([source()], [info()])
    listener({ id: 'other', name: 'tick', payload: 1 })
    listener({ id: 'demo', name: 'tock', payload: 2 })
    listener({ id: 'demo', name: 'tick', payload: 3 })
    expect(got.mock.calls).toEqual([[3]])
  })

  it('fails a plug-in that registers what it did not declare, and removes all its parts', async () => {
    modules.demo = {
      activate: (api) => {
        api.register.page({ id: 'main', title: 'Main', render: () => null })
        api.register.panel({ id: 'p', title: 'P', icon: null, render: () => null })
      }
    }
    await loader.sync([source()], [info()])
    expect(registry.get('page')).toEqual([])
    expect(report).toHaveBeenCalledWith('demo', false, expect.stringContaining('panel'))
  })

  it('registers a menu item the manifest declares and fails the load for one it does not', async () => {
    const items = [{ id: 'talk', label: 'Talk', shortcut: null }]
    modules.demo = { activate: (api) => api.register.menuItem({ id: 'talk', run: () => {} }) }
    await loader.sync([source({ extends: ['menu.item'] })], [info({ extends: ['menu.item'], menuItems: items })])
    expect(registry.get('menuItem').map((c) => c.item.id)).toEqual(['talk'])
    expect(report).toHaveBeenLastCalledWith('demo', true, null)

    modules.other = { activate: (api) => api.register.menuItem({ id: 'ghost', run: () => {} }) }
    await loader.sync(
      [source({ extends: ['menu.item'] }), source({ id: 'other', extends: ['menu.item'] })],
      [info({ extends: ['menu.item'], menuItems: items }), info({ id: 'other', extends: ['menu.item'], menuItems: items })]
    )
    expect(registry.get('menuItem').map((c) => c.pluginId)).toEqual(['demo'])
    expect(report).toHaveBeenLastCalledWith('other', false, expect.stringContaining('“ghost”'))
  })

  it('registers a card type the manifest declares and fails the load for one it does not', async () => {
    const cardTypes = [{ id: 'spell', label: 'Spelling' }]
    const type = (id: string) => ({ id, label: 'Spelling', render: () => null })
    modules.demo = { activate: (api) => api.register.cardType(type('spell')) }
    await loader.sync([source({ extends: ['card.type'] })], [info({ extends: ['card.type'], cardTypes })])
    expect(registry.get('cardType').map((c) => c.item.id)).toEqual(['spell'])
    expect(report).toHaveBeenLastCalledWith('demo', true, null)

    modules.other = { activate: (api) => api.register.cardType(type('ghost')) }
    await loader.sync(
      [source({ extends: ['card.type'] }), source({ id: 'other', extends: ['card.type'] })],
      [info({ extends: ['card.type'], cardTypes }), info({ id: 'other', extends: ['card.type'], cardTypes })]
    )
    expect(registry.get('cardType').map((c) => c.pluginId)).toEqual(['demo'])
    expect(report).toHaveBeenLastCalledWith('other', false, expect.stringContaining('“ghost”'))
  })

  it('fails a plug-in whose activate throws or rejects', async () => {
    modules.demo = { activate: () => { throw new Error('boom') } }
    await loader.sync([source()], [info()])
    expect(report).toHaveBeenLastCalledWith('demo', false, 'boom')
    modules.other = { activate: () => Promise.reject(new Error('later')) }
    await loader.sync([source(), source({ id: 'other' })], [info(), info({ id: 'other' })])
    expect(report).toHaveBeenLastCalledWith('other', false, 'later')
  })

  it('fails a module that does not define BrainSpacePlugin', async () => {
    await loader.sync([source()], [info()])
    expect(report).toHaveBeenCalledWith('demo', false, expect.stringContaining('BrainSpacePlugin'))
  })

  it('fails a module whose script cannot be loaded', async () => {
    env.loadScript = vi.fn(() => Promise.reject(new Error('The plug-in’s module could not be loaded')))
    await loader.sync([source()], [info()])
    expect(report).toHaveBeenCalledWith('demo', false, 'The plug-in’s module could not be loaded')
  })

  it('fails a plug-in whose files the main process does not give', async () => {
    uiFile.mockRejectedValueOnce(new Error('demo has no window file ui.js'))
    await loader.sync([source()], [info()])
    expect(report).toHaveBeenCalledWith('demo', false, 'demo has no window file ui.js')
    expect(env.scripts).toEqual([])
  })

  it('gives up on an activate that never finishes', async () => {
    vi.useFakeTimers()
    modules.demo = { activate: () => new Promise(() => {}) }
    const done = loader.sync([source()], [info()])
    await vi.advanceTimersByTimeAsync(10_001)
    await done
    expect(report).toHaveBeenCalledWith('demo', false, expect.stringContaining('10 seconds'))
  })

  it('loads one module after the other', async () => {
    const order: string[] = []
    env.loadScript = vi.fn(async (_url: string, id: string) => {
      order.push(`start ${id}`)
      await new Promise((resolve) => setTimeout(resolve, 5))
      window.BrainSpacePlugin = { activate: () => void order.push(`activate ${id}`) }
      order.push(`end ${id}`)
    })
    await loader.sync([source({ id: 'a' }), source({ id: 'b' })], [info({ id: 'a' }), info({ id: 'b' })])
    expect(order).toEqual(['start a', 'end a', 'activate a', 'start b', 'end b', 'activate b'])
  })

  it('does not let one failing plug-in stop the others', async () => {
    modules.bad = { activate: () => { throw new Error('bad') } }
    modules.good = { activate: (api) => api.register.page({ id: 'main', title: 'Main', render: () => null }) }
    await loader.sync([source({ id: 'bad' }), source({ id: 'good' })], [info({ id: 'bad' }), info({ id: 'good' })])
    expect(registry.get('page').map((c) => c.pluginId)).toEqual(['good'])
  })
})

describe('keeping loaded plug-ins in step with the main process', () => {
  beforeEach(() => {
    modules.demo = { activate: (api) => api.register.page({ id: 'main', title: 'Main', render: () => null }) }
  })

  it('unloads a plug-in that is no longer listed', async () => {
    await loader.sync([source()], [info()])
    await loader.sync([], [info({ enabled: false, status: 'disabled' })])
    expect(registry.get('page')).toEqual([])
    expect(remove).toHaveBeenCalledWith('demo')
    expect(loader.loaded()).toEqual([])
  })

  it('does not load a plug-in again while nothing changed, but does after an update', async () => {
    await loader.sync([source()], [info()])
    await loader.sync([source()], [info()])
    expect(env.scripts).toHaveLength(1)
    await loader.sync([source({ version: '1.1.0' })], [info({ version: '1.1.0' })])
    expect(env.scripts).toHaveLength(2)
    expect(registry.get('page')).toHaveLength(1)
  })

  it('loads a plug-in again when only its files changed (a new revision)', async () => {
    await loader.sync([source()], [info()])
    await loader.sync([source({ revision: 'ffff0000' })], [info()])
    expect(env.scripts).toHaveLength(2)
  })

  it('loads and reports again once when the plug-in is checked again', async () => {
    await loader.sync([source()], [info()])
    await loader.sync([source()], [info({ status: 'checking' })])
    await loader.sync([source()], [info({ status: 'checking' })])
    expect(env.scripts).toHaveLength(2)
    expect(report).toHaveBeenCalledTimes(2)
    await loader.sync([source()], [info()])
    await loader.sync([source()], [info({ status: 'checking' })])
    expect(env.scripts).toHaveLength(3)
  })

  it('does not load a failed plug-in again on every change', async () => {
    modules.demo = { activate: () => { throw new Error('boom') } }
    await loader.sync([source()], [info()])
    await loader.sync([source()], [info({ status: 'ok' })])
    expect(env.scripts).toHaveLength(1)
  })
})

describe('the page’s part of loading', () => {
  afterEach(() => {
    document.head.innerHTML = ''
    vi.restoreAllMocks()
  })

  it('adds styles as a style element of the plug-in, and removes it with the plug-in', () => {
    domEnv.loadStyles('.a { color: red }', 'demo')
    const style = document.head.querySelector('style[data-plugin="demo"]')
    expect(style?.textContent).toBe('.a { color: red }')
    domEnv.remove('demo')
    expect(document.head.querySelector('[data-plugin="demo"]')).toBeNull()
  })

  it('loads a script from a blob: URL, and gives the URL back after it was loaded', async () => {
    const revoke = vi.spyOn(URL, 'revokeObjectURL')
    const append = vi.spyOn(document.head, 'append').mockImplementation((script) => {
      const el = script as HTMLScriptElement
      expect(el.src).toMatch(/^blob:/)
      expect(el.hasAttribute('crossorigin')).toBe(false)
      el.onload?.(new Event('load'))
    })
    await domEnv.loadScript('globalThis.x = 1', 'demo')
    expect(append).toHaveBeenCalledOnce()
    expect(revoke).toHaveBeenCalledOnce()
    expect(revoke.mock.calls[0][0]).toBe((append.mock.calls[0][0] as HTMLScriptElement).src)
  })

  it('fails with a message and gives the URL back when the script cannot be loaded', async () => {
    const revoke = vi.spyOn(URL, 'revokeObjectURL')
    vi.spyOn(document.head, 'append').mockImplementation((script) => void (script as HTMLScriptElement).onerror?.(new Event('error')))
    await expect(domEnv.loadScript('x', 'demo')).rejects.toThrow('could not be loaded')
    expect(revoke).toHaveBeenCalledOnce()
  })
})

describe('plug-ins that need each other', () => {
  const base = (over: Partial<PluginUiSource> = {}): PluginUiSource => source({ id: 'base', ...over })
  const adapter = (over: Partial<PluginUiSource> = {}): PluginUiSource => source({ id: 'adapter', requires: ['base'], ...over })
  const infos = [info({ id: 'base' }), info({ id: 'adapter' })]
  const exportsOfBase = { register: vi.fn() }

  beforeEach(() => {
    exportsOfBase.register.mockClear()
    modules.base = { activate: () => exportsOfBase }
  })

  it('loads a plug-in after the ones it requires, whatever the order it was listed in', async () => {
    const order: string[] = []
    modules.adapter = { activate: () => void order.push('activate adapter') }
    modules.base = { activate: () => void order.push('activate base') }
    await loader.sync([adapter(), base()], infos)
    expect(order).toEqual(['activate base', 'activate adapter'])
  })

  it('gives the plug-in what the one it requires returned from activate', async () => {
    let got: unknown
    modules.adapter = { activate: async (api) => void (got = await api.require('base')) }
    await loader.sync([adapter(), base()], infos)
    expect(got).toBe(exportsOfBase)
    expect(report).toHaveBeenCalledWith('adapter', true, null)
  })

  it('answers a plug-in that asks later, and one that asks while the other is still activating', async () => {
    let release = (): void => {}
    modules.base = { activate: () => new Promise<unknown>((resolve) => (release = () => resolve(exportsOfBase))) }
    let api!: Parameters<PluginModule['activate']>[0]
    modules.adapter = { activate: (a) => void (api = a) }
    const done = loader.sync([base(), adapter()], infos)
    await vi.waitFor(() => expect(env.scripts).toHaveLength(1))
    release()
    await done
    expect(await api.require('base')).toBe(exportsOfBase)
  })

  it('refuses an id the plug-in did not list in requires', async () => {
    let api!: Parameters<PluginModule['activate']>[0]
    modules.adapter = { activate: (a) => void (api = a) }
    await loader.sync([adapter(), base(), source({ id: 'other' })], [...infos, info({ id: 'other' })])
    await expect(api.require('other')).rejects.toThrow('adapter did not list other in requires')
    await expect(api.require('adapter')).rejects.toThrow('did not list adapter in requires')
  })

  it('rejects when the plug-in it requires has no window module', async () => {
    let api!: Parameters<PluginModule['activate']>[0]
    modules.adapter = { activate: (a) => void (api = a) }
    await loader.sync([adapter()], [info({ id: 'base', hasUi: false }), info({ id: 'adapter' })])
    await expect(api.require('base')).rejects.toThrow('base has no window module')
  })

  it('gives up waiting for a plug-in that never activates', async () => {
    vi.useFakeTimers()
    let api!: Parameters<PluginModule['activate']>[0]
    modules.adapter = { activate: (a) => void (api = a) }
    await loader.sync([adapter()], infos)
    const waiting = api.require('base')
    const outcome = expect(waiting).rejects.toThrow(/Waiting for the plug-in base to be ready took longer than 10 seconds/)
    await vi.advanceTimersByTimeAsync(10_001)
    await outcome
  })

  it('does not load a plug-in whose required plug-in failed, and does not report it', async () => {
    modules.base = { activate: () => { throw new Error('base broke') } }
    modules.adapter = { activate: () => {} }
    await loader.sync([base(), adapter()], infos)
    expect(report).toHaveBeenCalledTimes(1)
    expect(report).toHaveBeenCalledWith('base', false, 'base broke')
    expect(loader.loaded()).toEqual(['base'])
  })

  it('rejects a plug-in that waits for one that fails to load', async () => {
    let api!: Parameters<PluginModule['activate']>[0]
    modules.adapter = { activate: (a) => void (api = a) }
    await loader.sync([adapter()], infos)
    const waiting = api.require('base')
    modules.base = { activate: () => { throw new Error('base broke') } }
    await loader.sync([base(), adapter()], infos)
    await expect(waiting).rejects.toThrow('The plug-in base failed to load: base broke')
  })

  it('unloads the plug-ins that need one that is unloaded, and activates them again against its new exports', async () => {
    const seen: unknown[] = []
    modules.adapter = { activate: async (api) => void seen.push(await api.require('base')) }
    await loader.sync([base(), adapter()], infos)
    const fresh = { register: vi.fn() }
    modules.base = { activate: () => fresh }
    await loader.sync([base({ version: '1.1.0' }), adapter()], infos)
    expect(seen).toEqual([exportsOfBase, fresh])
    expect(remove.mock.calls.map(([id]) => id)).toEqual(['base', 'adapter'])
    expect(loader.loaded().sort()).toEqual(['adapter', 'base'])
  })

  it('unloads the plug-ins that need one that is checked again, and loads both again once', async () => {
    modules.adapter = { activate: () => {} }
    await loader.sync([base(), adapter()], infos)
    await loader.sync([], [info({ id: 'base', status: 'checking' }), info({ id: 'adapter', status: 'waiting' })])
    expect(loader.loaded()).toEqual([])
    await loader.sync([base(), adapter()], infos)
    expect(env.scripts).toHaveLength(4)
    expect(loader.loaded().sort()).toEqual(['adapter', 'base'])
  })

  it('unloads the plug-ins that need one that is no longer listed', async () => {
    modules.adapter = { activate: () => {} }
    await loader.sync([base(), adapter()], infos)
    await loader.sync([], infos)
    expect(remove.mock.calls.map(([id]) => id)).toEqual(['base', 'adapter'])
    expect(loader.loaded()).toEqual([])
  })

  it('loads again when the requirements changed', async () => {
    modules.adapter = { activate: () => {} }
    await loader.sync([base(), source({ id: 'plain' })], infos)
    await loader.sync([base(), adapter({ id: 'plain', requires: ['base'] })], infos)
    expect(env.scripts.filter((code) => code === 'text of plain/ui.js')).toHaveLength(2)
  })
})

describe('a plug-in instance that is no longer live', () => {
  it('ignores what an activate registers after it timed out, and removes nothing a new instance added', async () => {
    vi.useFakeTimers()
    let late!: Parameters<PluginModule['activate']>[0]
    modules.demo = {
      activate: (api) => {
        late = api
        return new Promise(() => {})
      }
    }
    const done = loader.sync([source()], [info()])
    await vi.advanceTimersByTimeAsync(10_001)
    await done
    late.register.page({ id: 'late', title: 'Late', render: () => null })
    expect(registry.get('page')).toEqual([])
  })

  it('ignores register calls of an unloaded instance, while a new instance of the same id registers', async () => {
    let old!: Parameters<PluginModule['activate']>[0]
    modules.demo = { activate: (api) => void (old = api) }
    await loader.sync([source()], [info()])
    await loader.sync([], [info({ enabled: false, status: 'disabled' })])
    old.register.page({ id: 'stale', title: 'Stale', render: () => null })
    expect(registry.get('page')).toEqual([])

    modules.demo = { activate: (api) => api.register.page({ id: 'fresh', title: 'Fresh', render: () => null }) }
    await loader.sync([source()], [info()])
    expect(registry.get('page').map((c) => c.item.id)).toEqual(['fresh'])
  })
})

describe('the optional deactivate of a plug-in', () => {
  it('ignores api.on of an unloaded instance', async () => {
    const subscribe = vi.fn(() => () => {})
    window.api.onPluginMessage = subscribe
    let late!: Parameters<PluginModule['activate']>[0]
    modules.demo = { activate: (api) => void (late = api) }
    await loader.sync([source()], [info()])
    await loader.sync([], [info({ enabled: false, status: 'disabled' })])
    const handler = vi.fn()
    late.on('tick', handler)
    expect(subscribe).toHaveBeenCalledTimes(0)
  })

  it('calls deactivate once when the plug-in is unloaded', async () => {
    const deactivate = vi.fn()
    modules.demo = { activate: () => {}, deactivate }
    await loader.sync([source()], [info()])
    await loader.sync([], [info({ enabled: false, status: 'disabled' })])
    expect(deactivate).toHaveBeenCalledTimes(1)
  })

  it('calls deactivate after a failed activate, and not again when the failed plug-in is unloaded', async () => {
    const deactivate = vi.fn()
    modules.demo = { activate: () => { throw new Error('boom') }, deactivate }
    await loader.sync([source()], [info()])
    await loader.sync([], [info({ enabled: false, status: 'disabled' })])
    expect(deactivate).toHaveBeenCalledTimes(1)
  })

  it('does not call deactivate when activate never started', async () => {
    const deactivate = vi.fn()
    modules.demo = { activate: () => {}, deactivate }
    env.loadScript = vi.fn(() => Promise.reject(new Error('could not load')))
    await loader.sync([source()], [info()])
    await loader.sync([], [info({ enabled: false, status: 'disabled' })])
    expect(deactivate).not.toHaveBeenCalled()
  })

  it('still unloads when deactivate throws or never finishes', async () => {
    modules.demo = {
      activate: (api) => api.register.page({ id: 'main', title: 'Main', render: () => null }),
      deactivate: () => {
        throw new Error('deactivate broke')
      }
    }
    await loader.sync([source()], [info()])
    await loader.sync([], [info({ enabled: false, status: 'disabled' })])
    expect(registry.get('page')).toEqual([])
    expect(remove).toHaveBeenCalledWith('demo')

    modules.demo = { activate: (api) => api.register.page({ id: 'main', title: 'Main', render: () => null }), deactivate: () => new Promise(() => {}) }
    await loader.sync([source()], [info()])
    await loader.sync([], [info({ enabled: false, status: 'disabled' })])
    expect(registry.get('page')).toEqual([])
    expect(loader.loaded()).toEqual([])
  })
})

describe('a plug-in whose required plug-in failed', () => {
  it('logs why it is not loaded', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    modules.base = { activate: () => { throw new Error('base broke') } }
    modules.adapter = { activate: () => {} }
    await loader.sync([source({ id: 'base' }), source({ id: 'adapter', requires: ['base'] })], [info({ id: 'base' }), info({ id: 'adapter', requires: ['base'] })])
    expect(error).toHaveBeenCalledWith(expect.stringMatching(/adapter[^]*base/))
    error.mockRestore()
  })
})

describe('hiding the plug-in’s own buttons', () => {
  const nav = { id: 'n', label: 'N', pageId: 'main' }
  const navSource = source({ extends: ['nav'] })
  const navInfo = info({ extends: ['nav'] })

  it('hides its own part right after registering it in activate', async () => {
    modules.demo = {
      activate: (api) => {
        api.register.nav(nav)
        api.setVisible('nav', 'n', false)
      }
    }
    await loader.sync([navSource], [navInfo])
    expect(report).toHaveBeenLastCalledWith('demo', true, null)
    expect(registry.get('nav')).toHaveLength(1)
    expect(registry.visible('nav')).toEqual([])
  })

  it('refuses a part of another plug-in and leaves it alone', async () => {
    let refused: unknown = null
    modules.other = { activate: (api) => api.register.nav(nav) }
    modules.demo = {
      activate: (api) => {
        try {
          api.setVisible('nav', 'n', false)
        } catch (e) {
          refused = e
        }
      }
    }
    await loader.sync([source({ id: 'other', extends: ['nav'] }), navSource], [info({ id: 'other', extends: ['nav'] }), navInfo])
    expect(refused).toBeInstanceOf(Error)
    expect(registry.visible('nav').map((c) => c.pluginId)).toEqual(['other'])
  })

  it('forgets its hidden parts when unloaded, and an old API does nothing afterwards', async () => {
    let api: PluginUiApi | undefined
    modules.demo = {
      activate: (given) => {
        api = given
        given.register.nav(nav)
        given.setVisible('nav', 'n', false)
      }
    }
    await loader.sync([navSource], [navInfo])
    loader.unload('demo')
    expect(() => api!.setVisible('nav', 'n', false)).not.toThrow()
    expect(registry.get('nav')).toEqual([])

    const old = api!
    modules.demo = {
      activate: (given) => {
        api = given
        given.register.nav(nav)
      }
    }
    await loader.sync([navSource], [navInfo])
    expect(registry.visible('nav')).toHaveLength(1)
    old.setVisible('nav', 'n', false)
    expect(registry.visible('nav')).toHaveLength(1)
  })
})
