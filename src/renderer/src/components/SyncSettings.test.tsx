// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SyncStatus } from '../../../shared/sync'
import { SyncSettings } from './SyncSettings'

const OFF: SyncStatus = { target: null, encrypted: false, state: 'off', lastSync: null, error: null, pending: false, unreadable: 0, skipped: [], locked: null, asksAfterStart: false }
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
    syncConnect: vi.fn(() => Promise.resolve({ status: { ...OFF, target: FOLDER, encrypted: true, state: 'idle', lastSync: 1 }, recoveryKey: 'AAAA-BBBB' })),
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
    expect(api.syncDisconnect).toHaveBeenCalled()
    expect(host.textContent).toContain('Keeps your decks')
  })

  it('asks for the sync password after a start on a device without a keychain', async () => {
    act(() => root.unmount())
    const locked = { ...OFF, target: FOLDER, encrypted: true, state: 'idle' as const, lastSync: 1, asksAfterStart: true }
    api.syncStatus.mockResolvedValue({ ...locked, locked: { syncPassword: true, webdavPassword: false } })
    api.syncUnlock = vi.fn(() => Promise.resolve({ ...locked, locked: null }))
    root = createRoot(host)
    act(() => root.render(<SyncSettings notify={() => {}} />))
    await flush()
    expect(host.textContent).toContain('BrainSpace keeps no passwords on this device')
    expect(host.querySelector('input[placeholder="WebDAV password"]')).toBeNull()
    expect(button('Unlock').disabled).toBe(true)
    await type('Sync password or recovery key', 'correct horse battery')
    await click('Unlock')
    expect(api.syncUnlock).toHaveBeenCalledWith({ password: 'correct horse battery', webdavPassword: null })
    expect(host.textContent).not.toContain('BrainSpace keeps no passwords on this device')
    expect(host.textContent).toContain('after each start it asks for the sync password')
  })

  it('says so when the keychain did not give the keys', async () => {
    act(() => root.unmount())
    api.syncStatus.mockResolvedValue({ ...OFF, target: FOLDER, encrypted: true, state: 'error', lastSync: 1, locked: { syncPassword: true, webdavPassword: false } })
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
    api.syncStatus.mockResolvedValue({ ...OFF, target: { ...PLUGIN, label: 'Memory', pluginName: 'Memory store', problem }, state: 'error', lastSync: 1, error: problem })
    root = createRoot(host)
    act(() => root.render(<SyncSettings notify={() => {}} />))
    await flush()
    expect(host.textContent).toContain('Memory (plug-in Memory store)')
    expect(host.textContent?.split(problem)).toHaveLength(2)
    expect(button('Stop syncing…')).toBeTruthy()
  })
})
