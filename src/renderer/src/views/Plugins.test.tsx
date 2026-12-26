// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrainSpaceApi } from '../../../shared/api'
import type { InstallPreview, InstallResult, PluginInfo } from '../../../shared/plugins'
import { setPluginInfos } from '../plugins/info'
import { registrationsFor, registry } from '../plugins/registry'
// the shadcn components import their styles through the "@" alias, which the Node test run does not know
vi.mock('../components/shadcn/alert', async () => (await import('../plugins/shadcnTesting')).alert)
vi.mock('../components/shadcn/button', async () => (await import('../plugins/shadcnTesting')).button)
vi.mock('../components/shadcn/spinner', async () => (await import('../plugins/shadcnTesting')).spinner)

import { installMessage, Plugins } from './Plugins'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const SANDBOX_NOTE = 'Its script runs in a sandbox: it cannot reach your files, the internet or other programs.'
const PROGRAM_NOTE = 'Its script is an ordinary program: it can do anything you can do on this computer.'

const failed: PluginInfo = {
  id: 'voice',
  name: 'Voice quiz',
  version: '1.2.0',
  author: 'Ada',
  description: 'Study by voice.',
  api: 1,
  icon: null,
  extends: ['page', 'deck.action'],
  permissions: ['network'],
  enabled: false,
  status: 'failed',
  check: {
    at: Date.UTC(2026, 0, 2, 12),
    ok: false,
    error: 'Studying no longer works with the plug-in',
    steps: [
      { name: 'manifest', ok: true, ms: 2 },
      { name: 'process', ok: true, ms: 120 },
      { name: 'core', ok: false, ms: 340, error: 'Answering a card threw: boom' }
    ]
  },
  runtimeErrors: ['Request failed: timeout'],
  mcpTools: [],
  importFormats: [],
  exportFormats: [],
  cardTypes: [],
  syncTargets: [],
  graphViews: [],
  statsBlocks: [],
  hasUi: true,
  hasBackend: true,
  requires: [],
  exports: [],
  waitingFor: [],
  waitingReason: null,
  neededBy: [],
  menuItems: [],
  themes: []
}

const preview: InstallPreview = {
  token: 'abc123',
  id: 'voice',
  name: 'Voice quiz',
  version: '1.3.0',
  author: 'Ada',
  description: 'Study by voice.',
  api: 1,
  permissions: ['cards', 'network'],
  extends: ['page'],
  hasBackend: true,
  hasUi: true,
  installed: { version: '1.2.0', permissions: ['cards'] },
  newPermissions: ['network']
}
const installed: InstallResult = { id: 'voice', name: 'Voice quiz', version: '1.3.0', updated: true, previousVersion: '1.2.0', ok: true }

let host: HTMLElement
let root: Root
let api: Record<string, ReturnType<typeof vi.fn>>

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  api = {
    plugins: vi.fn(() => Promise.resolve([failed])),
    onPluginsChanged: vi.fn(() => () => {}),
    pluginSetEnabled: vi.fn(() => Promise.resolve()),
    pluginReload: vi.fn(() => Promise.resolve()),
    pluginUninstall: vi.fn(() => Promise.resolve()),
    pluginStage: vi.fn(() => Promise.resolve(null)),
    pluginStageFolder: vi.fn(() => Promise.resolve(null)),
    pluginInstall: vi.fn(() => Promise.resolve(installed)),
    pluginDiscardStaged: vi.fn(() => Promise.resolve())
  }
  window.api = api as unknown as BrainSpaceApi
  setPluginInfos([])
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

const show = async (): Promise<void> => {
  await act(() => Promise.resolve(root.render(<Plugins notify={vi.fn()} />)))
  await act(() => Promise.resolve())
}
const button = (text: string): HTMLButtonElement =>
  [...document.querySelectorAll('button')].find((b) => b.textContent?.includes(text)) as HTMLButtonElement

