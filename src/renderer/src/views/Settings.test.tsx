// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { BrainSpaceApi, VersionInfo } from '../../../shared/api'
import type { PluginInfo } from '../../../shared/plugins'
import { DEFAULT_APPEARANCE, type Appearance } from '../appearance'
import { Dialog, DialogContent, DialogTitle } from '../components/shadcn/dialog'
import { setPluginInfos } from '../plugins/info'
import { registrationsFor, registry } from '../plugins/registry'
import { Settings, type SettingsSectionId } from './Settings'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root
let host: HTMLElement
let opener: HTMLButtonElement
const onClose = vi.fn()
const onChange = vi.fn()
const exportAll = vi.fn(() => Promise.resolve(null))
let appInfo: VersionInfo = { version: '1.2.3', commit: null }

beforeEach(() => {
  vi.clearAllMocks()
  appInfo = { version: '1.2.3', commit: null }
  registry.clear()
  setPluginInfos([])
  window.api = {
    notesFolder: () => Promise.resolve('/Notes'),
    exportCsv: exportAll,
    plugins: () => Promise.resolve([]),
    appInfo: () => Promise.resolve(appInfo),
    onPluginsChanged: () => () => {}
  } as Partial<BrainSpaceApi> as BrainSpaceApi
  opener = document.createElement('button')
  document.body.append(opener)
  opener.focus()
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  opener.remove()
  registry.clear()
})

async function show(nested = false, appearance: Appearance = DEFAULT_APPEARANCE, initialSection?: SettingsSectionId): Promise<void> {
  await act(() => Promise.resolve(root.render(<>
    <Settings
      decks={[]}
      appearance={appearance}
      onChange={onChange}
      onImportDeckFile={vi.fn()}
      onClose={onClose}
      initialSection={initialSection}
      reload={() => Promise.resolve()}
      notify={vi.fn()}
    />
    {nested && (
      <Dialog open onOpenChange={nestedClose}>
        <DialogContent aria-describedby={undefined}>
          <DialogTitle>Import deck</DialogTitle>Import preview
        </DialogContent>
      </Dialog>
    )}
  </>)))
}

const nestedClose = vi.fn()
const button = (label: string): HTMLButtonElement => {
  const found = [...document.querySelectorAll('button')].find((element) =>
    element.textContent === label || element.getAttribute('aria-label') === label)
  if (!found) throw new Error(`Missing button: ${label}`)
  return found
}

const tab = (label: string): HTMLButtonElement => {
  const found = [...document.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((element) => element.textContent === label)
  if (!found) throw new Error(`Missing tab: ${label}`)
  return found
}

it('opens an accessible overlay, switches sections, and keeps the existing actions', async () => {
  await show()
  const dialog = document.querySelector('[role="dialog"]')!
  expect(document.getElementById(dialog.getAttribute('aria-labelledby')!)?.textContent).toBe('Settings')
  expect(dialog.getAttribute('aria-modal')).toBe('true')
  expect(dialog.contains(document.activeElement)).toBe(true)
  expect(dialog.textContent).toContain('Themes')
  act(() => button('Reset appearance').click())
  expect(onChange).toHaveBeenCalledWith(DEFAULT_APPEARANCE)
  await act(() => { button('Data & storage').click(); return Promise.resolve() })
  expect(dialog.textContent).not.toContain('Accent color')
  expect(button('Data & storage').getAttribute('aria-selected')).toBe('true')
  expect(dialog.textContent).toContain('Where notes, files and spaces are kept')
  await act(() => { button('Export all cards (CSV)').click(); return Promise.resolve() })
  expect(exportAll).toHaveBeenCalledWith(null)
  act(() => button('Close settings').click())
  expect(onClose).toHaveBeenCalledOnce()
})

it('contains keyboard focus and restores it to the opener on unmount', async () => {
  await show()
  const dialog = document.querySelector('[role="dialog"]')!
  const controls = [...dialog.querySelectorAll<HTMLButtonElement>('button')]
  controls.at(-1)!.focus()
  act(() => { controls.at(-1)!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })) })
  expect(document.activeElement).toBe(controls[0])
  act(() => { controls[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true })) })
  expect(document.activeElement).toBe(controls.at(-1))
  await act(() => Promise.resolve(root.render(null)))
  await new Promise((resolve) => setTimeout(resolve, 5))
  expect(document.activeElement).toBe(opener)
})

