// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import type { PluginInfo } from '../../../shared/plugins'
import type { PluginHost } from '../../../shared/pluginUi'
import type { Notify } from '../util'
import { setPluginInfos } from './info'
import { runMenuItem, shortcutsOf } from './menuItems'
import { Registry, registrationsFor } from './registry'

// the notice and the host of a plug-in are the window's; slots.tsx pulls in components that need the "@" alias
vi.mock('../components/CompanionPanel', () => ({ CompanionPanel: () => null }))

const host = { notify: vi.fn() } as unknown as PluginHost
const items = [
  { id: 'talk', label: 'Talk', shortcut: 'CommandOrControl+Shift+T' },
  { id: 'plain', label: 'Plain', shortcut: null }
]
const info = (over: Partial<PluginInfo>): PluginInfo => ({ id: 'voice', name: 'Voice', enabled: true, status: 'ok', menuItems: items, ...over }) as PluginInfo

let registry: Registry
let notify: Mock<Notify>
beforeEach(() => {
  registry = new Registry()
  notify = vi.fn<Notify>()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  setPluginInfos([info({})])
})
afterEach(() => vi.restoreAllMocks())

const registerHandlers = (handlers: { id: string; run: (host: PluginHost) => void | Promise<void> }[]): void => {
  const register = registrationsFor('voice', ['menu.item'], registry, ['talk', 'plain'])
  handlers.forEach((handler) => register.menuItem(handler))
}

describe('running a menu item', () => {
  it('calls the registered handler with the plug-in’s host', () => {
    const run = vi.fn()
    registerHandlers([{ id: 'talk', run }])
    runMenuItem('voice', 'talk', host, notify, registry)
    expect(run).toHaveBeenCalledWith(host)
    expect(notify).not.toHaveBeenCalled()
  })

  it('says so when a declared item has no handler, and when the plug-in has none', () => {
    registerHandlers([{ id: 'talk', run: () => {} }])
    runMenuItem('voice', 'plain', host, notify, registry)
    expect(notify).toHaveBeenLastCalledWith('Voice has no action for this item')
    runMenuItem('gone', 'talk', host, notify, registry)
    expect(notify).toHaveBeenLastCalledWith('gone has no action for this item')
  })

  it('shows an error of the handler as a notice and carries on, thrown or rejected', async () => {
    registerHandlers([
      { id: 'talk', run: () => { throw new Error('boom') } },
      { id: 'plain', run: () => Promise.reject(new Error('later')) }
    ])
    expect(() => runMenuItem('voice', 'talk', host, notify, registry)).not.toThrow()
    runMenuItem('voice', 'plain', host, notify, registry)
    await vi.waitFor(() => expect(notify).toHaveBeenCalledTimes(2))
    expect(notify.mock.calls).toEqual([['Voice: boom', 'error'], ['Voice: later', 'error']])
  })
})

describe('the shortcuts the window catches', () => {
  it('lists the accepted shortcuts of plug-ins that are on and working', () => {
    expect(shortcutsOf([info({}), info({ id: 'x', status: 'checking' }), info({ id: 'y', enabled: false, status: 'disabled' })])).toEqual([
      { pluginId: 'voice', itemId: 'talk', shortcut: 'CommandOrControl+Shift+T' }
    ])
  })
})
