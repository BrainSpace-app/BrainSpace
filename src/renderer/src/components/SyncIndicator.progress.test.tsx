// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { SyncProgress } from '../../../shared/spaceActivity'
import type { SyncPlaceStatus, SyncStatus } from '../../../shared/sync'
import { SyncIndicator } from './SyncIndicator'

const loaded = vi.hoisted(() => ({ progress: 0 }))
vi.mock('./SyncProgress', async (original) => {
  loaded.progress++
  return original()
})

const MB = 1024 * 1024
const NONE: SyncPlaceStatus = { target: null, encrypted: false, state: 'off', lastSync: null, error: null, pending: false, unreadable: 0, fingerprint: null, skipped: [], locked: null, asksAfterStart: false, signedOut: false }
const SERVER: SyncPlaceStatus = { ...NONE, target: { kind: 'server', url: 'https://sync.example.org', user: 'ada' }, state: 'idle', lastSync: 1 }
const statusWith = (server: Partial<SyncPlaceStatus>): SyncStatus => ({ cloud: NONE, server: { ...SERVER, ...server }, library: { files: true, cloudApp: null, folderMissing: false, left: [] } })
const syncing = (progress: SyncProgress | null): SyncStatus => statusWith({ state: 'syncing', progress })
const at = (done: number, total: number, remainingMs: number | null): SyncProgress => ({ phase: 'downloading', done: done * MB, total: total * MB, remainingMs })

let root: Root
let host: HTMLElement
let send: (status: SyncStatus) => void
let calls: string[]

const show = async (first: SyncStatus): Promise<void> => {
  const known: Record<string, unknown> = {
    syncStatus: () => Promise.resolve(first),
    onSyncStatus: (handler: typeof send) => {
      send = handler
      return () => {}
    }
  }
  ;(window as unknown as { api: unknown }).api = new Proxy(known, {
    get: (api, name: string) => {
      calls.push(name)
      return api[name]
    }
  })
  await act(async () => {
    root.render(<SyncIndicator onOpen={() => {}} />)
    await Promise.resolve()
  })
}
const tell = async (status: SyncStatus): Promise<void> => {
  await act(async () => {
    send(status)
    await vi.dynamicImportSettled()
  })
}
const announced = (): string => host.querySelector('[role=status]')!.textContent
const ring = (): number | null => {
  const share = host.querySelector('[data-progress]')?.getAttribute('data-progress')
  return share ? Number(share) : null
}

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  calls = []
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

it('loads no ring and asks for nothing else without sync, nor for a short sync', async () => {
  await show({ ...statusWith({}), server: NONE })
  expect(host.textContent).toBe('')
  await tell(statusWith({}))
  await tell(syncing(null))
  expect(host.textContent).toBe('Syncing…')
  expect(ring()).toBeNull()
  expect(loaded.progress).toBe(0)
  expect(new Set(calls)).toEqual(new Set(['syncStatus', 'onSyncStatus']))
})

it('shows the ring and the time left of a longer sync, and is done with both at the end', async () => {
  await show(syncing(null))
  await tell(syncing(at(3, 120, null)))
  expect(host.textContent).toContain('Syncing…')
  await tell(syncing(at(30, 120, 125_000)))
  expect(ring()).toBe(25)
  expect(host.textContent).toContain('Syncing · about 3 min left')
  expect(host.textContent).toContain('Downloading 30.0 MB of 120.0 MB')
  await tell(statusWith({}))
  expect(ring()).toBeNull()
  expect(host.textContent).toBe('Synced')
})

it('never turns the ring back when more turns out to be left', async () => {
  await show(syncing(at(60, 120, 60_000)))
  await tell(syncing(at(60, 120, 60_000)))
  await tell(syncing(at(62, 200, 90_000)))
  expect(ring()).toBe(50)
  await tell(syncing(at(120, 200, 40_000)))
  expect(ring()).toBe(60)
})

it('announces that it syncs, not each step', async () => {
  await show(syncing(null))
  const region = host.querySelector('[role=status]')
  const before = announced()
  for (const done of [10, 20, 30]) await tell(syncing(at(done, 120, (120 - done) * 3_000)))
  expect(host.querySelector('[role=status]')).toBe(region)
  expect(announced()).toBe(before)
})
