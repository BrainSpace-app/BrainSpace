// @vitest-environment happy-dom
import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { BrainSpaceApi, UpdateInfo } from '../../../shared/api'
import { UpdateNotice } from './UpdateNotice'
import { UpdateSettings } from './UpdateSettings'

const ready: UpdateInfo = { version: '1.0.1', url: 'https://github.com/release', security: false, ready: true }
const api = {
  checkForUpdate: vi.fn<BrainSpaceApi['checkForUpdate']>(),
  checkForUpdateNow: vi.fn<BrainSpaceApi['checkForUpdateNow']>(),
  installUpdate: vi.fn<BrainSpaceApi['installUpdate']>(),
  openExternal: vi.fn<BrainSpaceApi['openExternal']>()
}

let host: HTMLElement
let root: Root

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  api.installUpdate.mockResolvedValue()
  api.openExternal.mockResolvedValue()
  window.api = api as unknown as BrainSpaceApi
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.resetAllMocks()
  vi.unstubAllGlobals()
})

const show = (node: ReactNode) => act(() => Promise.resolve(root.render(node)))
const button = (name: string) => [...host.querySelectorAll('button')].find((b) => b.textContent === name)
const click = (name: string) => act(() => Promise.resolve(button(name)!.click()))

it('offers to restart once the update is ready, and says that it restarts', async () => {
  api.checkForUpdate.mockResolvedValue(ready)
  await show(<UpdateNotice />)
  expect(host.textContent).toContain('BrainSpace 1.0.1 is ready to install.')
  await click('What’s new')
  expect(api.openExternal).toHaveBeenCalledWith(ready.url)
  await click('Restart and update')
  expect(api.installUpdate).toHaveBeenCalledOnce()
  expect(button('Restarting…')!.disabled).toBe(true)
})

it('hides a ready update until the next start', async () => {
  api.checkForUpdate.mockResolvedValue(ready)
  await show(<UpdateNotice />)
  await click('Later')
  expect(host.textContent).toBe('')
  await show(<UpdateNotice key="next start" />)
  expect(button('Restart and update')).toBeDefined()
})

it('links to the release when the app cannot install it', async () => {
  api.checkForUpdate.mockResolvedValue({ ...ready, ready: false })
  await show(<UpdateNotice />)
  expect(button('Restart and update')).toBeUndefined()
  expect(button('View release')).toBeDefined()
})

it('tells an up-to-date app from a check that failed', async () => {
  await show(<UpdateSettings />)
  api.checkForUpdateNow.mockResolvedValueOnce(null)
  await click('Check now')
  expect(host.textContent).toContain('You have the latest version.')
  api.checkForUpdateNow.mockRejectedValueOnce(new Error('offline'))
  await click('Check now')
  expect(host.textContent).toContain('Could not check for updates.')
})

it('installs the update that the check in Settings found', async () => {
  await show(<UpdateSettings />)
  api.checkForUpdateNow.mockResolvedValueOnce(ready)
  await click('Check now')
  await click('Restart and update')
  expect(api.installUpdate).toHaveBeenCalledOnce()
})
