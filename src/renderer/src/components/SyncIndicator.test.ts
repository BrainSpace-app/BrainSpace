import { expect, it } from 'vitest'
import type { SyncPlaceStatus } from '../../../shared/sync'
import { syncState } from './SyncIndicator'

const place = (patch: Partial<SyncPlaceStatus>): SyncPlaceStatus =>
  ({ target: null, encrypted: true, state: 'off', lastSync: 1, error: null, pending: false, locked: null, unreadable: 0, skipped: [], ...patch }) as SyncPlaceStatus
const library = { files: true, cloudApp: null, folderMissing: false, left: [] }
const folder = { kind: 'folder', path: '/x' } as const

it('says nothing while sync is not set up, and a failure beats being up to date', () => {
  expect(syncState({ cloud: place({}), server: place({}), library })).toBeNull()
  expect(syncState({ cloud: place({ target: folder, state: 'idle' }), server: place({}), library })).toBe('synced')
  expect(syncState({ cloud: place({ target: folder, state: 'error' }), server: place({ target: folder, state: 'idle' }), library })).toBe('failed')
  expect(syncState({ cloud: place({ target: folder, state: 'error' }), server: place({ target: folder, state: 'syncing' }), library })).toBe('syncing')
})

it('does not say synced for a place that is locked, has changes waiting or never synced', () => {
  const state = (patch: Partial<SyncPlaceStatus>) => syncState({ cloud: place({ target: folder, state: 'idle', ...patch }), server: place({}), library })
  expect(state({ locked: { syncPassword: true, webdavPassword: false } })).toBe('locked')
  expect(state({ pending: true })).toBe('waiting')
  expect(state({ lastSync: null })).toBe('waiting')
})

it('does not say synced while files on the target could not be read, or entries from other devices were left out', () => {
  const state = (patch: Partial<SyncPlaceStatus>) => syncState({ cloud: place({ target: folder, state: 'idle', ...patch }), server: place({}), library })
  expect(state({ unreadable: 2 })).toBe('waiting')
  expect(state({ skipped: ['a card of the deck “Verbs”: its note type is unknown'] })).toBe('partial')
})

it('says partly synced while the notes folder cannot be found', () => {
  expect(syncState({ cloud: place({ target: folder, state: 'idle' }), server: place({}), library: { ...library, folderMissing: true } })).toBe('partial')
})