it('dismisses on Escape, but not a click inside', async () => {
  await show()
  act(() => { document.querySelector('[role="dialog"]')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })) })
  expect(onClose).not.toHaveBeenCalled()
  act(() => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
  expect(onClose).toHaveBeenCalledTimes(1)
})

it('leaves Settings open when Escape dismisses a dialog above it', async () => {
  await show(true)
  act(() => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
  expect(nestedClose).toHaveBeenCalledOnce()
  expect(onClose).not.toHaveBeenCalled()
})

it('saves theme and color selections through the existing appearance callback', async () => {
  await show()
  act(() => button('Dark').click())
  expect(onChange).toHaveBeenLastCalledWith({ theme: 'dark' })
  act(() => button('Customize colors').click())
  act(() => button('Blue').click())
  expect(onChange).toHaveBeenLastCalledWith({ accent: '#2f7cf6' })
})

it('preserves a custom sidebar width until a preset is selected with the keyboard', async () => {
  await show(false, { ...DEFAULT_APPEARANCE, sidebarWidth: 300 })
  const trigger = [...document.querySelectorAll<HTMLButtonElement>('[role="combobox"]')].find((element) =>
    document.getElementById(element.getAttribute('aria-labelledby')!)?.textContent === 'Sidebar width')!
  expect(trigger.textContent).toContain('Custom (300px)')
  expect(onChange).not.toHaveBeenCalled()
  await act(() => {
    trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    return Promise.resolve()
  })
  const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((element) => element.textContent === 'Wide')!
  expect(option).toBeDefined()
  act(() => {
    option.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
  })
  expect(onChange).toHaveBeenLastCalledWith({ sidebarWidth: 340 })
  expect(onClose).not.toHaveBeenCalled()
})

it('persists the scheduling switch and displays the resulting status', async () => {
  const setEnabled = vi.fn((enabled: boolean) => Promise.resolve({ enabled, last: null }))
  window.api = {
    appInfo: () => Promise.resolve(appInfo),
    fsrsFit: () => Promise.resolve({ enabled: false, last: null }),
    setFsrsFitEnabled: setEnabled
  } as Partial<BrainSpaceApi> as BrainSpaceApi
  await show()
  await act(() => { button('Study defaults').click(); return Promise.resolve() })
  const toggle = document.querySelector<HTMLButtonElement>('[role="switch"]')!
  expect(toggle.getAttribute('aria-checked')).toBe('false')
  expect(document.getElementById(toggle.getAttribute('aria-labelledby')!)?.textContent).toBe('Fit to my answers')
  await act(() => { toggle.click(); return Promise.resolve() })
  expect(setEnabled).toHaveBeenCalledWith(true)
  expect(toggle.getAttribute('aria-checked')).toBe('true')
  expect(document.querySelector('[role="dialog"]')!.textContent).toContain('Not fitted yet')
})

it('applies a named palette without changing color mode or layout', async () => {
  await show(false, { ...DEFAULT_APPEARANCE, theme: 'dark', sidebarWidth: 300 })
  act(() => button('Ocean').click())
  expect(onChange).toHaveBeenLastCalledWith({ background: '#4a9be8', accent: '#2f7cf6' })
  await show(false, { ...DEFAULT_APPEARANCE, theme: 'dark', background: '#4a9be8', accent: '#2f7cf6' })
  expect(button('Ocean').getAttribute('aria-checked')).toBe('true')
  expect(button('Dark').getAttribute('aria-checked')).toBe('true')
})

it('keeps existing custom colors and can return to the default palette', async () => {
  await show(false, { ...DEFAULT_APPEARANCE, background: '#123456', accent: '#abcdef' })
  expect(document.querySelector('[role="dialog"]')!.textContent).toContain('Custom colors')
  expect(onChange).not.toHaveBeenCalled()
  act(() => button('BrainSpace').click())
  expect(onChange).toHaveBeenLastCalledWith({ background: null, accent: null })
})

const samplePlugin: PluginInfo = {
  id: 'sample',
  name: 'Sample',
  version: '1.0.0',
  api: 1,
  author: '',
  description: 'Adds samples.',
  icon: null,
  extends: ['settings'],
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
  themes: []
}

const tabLabels = (): (string | null)[] =>
  [...document.querySelectorAll('[role="tablist"][aria-label="Settings sections"] [role="tab"]')].map((element) => element.textContent)

const registerSettings = (pluginId: string, id: string, title: string, body: string): void =>
  registrationsFor(pluginId, ['settings'], registry).settings({ id, title, render: () => body })

it('gives each plug-in with settings its own page below the Plug-ins manager', async () => {
  window.api.plugins = () => Promise.resolve([samplePlugin])
  registerSettings('sample', 'main', 'Sample settings', 'Sample body')
  registerSettings('sample', 'more', 'More settings', 'More body')
  registerSettings('other', 'main', 'Other settings', 'Other body')
  await show(false, DEFAULT_APPEARANCE, 'plugins')
  expect(tabLabels()).toEqual([
    'Appearance', 'Study defaults', 'Spaces', 'Sync', 'Integrations', 'Plug-ins', 'Sample', 'other', 'Data & storage'
  ])
  const panel = (): string => document.querySelector('[role="tabpanel"]')!.textContent
  expect(panel()).toContain('Install from file…')
  expect(panel()).not.toContain('Sample body')

  act(() => tab('Sample').click())
  expect(tab('Sample').getAttribute('aria-selected')).toBe('true')
  expect(panel()).toContain('Adds samples.')
  expect(panel()).toContain('Sample body')
  expect(panel()).toContain('More body')
  expect(panel()).not.toContain('Other body')
  expect(panel()).not.toContain('Install from file…')

  act(() => { tab('Sample').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })) })
  expect(document.activeElement).toBe(tab('other'))
  expect(panel()).toContain('Other body')
})

