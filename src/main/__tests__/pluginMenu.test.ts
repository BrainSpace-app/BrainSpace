import { describe, expect, it } from 'vitest'
import type { PluginInfo } from '../../shared/plugins'
import { parsePluginMenuAction, pluginMenu, pluginMenuAction } from '../pluginMenu'

const info = (id: string, name: string, menuItems: PluginInfo['menuItems'], over: Partial<PluginInfo> = {}): PluginInfo =>
  ({ id, name, enabled: true, status: 'ok', menuItems, ...over }) as PluginInfo

describe('the Plug-ins menu', () => {
  it('has no menu when no live plug-in has items', () => {
    expect(pluginMenu([])).toBeNull()
    expect(pluginMenu([info('a', 'A', [])])).toBeNull()
    expect(pluginMenu([info('a', 'A', [{ id: 'x', label: 'X', shortcut: null }], { status: 'checking' })])).toBeNull()
    expect(pluginMenu([info('a', 'A', [{ id: 'x', label: 'X', shortcut: null }], { enabled: false, status: 'disabled' })])).toBeNull()
  })

  it('groups the items of the live plug-ins under their names, with the shortcut where there is one', () => {
    const menu = pluginMenu([
      info('talk', 'Talk', [
        { id: 'start', label: 'Start talking', shortcut: 'CommandOrControl+Shift+T' },
        { id: 'stop', label: 'Stop', shortcut: null }
      ]),
      info('off', 'Off', [{ id: 'x', label: 'X', shortcut: null }], { enabled: false, status: 'disabled' }),
      info('quiz', 'Quiz', [{ id: 'go', label: 'Go', shortcut: null }])
    ])
    expect(menu).toEqual({
      label: 'Plug-ins',
      submenu: [
        { label: 'Talk', enabled: false },
        { label: 'Start talking', action: 'plugin:talk:start', accelerator: 'CommandOrControl+Shift+T' },
        { label: 'Stop', action: 'plugin:talk:stop' },
        { type: 'separator' },
        { label: 'Quiz', enabled: false },
        { label: 'Go', action: 'plugin:quiz:go' }
      ]
    })
  })

  it('names the item in the action and reads it back', () => {
    expect(parsePluginMenuAction(pluginMenuAction('my-plugin', 'do-it'))).toEqual({ pluginId: 'my-plugin', itemId: 'do-it' })
    for (const other of ['addCards', 'plugin:', 'plugin:a', 'plugin:a:b:c', 'x:a:b', 'space:Biology', 'space:plugin:a:b', 'space:Spanish/plugin:a:b']) expect(parsePluginMenuAction(other)).toBeNull()
  })
})