describe('the plug-in manager', () => {
  it('shows the icon of a plug-in beside its name, and a puzzle piece when it has none', async () => {
    const icon = 'data:image/svg+xml;base64,PHN2Zy8+'
    api.plugins.mockResolvedValue([{ ...failed, icon }, { ...failed, id: 'plain', name: 'Plain' }])
    await show()
    expect(host.querySelector<HTMLImageElement>('section[aria-label="Voice quiz"] img')?.getAttribute('src')).toBe(icon)
    expect(host.querySelector('section[aria-label="Plain"] img')).toBeNull()
    expect(host.querySelector('section[aria-label="Plain"] svg')).not.toBeNull()
  })

  it('explains plug-ins when there are none', async () => {
    api.plugins.mockResolvedValue([])
    await show()
    expect(host.textContent).toContain('No plug-ins installed')
  })

  it('shows a plug-in that failed its check: what it hooks into, its steps and the error', async () => {
    await show()
    const text = host.textContent ?? ''
    expect(text).toContain('Voice quiz')
    expect(text).toContain('1.2.0')
    expect(text).toContain('by Ada')
    expect(text).toContain('Study by voice.')
    expect(text).toContain('A page of its own, for example a new study mode')
    expect(text).toContain('A button on the deck dashboard')
    expect(text).toContain('Says it connects to the internet')
    expect(text).toContain('Says it also')
    expect(text).toContain('BrainSpace does not check or limit it')
    expect(text).toContain('not harmful ones')
    expect(text).toContain('Turned off: failed its check')
    expect(text).toContain('Plug-in file is valid')
    expect(text).toContain('Starts without crashing')
    expect(text).toContain('Answering a card threw: boom')
    expect(text).toContain('340 ms')
    expect(text).toContain('Request failed: timeout')
    expect(host.querySelectorAll('[aria-label="Passed"]')).toHaveLength(2)
    expect(host.querySelectorAll('[aria-label="Failed"]')).toHaveLength(1)
  })

  it('turns a plug-in on with its switch and checks it again on request', async () => {
    await show()
    const toggle = host.querySelector<HTMLInputElement>('input[role="switch"]')!
    expect(toggle.checked).toBe(false)
    await act(() => Promise.resolve(toggle.click()))
    expect(api.pluginSetEnabled).toHaveBeenCalledWith('voice', true)
    await act(() => Promise.resolve(button('Reload').click()))
    expect(api.pluginReload).toHaveBeenCalledWith('voice')
  })

  it('asks before uninstalling, and offers to delete the data too', async () => {
    await show()
    act(() => button('Uninstall…').click())
    expect(document.body.textContent).toContain('Uninstall Voice quiz?')
    const dialog = document.querySelector('[role="dialog"]')!
    act(() => dialog.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click())
    await act(() => Promise.resolve([...dialog.querySelectorAll('button')].find((b) => b.textContent === 'Uninstall')!.click()))
    expect(api.pluginUninstall).toHaveBeenCalledWith('voice', true)
  })

  describe('plug-ins that need each other', () => {
    const base: PluginInfo = { ...failed, id: 'base', name: 'Base provider', enabled: true, status: 'ok', check: null, runtimeErrors: [], neededBy: ['adapter', 'idle'] }
    const adapter: PluginInfo = {
      ...base,
      id: 'adapter',
      name: 'Adapter',
      status: 'waiting',
      requires: ['base', 'ghost'],
      waitingFor: ['ghost'],
      waitingReason: 'Needs ghost, which is not installed',
      neededBy: [],
      menuItems: []
    }
    const idle: PluginInfo = { ...adapter, id: 'idle', name: 'Idle', enabled: false, status: 'disabled', requires: ['base'], waitingFor: [], waitingReason: null }
    const card = (name: string): HTMLElement => host.querySelector<HTMLElement>(`section[aria-label="${name}"]`)!

    it('shows what a plug-in needs, which of it waits, and what needs it', async () => {
      api.plugins.mockResolvedValue([base, adapter, idle])
      await show()
      expect(card('Adapter').textContent).toContain('Needs: Base provider, ghost (waiting)')
      expect(card('Adapter').textContent).toContain('Needs ghost, which is not installed')
      expect(card('Adapter').textContent).toContain('Waiting for another plug-in')
      expect(card('Adapter').textContent).not.toContain('Needed by')
      expect(card('Base provider').textContent).toContain('Needed by: Adapter, Idle')
      expect(card('Base provider').textContent).not.toContain('Needs:')
    })

    it('shows nothing about it for a plug-in that is on its own', async () => {
      await show()
      expect(host.textContent).not.toContain('Needs:')
      expect(host.textContent).not.toContain('Needed by')
    })

    it('warns before uninstalling a plug-in that others need, naming those that are on', async () => {
      api.plugins.mockResolvedValue([base, adapter, idle])
      await show()
      act(() => [...card('Base provider').querySelectorAll('button')].find((b) => b.textContent?.includes('Uninstall'))!.click())
      expect(document.querySelector('[role="dialog"]')!.textContent).toContain('Adapter needs it and will stop.')
    })

    it('names several plug-ins that need the one to uninstall, and says nothing when none does', async () => {
      const second: PluginInfo = { ...adapter, id: 'idle', name: 'Idle', enabled: true, requires: ['base'], waitingFor: [], waitingReason: null }
      api.plugins.mockResolvedValue([base, adapter, second])
      await show()
      act(() => [...card('Base provider').querySelectorAll('button')].find((b) => b.textContent?.includes('Uninstall'))!.click())
      expect(document.querySelector('[role="dialog"]')!.textContent).toContain('Adapter, Idle need it and will stop.')
    })

    it('does not warn when the plug-in is not needed', async () => {
      await show()
      act(() => button('Uninstall…').click())
      expect(document.querySelector('[role="dialog"]')!.textContent).not.toContain('will stop')
    })
  })

  describe('menu items', () => {
    const talker: PluginInfo = {
      ...failed,
      id: 'talker',
      name: 'Talker',
      enabled: true,
      status: 'ok',
      check: null,
      runtimeErrors: [],
      extends: ['menu.item'],
      menuItems: [
        { id: 'talk', label: 'Talk to a deck', shortcut: 'CommandOrControl+Shift+T' },
        { id: 'plain', label: 'Plain', shortcut: null }
      ]
    }
    const runButtons = (): HTMLButtonElement[] => [...host.querySelectorAll('button')].filter((b) => b.textContent?.includes('Run'))

    afterEach(() => registry.clear())

    it('lists the items with their shortcut and a Run button that runs the registered handler', async () => {
      const run = vi.fn()
      registrationsFor('talker', ['menu.item'], registry, ['talk']).menuItem({ id: 'talk', run })
      api.plugins.mockResolvedValue([talker])
      await show()
      const text = host.textContent ?? ''
      expect(text).toContain('Talk to a deck')
      expect(text).toContain('Ctrl+Shift+T')
      expect(text).toContain('Plain')
      expect(runButtons()).toHaveLength(2)
      await act(() => Promise.resolve(runButtons()[0].click()))
      expect(run).toHaveBeenCalledTimes(1)
    })

    it('disables Run while the plug-in is not working', async () => {
      api.plugins.mockResolvedValue([{ ...talker, enabled: false, status: 'disabled' }])
      await show()
      expect(runButtons().map((b) => b.disabled)).toEqual([true, true])
    })

    it('shows nothing for a plug-in without items', async () => {
      await show()
      expect(host.textContent).not.toContain('Menu items')
      expect(runButtons()).toHaveLength(0)
    })
  })

  it('tells the enforced permissions of an api 2 plug-in apart from what it only says', async () => {
    api.plugins.mockResolvedValue([{ ...failed, api: 2, permissions: ['cards.read', 'cards.delete', 'network'] }])
    await show()
    const text = host.textContent ?? ''
    expect(text).toContain('May do in BrainSpace')
    expect(text).toContain('Read your decks and cards')
    expect(text).toContain('Delete your decks and cards')
    expect(text).toContain('Says it also')
    expect(text).toContain('Says it connects to the internet')
    expect(text).toContain('Full access to the decks, cards and notes in BrainSpace.')
    expect(text).toContain('Its window part is not limited yet. These permissions apply to its script only:')
  })

  it('says that an api 1 plug-in has full access to the decks, cards and notes, and no check note', async () => {
    api.plugins.mockResolvedValue([{ ...failed, permissions: ['cards', 'network'] }])
    await show()
    expect(host.textContent).toContain('Full access to the decks, cards and notes in BrainSpace.')
    expect(host.textContent).toContain(PROGRAM_NOTE)
    expect(host.textContent).not.toContain('Checked by BrainSpace')
  })


  it('says that a script outside the sandbox is refused other calls, and what it could still do', async () => {
    api.plugins.mockResolvedValue([{ ...failed, api: 2, hasUi: false, permissions: ['cards.read', 'files'] }])
    await show()
    expect(host.textContent).toContain(PROGRAM_NOTE)
    expect(host.textContent).toContain('BrainSpace refuses other calls of its script, but the script could read BrainSpace’s files directly.')
    expect(host.textContent).toContain('Says it reads and writes files on this computer')
    expect(host.textContent).not.toContain('Its window part is not limited yet')
    expect(host.textContent).not.toContain('sandbox')
  })

  it('says that a script in the sandbox can do only what is listed', async () => {
    api.plugins.mockResolvedValue([{ ...failed, api: 2, hasUi: false, permissions: ['cards.read'] }])
    await show()
    expect(host.textContent).toContain(SANDBOX_NOTE)
    expect(host.textContent).toContain('Read your decks and cards')
    expect(host.textContent).not.toContain('Full access')
    expect(host.textContent).not.toContain('Says it also')
    expect(host.textContent).not.toContain('ordinary program')
  })

  it('names the hosts a script in the sandbox can connect to', async () => {
    api.plugins.mockResolvedValue([{ ...failed, api: 2, hasUi: false, permissions: ['net:api.openai.com'] }])
    await show()
    expect(host.textContent).toContain('Its script runs in a sandbox: it cannot reach your files or other programs, and on the internet only the hosts listed here.')
    expect(host.textContent).toContain('Connect to api.openai.com')
    expect(host.textContent).not.toContain(SANDBOX_NOTE)
    expect(host.textContent).not.toContain('Says it also')
    expect(host.textContent).not.toContain('ordinary program')
  })

  it('does not call a plug-in limited whose script runs in the sandbox but which has a window part', async () => {
    api.plugins.mockResolvedValue([{ ...failed, api: 2, permissions: ['cards.read'] }])
    await show()
    expect(host.textContent).toContain('Full access to the decks, cards and notes in BrainSpace.')
    expect(host.textContent).toContain('Its script runs in a sandbox. Its window part is not limited yet. These permissions apply to its script only:')
    expect(host.textContent).not.toContain(SANDBOX_NOTE)
    expect(host.textContent).toContain('Says it also')
  })

  it('shows no permission block for a plug-in whose manifest cannot be read', async () => {
    api.plugins.mockResolvedValue([{ ...failed, api: 0, permissions: [] }])
    await show()
    expect(host.textContent).not.toContain('May do in BrainSpace')
    expect(host.textContent).not.toContain('Says it also')
  })

  it('says that a plug-in without declared permissions is not thereby limited', async () => {
    api.plugins.mockResolvedValue([{ ...failed, permissions: [] }])
    await show()
    expect(host.textContent).toContain('Declares nothing')
    expect(host.textContent).not.toContain('Nothing beyond its own parts of the app')
  })

  describe('installing', () => {
    const dialog = (): HTMLElement => document.querySelector<HTMLElement>('[role="dialog"]')!
    const inDialog = (text: string): HTMLButtonElement =>
      [...dialog().querySelectorAll('button')].find((b) => b.textContent === text) as HTMLButtonElement
    const choose = async (what: 'file' | 'folder' = 'file'): Promise<void> => {
      await show()
      await act(() => Promise.resolve(button(`Install from ${what}`).click()))
    }

    it('shows what was chosen before anything is installed: warning, declarations and what changes', async () => {
      api.pluginStage.mockResolvedValue(preview)
      await choose()
      expect(document.getElementById(dialog().getAttribute('aria-labelledby')!)?.textContent).toBe('Install Voice quiz 1.3.0?')
      const text = dialog().textContent ?? ''
      expect(text).toContain('by Ada')
      expect(text).toContain('Study by voice.')
      expect(text).toContain('A plug-in is a program. It can do anything you can do on this computer')
      expect(text).toContain('Install it only if you trust who made it. BrainSpace cannot check that.')
      expect(text).toContain('What the plug-in can do')
      expect(text).toContain('A page of its own, for example a new study mode')
      expect(text).toContain('Says it reads and changes your decks and cards, and may read notes and write over their text')
      expect(text).toContain('Update from 1.2.0 to 1.3.0')
      expect(dialog().querySelector('[class*="newlyDeclared"]')!.textContent).toBe('Newly declared: Says it connects to the internet')
      expect(api.pluginInstall).not.toHaveBeenCalled()
    })

    it('tells the enforced permissions of an api 2 plug-in from what it only says', async () => {
      api.pluginStage.mockResolvedValue({ ...preview, api: 2, permissions: ['cards.read', 'network'], installed: { version: '1.2.0', permissions: ['cards'] }, newPermissions: ['network'] })
      await choose()
      const text = dialog().textContent ?? ''
      expect(text).toContain('May do in BrainSpace')
      expect(text).toContain('Read your decks and cards')
      expect(text).toContain('Says it also')
      expect(text).toContain('Says it connects to the internet')
      expect(text).toContain('Full access to the decks, cards and notes in BrainSpace.')
      expect(text).toContain('Its window part is not limited yet. These permissions apply to its script only:')
      expect(dialog().querySelector('[class*="newlyDeclared"]')!.textContent).toBe('Newly declared: Says it connects to the internet')
    })

    it('shows the hosts before the install, and one that an update adds as new', async () => {
      api.pluginStage.mockResolvedValue({ ...preview, api: 2, hasUi: false, permissions: ['net:api.openai.com', 'net:files.example.com'], newPermissions: ['net:files.example.com'] })
      await choose()
      expect(dialog().textContent).toContain('Connect to api.openai.com')
      expect(dialog().querySelector('[class*="newlyDeclared"]')!.textContent).toBe('Newly declared: Connect to files.example.com')
    })

    it('says that an api 1 plug-in has full access to the decks, cards and notes', async () => {
      api.pluginStage.mockResolvedValue(preview)
      await choose()
      expect(dialog().textContent).toContain('Full access to the decks, cards and notes in BrainSpace.')
      expect(dialog().textContent).not.toContain('Checked by BrainSpace')
    })

    it('warns that a plug-in is a program unless all of it runs in the sandbox', async () => {
      const sandboxed = { ...preview, api: 2, permissions: ['cards.read'] as const, hasUi: false, hasBackend: true }
      const warnsFor = async (staged: object): Promise<boolean> => {
        api.pluginStage.mockResolvedValue(staged)
        await choose()
        const warned = dialog().textContent.includes('A plug-in is a program.')
        await act(() => Promise.resolve(inDialog('Cancel').click()))
        return warned
      }
      expect(await warnsFor(sandboxed)).toBe(false)
      expect(await warnsFor({ ...sandboxed, permissions: ['net:api.openai.com'] })).toBe(false)
      expect(await warnsFor({ ...sandboxed, hasUi: true })).toBe(true)
      expect(await warnsFor({ ...sandboxed, permissions: ['cards.read', 'network'] })).toBe(true)
      expect(await warnsFor({ ...sandboxed, api: 1, permissions: [] })).toBe(true)
    })

    it('says so when there is no author, and marks nothing as new for a plug-in that is not an update', async () => {
      api.pluginStage.mockResolvedValue({ ...preview, author: '', installed: null, newPermissions: ['cards', 'network'] })
      await choose()
      expect(dialog().textContent).toContain('No author given')
      expect(dialog().textContent).not.toContain('Update from')
      expect(dialog().querySelector('[class*="newlyDeclared"]')).toBeNull()
    })

    it('stages a folder with the folder button', async () => {
      api.pluginStageFolder.mockResolvedValue(preview)
      await choose('folder')
      expect(api.pluginStage).not.toHaveBeenCalled()
      expect(dialog()).not.toBeNull()
    })

    it('removes the unpacked plug-in when the user cancels, and installs nothing', async () => {
      api.pluginStage.mockResolvedValue(preview)
      await choose()
      await act(() => Promise.resolve(inDialog('Cancel').click()))
      expect(api.pluginDiscardStaged).toHaveBeenCalledWith('abc123')
      expect(api.pluginInstall).not.toHaveBeenCalled()
      expect(document.querySelector('[role="dialog"]')).toBeNull()
    })

    it('treats Escape as cancel', async () => {
      api.pluginStage.mockResolvedValue(preview)
      await choose()
      await act(() => Promise.resolve(dialog().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))))
      expect(api.pluginDiscardStaged).toHaveBeenCalledWith('abc123')
      expect(document.querySelector('[role="dialog"]')).toBeNull()
    })

    it('shows nothing when the file dialog was cancelled', async () => {
      await choose()
      expect(document.querySelector('[role="dialog"]')).toBeNull()
      expect(api.pluginDiscardStaged).not.toHaveBeenCalled()
    })

    it('installs the staged plug-in and shows the result', async () => {
      api.pluginStage.mockResolvedValue(preview)
      await choose()
      await act(() => Promise.resolve(inDialog('Install').click()))
      expect(api.pluginInstall).toHaveBeenCalledWith('abc123')
      expect(api.pluginDiscardStaged).not.toHaveBeenCalled()
      expect(document.querySelector('[role="dialog"]')).toBeNull()
      expect(host.textContent).toContain('Voice quiz was updated from 1.2.0 to 1.3.0.')
    })

    it('says that a failed update was rolled back', async () => {
      const result: InstallResult = { ...installed, ok: false, error: 'It crashed' }
      api.pluginStage.mockResolvedValue(preview)
      api.pluginInstall.mockResolvedValue(result)
      await choose()
      await act(() => Promise.resolve(inDialog('Install').click()))
      expect(host.textContent).toContain('rolled back')
      expect(host.textContent).toContain('1.2.0 is still installed')
      expect(host.textContent).toContain('It crashed')
    })
  })

  it('words each outcome of an install', () => {
    const base = { id: 'p', name: 'P', version: '2', previousVersion: null }
    expect(installMessage({ ...base, updated: false, ok: true }).text).toBe('P 2 was installed and passed its checks.')
    expect(installMessage({ ...base, updated: true, previousVersion: '1', ok: true }).text).toBe('P was updated from 1 to 2.')
    expect(installMessage({ ...base, updated: false, ok: false, error: 'x' })).toMatchObject({ ok: false, detail: 'x' })
  })
})