it('shows the Plug-ins manager when the plug-in of the open page goes away', async () => {
  registerSettings('sample', 'main', 'Sample settings', 'Sample body')
  await show()
  expect(tabLabels()).toContain('sample')
  act(() => tab('sample').click())
  await act(() => { registry.removePlugin('sample'); return Promise.resolve() })
  expect(tabLabels()).not.toContain('sample')
  expect(tab('Plug-ins').getAttribute('aria-selected')).toBe('true')
  expect(document.querySelector('[role="tabpanel"]')!.textContent).toContain('No plug-ins installed')
})

it('opens directly in the requested settings section', async () => {
  await show(false, DEFAULT_APPEARANCE, 'data')
  expect(button('Data & storage').getAttribute('aria-selected')).toBe('true')
  expect(document.querySelector('[role="dialog"]')!.textContent).toContain('Where notes, files and spaces are kept')
})

it('navigates settings tabs with arrow, Home, and End keys', async () => {
  await show()
  const appearance = button('Appearance')
  appearance.focus()
  act(() => { appearance.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })) })
  expect(document.activeElement).toBe(button('Study defaults'))
  expect(button('Study defaults').getAttribute('aria-selected')).toBe('true')

  act(() => { button('Study defaults').dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true })) })
  expect(document.activeElement).toBe(button('Data & storage'))
  expect(button('Data & storage').getAttribute('aria-selected')).toBe('true')

  act(() => { button('Data & storage').dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true })) })
  expect(document.activeElement).toBe(appearance)
  expect(appearance.getAttribute('aria-selected')).toBe('true')
})

it('dismisses on Escape even when focus is on document.body', async () => {
  await show()
  document.body.focus()
  act(() => { document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
  expect(onClose).toHaveBeenCalledTimes(1)
})

it('shows the app version, with the git commit when the main process gives one', async () => {
  await show()
  const sidebar = document.querySelector('[role="tablist"]')!.parentElement!
  expect(sidebar.textContent).toContain('BrainSpace 1.2.3')
  expect(sidebar.textContent).not.toContain('(')
  act(() => root.unmount())
  root = createRoot(host)
  appInfo = { version: '1.2.3', commit: 'abc1234' }
  await show()
  expect(document.querySelector('[role="tablist"]')!.parentElement!.textContent).toContain('BrainSpace 1.2.3 (abc1234)')
})
