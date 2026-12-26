// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { BrainSpaceApi } from '../../../shared/api'
import type { RegistryPlugin } from '../../../shared/pluginRegistry'
import type { InstallPreview, PluginInfo } from '../../../shared/plugins'
import { PluginBrowser } from './PluginBrowser'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const voice: RegistryPlugin = {
  id: 'voice',
  name: 'Voice quiz',
  version: '1.2.0',
  author: 'Ada',
  description: 'Study by voice.',
  tags: ['speech'],
  extends: ['page'],
  permissions: ['network'],
  repository: 'https://github.com/someone/voice',
  size: 10,
  deprecated: false,
  unavailable: null
}
const atlas: RegistryPlugin = { ...voice, id: 'atlas', name: 'Atlas', author: 'Bo', description: 'Maps.', tags: [], permissions: [] }
const preview = { token: 't', id: 'voice' } as InstallPreview

let host: HTMLElement
let root: Root
let api: Record<string, ReturnType<typeof vi.fn>>
let onStaged: ReturnType<typeof vi.fn<(preview: InstallPreview) => void>>
let notify: ReturnType<typeof vi.fn<(message: string) => void>>

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  api = {
    pluginRegistry: vi.fn(() => Promise.resolve([atlas, voice])),
    pluginStageFromRegistry: vi.fn(() => Promise.resolve(preview)),
    openExternal: vi.fn(() => Promise.resolve())
  }
  window.api = api as unknown as BrainSpaceApi
  onStaged = vi.fn()
  notify = vi.fn()
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

const show = async (installed: Partial<PluginInfo>[] = []): Promise<void> => {
  await act(() => Promise.resolve(root.render(<PluginBrowser installed={installed as PluginInfo[]} notify={notify} onStaged={onStaged} />)))
  await act(() => Promise.resolve())
}
const button = (name: string): HTMLButtonElement | undefined =>
  [...host.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') ?? b.textContent?.trim()) === name)
const click = (name: string): Promise<void> => act(() => Promise.resolve(button(name)!.click()))
const names = (): (string | null)[] => [...host.querySelectorAll('section')].map((s) => s.getAttribute('aria-label'))

it('lists the plug-ins and hands a downloaded one over for the confirmation', async () => {
  await show()
  expect(names()).toEqual(['Atlas', 'Voice quiz'])
  expect(host.textContent).toContain('Says it connects to the internet')
  await click('Install Voice quiz')
  expect(api.pluginStageFromRegistry).toHaveBeenCalledWith('voice')
  expect(onStaged).toHaveBeenCalledWith(preview)
})

it('finds plug-ins by every word in name, author, description or tags', async () => {
  await show()
  const input = host.querySelector('input')!
  const search = (text: string): void =>
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
  search('ada SPEECH ')
  expect(names()).toEqual(['Voice quiz'])
  search('nothing')
  expect(names()).toEqual([])
  expect(host.textContent).toContain('No plug-in matches')
})

it('offers an update only for an older installed version', async () => {
  await show([{ id: 'voice', version: '1.1.0' }, { id: 'atlas', version: '1.2.0' }])
  expect(button('Update Voice quiz')).toBeDefined()
  expect(host.textContent).toContain('Version 1.1.0 is installed.')
  expect(button('Install Atlas')).toBeUndefined()
  expect(host.querySelector('section[aria-label="Atlas"]')!.textContent).toContain('Installed')
})

it('says why a plug-in cannot be installed instead of offering it', async () => {
  api.pluginRegistry.mockResolvedValue([{ ...voice, unavailable: 'Needs BrainSpace 9.0.0 or newer. This is 0.4.1.' }])
  await show()
  expect(button('Install Voice quiz')).toBeUndefined()
  expect(host.textContent).toContain('Needs BrainSpace 9.0.0')
})

it('shows why the registry did not load, and tries again', async () => {
  api.pluginRegistry.mockRejectedValueOnce(new Error('Check your internet connection.'))
  await show()
  expect(host.textContent).toContain('Check your internet connection.')
  await click('Retry')
  expect(names()).toEqual(['Atlas', 'Voice quiz'])
})

it('reports a failed download and offers it again', async () => {
  api.pluginStageFromRegistry.mockRejectedValue(new Error('not the one listed'))
  await show()
  await click('Install Voice quiz')
  expect(notify).toHaveBeenCalledWith('not the one listed', 'error')
  expect(onStaged).not.toHaveBeenCalled()
  expect(button('Install Voice quiz')!.disabled).toBe(false)
})
