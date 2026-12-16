import { expect, it } from 'vitest'
import type { SyncPlaceStatus } from '../../../shared/sync'
import { syncState } from './SyncIndicator'

const place = (patch: Partial<SyncPlaceStatus>): SyncPlaceStatus =>
  ({ target: null, encrypted: true, state: 'off', lastSync: null, error: null, pending: false, ...patch }) as SyncPlaceStatus
const folder = { kind: 'folder', path: '/x' } as const

it('says nothing while sync is not set up, and a failure beats being up to date', () => {
  expect(syncState({ cloud: place({}), server: place({}) })).toBeNull()
  expect(syncState({ cloud: place({ target: folder, state: 'idle' }), server: place({}) })).toBe('synced')
  expect(syncState({ cloud: place({ target: folder, state: 'error' }), server: place({ target: folder, state: 'idle' }) })).toBe('failed')
  expect(syncState({ cloud: place({ target: folder, state: 'error' }), server: place({ target: folder, state: 'syncing' }) })).toBe('syncing')
})
