// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { PluginInfo } from '../../../shared/plugins'
import { setPluginInfos } from '../plugins/info'
import { registry } from '../plugins/registry'
import { MissingPlugin } from './MissingPlugin'

let host: HTMLElement
let root: Root
const onOpenPlugins = vi.fn()

const show = async (infos: Partial<PluginInfo>[], pluginName?: string): Promise<string> => {
  window.api = { plugins: () => Promise.resolve(infos) } as unknown as typeof window.api
  await act(async () => {
    root.render(<MissingPlugin pluginId="word-cloud" pluginName={pluginName} onOpenPlugins={onOpenPlugins} />)
    await Promise.resolve()
  })
  return host.querySelector('p')?.textContent ?? ''
}

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  registry.clear()
  setPluginInfos([])
})

const info = (rest: Partial<PluginInfo>): Partial<PluginInfo> => ({ id: 'word-cloud', name: 'Cloud of words', enabled: true, status: 'ok', hasUi: true, waitingReason: null, ...rest })

it('names a plug-in that is not installed as it was called where the widget was added', async () => {
  expect(await show([], 'Cloud of words')).toBe('Cloud of wordsThis plug-in is not installed here.')
  act(() => host.querySelector('button')!.click())
  expect(onOpenPlugins).toHaveBeenCalledOnce()
})

it('makes a name of the id for a widget that was added without one', async () => {
  expect(await show([])).toBe('Word cloudThis plug-in is not installed here.')
})

it('says why an installed plug-in does not show', async () => {
  expect(await show([info({ enabled: false, status: 'disabled' })])).toBe('Cloud of wordsThis plug-in is turned off.')
})

it('says that a failed plug-in failed', async () => {
  expect(await show([info({ enabled: false, status: 'failed' })])).toContain('failed its check')
})

it('says nothing while the plug-in starts', async () => {
  expect(await show([info({ status: 'checking' })])).toBe('')
  act(() => setPluginInfos([info({}) as PluginInfo]))
  expect(host.textContent).toBe('')
  act(() => registry.markLoaded('word-cloud'))
  expect(host.textContent).toContain('does not have this widget')
})

it('says that a plug-in without a window part does not have the widget', async () => {
  expect(await show([info({ hasUi: false })])).toContain('does not have this widget')
})
