// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrainSpaceApi } from '../../../shared/api'
import type { InstallResult, PluginInfo } from '../../../shared/plugins'
import { setPluginInfos } from '../plugins/info'
// the shadcn components import their styles through the "@" alias, which the Node test run does not know
vi.mock('../components/shadcn/alert', async () => (await import('../plugins/shadcnTesting')).alert)
vi.mock('../components/shadcn/button', async () => (await import('../plugins/shadcnTesting')).button)
vi.mock('../components/shadcn/spinner', async () => (await import('../plugins/shadcnTesting')).spinner)

import { installMessage, Plugins } from './Plugins'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const failed: PluginInfo = {
  id: 'voice',
  name: 'Voice quiz',
  version: '1.2.0',
  author: 'Ada',
  description: 'Study by voice.',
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
  hasUi: true,
  hasBackend: true
}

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
    pluginInstall: vi.fn(() => Promise.resolve(null)),
    pluginInstallFolder: vi.fn(() => Promise.resolve(null))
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
    expect(text).toContain('Connects to the internet')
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

  it('shows the result of an install', async () => {
    const result: InstallResult = { id: 'voice', name: 'Voice quiz', version: '1.3.0', updated: true, previousVersion: '1.2.0', ok: false, error: 'It crashed' }
    api.pluginInstall.mockResolvedValue(result)
    await show()
    await act(() => Promise.resolve(button('Install from file').click()))
    expect(host.textContent).toContain('rolled back')
    expect(host.textContent).toContain('1.2.0 is still installed')
    expect(host.textContent).toContain('It crashed')
  })

  it('words each outcome of an install', () => {
    const base = { id: 'p', name: 'P', version: '2', previousVersion: null }
    expect(installMessage({ ...base, updated: false, ok: true }).text).toBe('P 2 was installed and passed its checks.')
    expect(installMessage({ ...base, updated: true, previousVersion: '1', ok: true }).text).toBe('P was updated from 1 to 2.')
    expect(installMessage({ ...base, updated: false, ok: false, error: 'x' })).toMatchObject({ ok: false, detail: 'x' })
  })
})
