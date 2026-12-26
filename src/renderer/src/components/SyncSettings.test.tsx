// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SyncPlaceStatus, SyncStatus } from '../../../shared/sync'
import { SharedSpacesContext } from '../sharedSpaces'
import { SyncSettings } from './SyncSettings'

const NONE: SyncPlaceStatus = { target: null, encrypted: false, state: 'off', lastSync: null, error: null, pending: false, unreadable: 0, fingerprint: null, skipped: [], locked: null, asksAfterStart: false, signedOut: false }
const OFF: SyncStatus = { cloud: NONE, server: NONE, library: { files: true, cloudApp: null, folderMissing: false, left: [] } }
const SERVER = { kind: 'server' as const, url: 'https://sync.example.org', user: 'ada' }
const FOLDER = { kind: 'folder' as const, path: '/cloud/BrainSpace' }

const PLUGIN = { kind: 'plugin' as const, pluginId: 'store', targetId: 'mem' }
const STORE = { id: 'store', name: 'Memory store', status: 'ok', syncTargets: [{ id: 'mem', label: 'Memory' }] }

let root: Root
let host: HTMLElement
let api: Record<string, ReturnType<typeof vi.fn>>

const flush = (): Promise<void> => act(async () => {
  await Promise.resolve()
  await Promise.resolve()
})
const button = (label: string): HTMLButtonElement => [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === label)!
const click = async (label: string): Promise<void> => {
  act(() => button(label).click())
  await flush()
}
const type = (placeholder: string, value: string): Promise<void> => typeInto(host.querySelector<HTMLInputElement>(`input[placeholder="${placeholder}"]`)!, value)
const typeInto = async (input: HTMLInputElement, value: string): Promise<void> => {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await flush()
}

beforeEach(async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  api = {
    plugins: vi.fn(() => Promise.resolve([STORE, { ...STORE, id: 'off', name: 'Off store', status: 'disabled' }])),
    onPluginsChanged: vi.fn(() => () => {}),
    syncInspect: vi.fn(() => Promise.resolve({ target: PLUGIN, exists: false, encrypted: false })),
    syncStatus: vi.fn(() => Promise.resolve(OFF)),
    onSyncStatus: vi.fn(() => () => {}),
    syncChooseFolder: vi.fn(() => Promise.resolve({ target: FOLDER, exists: false, encrypted: false })),
    syncConnect: vi.fn(() => Promise.resolve({ status: { ...OFF, cloud: { ...NONE, target: FOLDER, encrypted: true, state: 'idle', lastSync: 1 } }, recoveryKey: 'AAAA-BBBB' })),
    syncDisconnect: vi.fn(() => Promise.resolve(OFF)),
    copyText: vi.fn(() => Promise.resolve())
  }
  ;(window as unknown as { api: unknown }).api = api
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() => root.render(<SyncSettings notify={() => {}} />))
  await flush()
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

