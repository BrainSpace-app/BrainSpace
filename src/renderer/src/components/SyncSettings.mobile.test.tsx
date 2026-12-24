// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { SyncPlaceStatus } from '../../../shared/sync'
import { SyncSettings } from './SyncSettings'

vi.mock('../platform', async (original) => ({ ...(await original<typeof import('../platform')>()), isMobile: true }))

const NONE: SyncPlaceStatus = { target: null, encrypted: false, state: 'off', lastSync: null, error: null, pending: false, unreadable: 0, fingerprint: null, skipped: [], locked: null, asksAfterStart: false, signedOut: false }

let root: Root
let host: HTMLElement

beforeEach(async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  ;(window as unknown as { api: unknown }).api = {
    plugins: vi.fn(() => Promise.resolve([])),
    onPluginsChanged: vi.fn(() => () => {}),
    syncStatus: vi.fn(() => Promise.resolve({ cloud: NONE, server: NONE })),
    onSyncStatus: vi.fn(() => () => {})
  }
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => {
    root.render(<SyncSettings notify={() => {}} />)
    await Promise.resolve()
  })
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

it('offers a folder and WebDAV on the phone, but no sync server or plug-in storage', () => {
  expect(host.textContent).toContain('A folder')
  expect(host.textContent).toContain('or a WebDAV server such as Nextcloud. BrainSpace works')
  expect(host.textContent?.toLowerCase()).not.toContain('sync server')
  expect(host.textContent).not.toContain('plug-in')
  expect(host.querySelector('input[placeholder="https://sync.example.org"]')).toBeNull()
})