describe('the Sync settings', () => {
  it('warns before signing out that shared spaces end on the other devices with the cloud storage too', async () => {
    const render = async (cloud: SyncPlaceStatus): Promise<void> => {
      api.syncStatus.mockResolvedValue({ ...OFF, cloud, server: { ...NONE, target: SERVER, encrypted: true, state: 'idle', lastSync: 1 } })
      act(() => root.unmount())
      root = createRoot(host)
      const spaces = [{ doc: 's-00000000', path: 'Algebra', role: 'owner' as const, owner: 'ada', members: [] }]
      const shared = { spaces, dialog: null, watch: () => () => {}, leaving: null, mayLeave: () => Promise.resolve(true), share: () => {}, join: () => {}, close: () => {}, mayRemove: () => true }
      act(() => root.render(<SharedSpacesContext.Provider value={shared}><SyncSettings notify={() => {}} /></SharedSpacesContext.Provider>))
      await flush()
      await click('Sign out…')
    }
    await render({ ...NONE, target: FOLDER, state: 'idle', lastSync: 1 })
    expect(host.textContent).toContain('also on the other devices that use your cloud storage')
    await render(NONE)
    expect(host.textContent).not.toContain('also on the other devices')
  })

  it('turns syncing notes and files off, and names what stays on this device', async () => {
    expect(host.textContent).not.toContain('Sync notes and files')
    const cloud = { ...NONE, target: FOLDER, state: 'idle' as const, lastSync: 1 }
    api.syncConnect.mockResolvedValueOnce({ status: { ...OFF, cloud, library: { ...OFF.library, left: [{ path: 'Film.mov', reason: 'larger than 50 MB' }] } }, recoveryKey: null })
    api.syncSetFiles = vi.fn(() => Promise.resolve({ ...OFF, cloud, library: { files: false, cloudApp: 'iCloud Drive', folderMissing: true, left: [] } }))
    await click('Choose folder…')
    await click('Start syncing without encryption')
    expect(host.textContent).toContain('1 item is not synced')
    expect(host.textContent).toContain('Film.mov: larger than 50 MB')
    const toggle = [...host.querySelectorAll<HTMLButtonElement>('button[role="switch"]')].at(-1)!
    expect(toggle.getAttribute('aria-checked')).toBe('true')
    act(() => toggle.click())
    await flush()
    expect(api.syncSetFiles).toHaveBeenCalledWith(false)
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    expect(host.textContent).toContain('Your notes folder is in iCloud Drive')
    expect(host.textContent).toContain('cannot be found')
  })

  it('asks before what was kept from a shared space goes to storage without encryption', async () => {
    const cloud = { ...NONE, target: FOLDER, state: 'idle' as const, lastSync: 1 }
    const status = { ...OFF, cloud, library: { ...OFF.library, heldBack: ['Algebra'], emptied: [{ path: 'Physics', files: 6, decks: 1, cards: 0 }] } }
    api.syncConnect.mockResolvedValueOnce({ status, recoveryKey: null })
    api.syncSendHeldBack = vi.fn(() => Promise.resolve({ ...OFF, cloud }))
    await click('Choose folder…')
    await click('Start syncing without encryption')
    expect(host.textContent).toContain('what you kept from Algebra is not sent there')
    expect(host.textContent).toContain('6 notes and files and 1 deck disappeared from the shared space Physics')
    expect(api.syncSendHeldBack).not.toHaveBeenCalled()
    await click('Send without encryption')
    expect(api.syncSendHeldBack).toHaveBeenCalledOnce()
    expect(host.textContent).not.toContain('Algebra')
  })

  it('starts an encrypted sync in a chosen folder and shows the recovery key once', async () => {
    expect(host.textContent).toContain('Keeps your decks')
    await click('Choose folder…')
    expect(host.textContent).toContain('/cloud/BrainSpace')
    expect(host.textContent).toContain('Nothing is here yet')
    expect(host.textContent).toContain('stored on the sync target unencrypted')
    expect(button('Start syncing without encryption').disabled).toBe(false)

    act(() => host.querySelector<HTMLButtonElement>('button[role="switch"]')!.click())
    expect(host.textContent).not.toContain('stored on the sync target unencrypted')
    expect(button('Start syncing').disabled).toBe(true)
    await type('Choose a sync password', 'too short')
    await type('Repeat it', 'too short')
    expect(host.textContent).toContain('At least 10 characters')
    expect(button('Start syncing').disabled).toBe(true)
    await type('Choose a sync password', 'correct horse battery')
    await type('Repeat it', 'other')
    expect(host.textContent).toContain('The two passwords differ')
    await type('Repeat it', 'correct horse battery')
    await click('Suggest one')
    const suggested = [...host.querySelectorAll('code')].at(-1)?.textContent ?? ''
    expect(suggested).toMatch(/^[a-z]+(-[a-z]+){5}$/)
    expect(button('Start syncing').disabled).toBe(false)
    await type('Choose a sync password', 'correct horse battery')
    expect(host.textContent).not.toContain(suggested)
    await type('Repeat it', 'correct horse battery')
    await click('Start syncing')

    expect(api.syncConnect).toHaveBeenCalledWith({ target: FOLDER, password: 'correct horse battery' })
    expect(host.textContent).toContain('AAAA-BBBB')
    expect(host.textContent).toContain('Encrypted with your sync password')
    await click('I have saved it')
    expect(host.textContent).not.toContain('AAAA-BBBB')

    await click('Stop syncing…')
    await click('Stop syncing')
    expect(api.syncDisconnect).toHaveBeenCalledWith('cloud')
    expect(host.textContent).toContain('Keeps your decks')
  })

  it('asks for the sync password after a start on a device without a keychain', async () => {
    act(() => root.unmount())
    const place = { ...NONE, target: FOLDER, encrypted: true, state: 'idle' as const, lastSync: 1, asksAfterStart: true }
    api.syncStatus.mockResolvedValue({ ...OFF, cloud: { ...place, locked: { syncPassword: true, webdavPassword: false } } })
    api.syncUnlock = vi.fn(() => Promise.resolve({ ...OFF, cloud: { ...place, locked: null } }))
    root = createRoot(host)
    act(() => root.render(<SyncSettings notify={() => {}} />))
    await flush()
    expect(host.textContent).toContain('BrainSpace keeps no passwords on this device')
    expect(host.querySelector('input[placeholder="WebDAV password"]')).toBeNull()
    expect(button('Unlock').disabled).toBe(true)
    await type('Sync password or recovery key', 'correct horse battery')
    await click('Unlock')
    expect(api.syncUnlock).toHaveBeenCalledWith('cloud', { password: 'correct horse battery', webdavPassword: null })
    expect(host.textContent).not.toContain('BrainSpace keeps no passwords on this device')
    expect(host.textContent).toContain('after each start it asks for the sync password')
  })

  it('signs a signed-out device in again without disconnecting', async () => {
    act(() => root.unmount())
    const place = { ...NONE, target: SERVER, encrypted: true, state: 'error' as const, lastSync: 1, error: 'This device is signed out of the sync server. Sign in again to keep syncing.' }
    api.syncStatus.mockResolvedValue({ ...OFF, server: { ...place, signedOut: true } })
    let signedIn: (status: SyncStatus) => void = () => {}
    api.syncSignInAgain = vi.fn(() => new Promise<SyncStatus>((resolve) => (signedIn = resolve)))
    api.syncStopSignIn = vi.fn(() => Promise.resolve())
    api.syncSessions = vi.fn(() => Promise.resolve([]))
    api.syncInvitations = vi.fn(() => Promise.resolve([]))
    api.syncBlocked = vi.fn(() => Promise.resolve([]))
    api.syncIdentities = vi.fn(() => Promise.resolve({ password: true, identities: [] }))
    api.syncServerInfo = vi.fn(() => Promise.resolve({ url: SERVER.url, local: true, registration: false, providers: [], registrationMode: null, features: [] }))
    api.syncStorage = vi.fn(() => Promise.resolve({ usedBytes: 0, quotaBytes: 0, decks: [] }))
    root = createRoot(host)
    act(() => root.render(<SyncSettings notify={() => {}} />))
    await flush()
    expect(host.textContent).toContain('This device is signed out of the sync server.')
    expect(host.textContent).not.toContain('Sign in again to keep syncing.')
    await click('Sign in again…')
    expect(api.syncSignInAgain).toHaveBeenCalledWith('browser')
    expect(host.textContent).toContain('Waiting for you to sign in…')
    await click('Cancel')
    expect(api.syncStopSignIn).toHaveBeenCalled()
    act(() => signedIn({ ...OFF, server: { ...place, state: 'idle', error: null } }))
    await flush()
    expect(api.syncDisconnect).not.toHaveBeenCalled()
    expect(host.textContent).not.toContain('This device is signed out of the sync server.')
  })

  it('signs in to a BrainSpace server and sets the sync password there', async () => {
    api.syncServerInfo = vi.fn(() => Promise.resolve({ url: SERVER.url, local: true, registration: false, providers: [{ id: 'company', name: 'Company', available: true }], registrationMode: null }))
    api.syncSignIn = vi.fn(() => Promise.resolve({ target: SERVER, exists: false, encrypted: true }))
    api.syncConnect.mockResolvedValueOnce({ status: { ...OFF, server: { ...NONE, target: SERVER, encrypted: true, state: 'idle', lastSync: 1, fingerprint: '1A2B-3C4D-5E6F-7A8B' } }, recoveryKey: 'CCCC-DDDD' })
    // the server has a section of its own, next to the one for a folder or WebDAV
    expect(host.textContent).toContain('together with the sync through a folder, WebDAV or a plug-in’s storage')
    await type('https://sync.example.org', 'sync.example.org')
    await click('Check')
    expect(host.textContent).toContain('with your email and password, through Company')
    await click('Sign in…')
    expect(api.syncSignIn).toHaveBeenCalledWith('sync.example.org', 'browser')
    expect(host.textContent).toContain('ada')
    expect(host.textContent).toContain('It is not the password of your account')
    // a server is always encrypted: no switch, and no start without a password
    expect(host.querySelector('button[role="switch"]')).toBeNull()
    expect(button('Start syncing').disabled).toBe(true)
    await type('Choose a sync password', 'correct horse battery')
    await type('Repeat it', 'correct horse battery')
    await click('Start syncing')
    expect(api.syncConnect).toHaveBeenLastCalledWith({ target: SERVER, password: 'correct horse battery' })
    expect(host.textContent).toContain('CCCC-DDDD')
    expect(host.textContent).toContain('1A2B-3C4D-5E6F-7A8B')
    expect(host.textContent).toContain('https://sync.example.org (ada)')
    // the folder can still be set up
    expect(button('Choose folder…')).toBeTruthy()
  })

  it('keeps the address while a sign-in is under way', async () => {
    api.syncServerInfo = vi.fn(() => Promise.resolve({ url: SERVER.url, local: true, registration: false, providers: [], registrationMode: null }))
    api.syncSignIn = vi.fn(() => new Promise(() => {}))
    await type('https://sync.example.org', 'sync.example.org')
    await click('Check')
    await click('Sign in…')
    expect(host.querySelector<HTMLInputElement>('input[placeholder="https://sync.example.org"]')!.disabled).toBe(true)
  })

  it('loads the account of a locked server once it is unlocked', async () => {
    let emit: (status: SyncStatus) => void = () => {}
    const locked: SyncStatus = { ...OFF, server: { ...NONE, target: SERVER, encrypted: true, state: 'idle', lastSync: 1, locked: { syncPassword: true, webdavPassword: false } } }
    api.syncStatus.mockResolvedValue(locked)
    api.onSyncStatus = vi.fn((listener: (status: SyncStatus) => void) => {
      emit = listener
      return () => {}
    })
    for (const name of ['syncSessions', 'syncInvitations', 'syncBlocked']) api[name] = vi.fn(() => Promise.resolve([]))
    api.syncIdentities = vi.fn(() => Promise.resolve({ password: true, identities: [] }))
    api.syncServerInfo = vi.fn(() => Promise.resolve({ url: SERVER.url, local: true, registration: false, providers: [], registrationMode: null }))
    api.syncStorage = vi.fn(() => Promise.resolve({ usedBytes: 2048, quotaBytes: 0, decks: [] }))
    act(() => root.unmount())
    root = createRoot(host)
    act(() => root.render(<SyncSettings notify={() => {}} />))
    await flush()
    expect(api.syncSessions).not.toHaveBeenCalled()
    expect(api.syncStorage).not.toHaveBeenCalled()
    act(() => emit({ ...locked, server: { ...locked.server, locked: null } }))
    await flush()
    await flush()
    expect(api.syncSessions).toHaveBeenCalled()
    expect(api.syncIdentities).toHaveBeenCalled()
    expect(host.textContent).toContain('(no limit)')
  })

  it('shows both when cloud storage and a server are set up, and disconnects one of them', async () => {
    const BOTH: SyncStatus = {
      ...OFF,
      cloud: { ...NONE, target: FOLDER, state: 'idle', lastSync: 1 },
      server: { ...NONE, target: SERVER, encrypted: true, state: 'error', lastSync: 1, error: 'The server cannot be reached.', fingerprint: '1A2B-3C4D-5E6F-7A8B' }
    }
    api.syncStatus.mockResolvedValue(BOTH)
    api.syncDisconnect.mockResolvedValue({ ...BOTH, server: NONE })
    act(() => root.unmount())
    root = createRoot(host)
    act(() => root.render(<SyncSettings notify={() => {}} />))
    await flush()
    expect([...host.querySelectorAll('h2')].map((h) => h.textContent)).toEqual(['Sync', 'Sync server', 'Notes and files'])
    expect(host.textContent).toContain('/cloud/BrainSpace')
    expect(host.textContent).toContain('Up to date')
    expect(host.textContent).toContain('https://sync.example.org (ada)')
    expect(host.textContent).toContain('The server cannot be reached.')

    const leave = [...host.querySelectorAll('button')].filter((b) => b.textContent?.trim() === 'Stop syncing…')
    expect(leave).toHaveLength(1)
    const heading = [...host.querySelectorAll('h2')].find((h) => h.textContent === 'Sync server')
    expect(heading?.closest('[data-slot="card-header"]')?.textContent).toContain('Sign out…')
    await click('Sign out…')
    expect(host.textContent).toContain('keeps syncing through your cloud storage')
    expect(api.syncDisconnect).not.toHaveBeenCalled()
    await click('Sign out')
    expect(api.syncDisconnect).toHaveBeenCalledWith('server')
    expect(host.textContent).toContain('/cloud/BrainSpace')
    expect(host.textContent).toContain('A BrainSpace sync server keeps your decks')
  })

  it('says so when the keychain did not give the keys', async () => {
    act(() => root.unmount())
    api.syncStatus.mockResolvedValue({ ...OFF, cloud: { ...NONE, target: FOLDER, encrypted: true, state: 'error', lastSync: 1, locked: { syncPassword: true, webdavPassword: false } } })
    root = createRoot(host)
    act(() => root.render(<SyncSettings notify={() => {}} />))
    await flush()
    expect(host.textContent).toContain('The keychain did not give BrainSpace the sync’s keys')
    expect(host.textContent).not.toContain('no keychain to use')
  })

  it('connects to WebDAV as the user that was checked last', async () => {
    const URL = 'https://cloud.example.org/dav'
    api.syncInspect = vi.fn((target: { url: string; user: string }) => Promise.resolve({ target: { kind: 'webdav', url: target.url, user: target.user, password: '' }, exists: false, encrypted: false }))
    await click('WebDAV')
    await type('https://cloud.example.org/remote.php/dav/files/you/BrainSpace', URL)
    const user = host.querySelector<HTMLInputElement>('input[autocomplete="off"]')!
    await typeInto(user, 'wrong')
    await type('An app password, if your server offers them', 'app password')
    await click('Check')
    expect(button('Start syncing without encryption')).toBeTruthy()
    await typeInto(user, 'ada')
    expect(button('Start syncing without encryption')).toBeUndefined()
    await click('Check')
    await click('Start syncing without encryption')
    expect(api.syncConnect).toHaveBeenLastCalledWith({ target: { kind: 'webdav', url: URL, user: 'ada', password: 'app password' }, password: null, unencrypted: true })
  })

  it('asks for the password of an encrypted target and sends none for a plain new one', async () => {
    api.syncChooseFolder.mockResolvedValueOnce({ target: FOLDER, exists: true, encrypted: true })
    await click('Choose folder…')
    expect(host.textContent).toContain('encrypted BrainSpace data')
    expect(button('Connect and merge').disabled).toBe(true)
    await type('Sync password or recovery key', 'pw')
    await click('Connect and merge')
    expect(api.syncConnect).toHaveBeenLastCalledWith({ target: FOLDER, password: 'pw' })
  })

  it('says that a target without a password is not encrypted, and connects to it only when asked to', async () => {
    api.syncChooseFolder.mockResolvedValueOnce({ target: FOLDER, exists: true, encrypted: false })
    await click('Choose folder…')
    expect(host.textContent).toContain('it is not encrypted')
    expect(host.textContent).toContain('stored on the sync target unencrypted')
    expect(button('Connect and merge')).toBeUndefined()
    await click('Connect without encryption')
    expect(api.syncConnect).toHaveBeenLastCalledWith({ target: FOLDER, password: null, unencrypted: true })
  })

  it('offers the targets of plug-ins that are on, and connects through the chosen one', async () => {
    expect(button('Memory')).toBeTruthy()
    expect(host.textContent).not.toContain('Off store')
    await click('Memory')
    expect(host.textContent).toContain('Provided by the plug-in Memory store')
    await click('Check')
    expect(api.syncInspect).toHaveBeenCalledWith(PLUGIN)
    await click('Start syncing without encryption')
    expect(api.syncConnect).toHaveBeenLastCalledWith({ target: PLUGIN, password: null, unencrypted: true })
  })

  it('shows why a chosen target whose plug-in is off does not sync, once, and offers to stop syncing', async () => {
    act(() => root.unmount())
    const problem = 'The sync target “Memory” comes from the plug-in Memory store, which is not running.'
    api.syncStatus.mockResolvedValue({ ...OFF, cloud: { ...NONE, target: { ...PLUGIN, label: 'Memory', pluginName: 'Memory store', problem }, state: 'error', lastSync: 1, error: problem } })
    root = createRoot(host)
    act(() => root.render(<SyncSettings notify={() => {}} />))
    await flush()
    expect(host.textContent).toContain('Memory (plug-in Memory store)')
    expect(host.textContent?.split(problem)).toHaveLength(2)
    expect(button('Stop syncing…')).toBeTruthy()
  })
})
