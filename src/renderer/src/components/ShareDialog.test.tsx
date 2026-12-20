// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { DeckInfo } from '../../../shared/api'
import type { SyncPerson, SyncShare } from '../../../shared/sync'
import { ShareDialog } from './ShareDialog'

const INFO: SyncShare = {
  available: true,
  reason: null,
  me: 'ada',
  role: 'owner',
  members: [
    { name: 'ada', role: 'owner', state: 'member', fingerprintWords: null, fingerprint: null, verified: false, keyChanged: false },
    { name: 'bob', role: 'write', state: 'member', fingerprintWords: 'apple banana', fingerprint: 'B0B0-B0B0', verified: false, keyChanged: false }
  ],
  meFingerprintWords: 'cherry date',
  pendingRemovals: []
}
const person = (name: string): SyncPerson => ({ name, fingerprint: `${name}-code`, fingerprintWords: `${name} words`, previous: null, previousWords: null, verified: false, changed: false })

let root: Root
let api: Record<string, ReturnType<typeof vi.fn>>

const flush = (): Promise<void> => act(async () => {
  await Promise.resolve()
  await Promise.resolve()
})
const button = (label: string): HTMLButtonElement => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === label)!
const typeName = async (value: string): Promise<void> => {
  const input = document.querySelector<HTMLInputElement>('input[placeholder="User name on the sync server"]')!
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await flush()
}

beforeEach(async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  api = { syncShareInfo: vi.fn(() => Promise.resolve(INFO)), syncVerifyMember: vi.fn(() => Promise.resolve(INFO)) }
  ;(window as unknown as { api: unknown }).api = api
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() => root.render(<ShareDialog deck={{ id: 7, name: 'Biology' } as DeckInfo} notify={() => {}} onClose={() => {}} />))
  await flush()
})

afterEach(() => {
  act(() => root.unmount())
  document.body.innerHTML = ''
})

it('verifies the key whose words it shows', async () => {
  act(() => button('Verify').click())
  await flush()
  expect(api.syncVerifyMember).toHaveBeenCalledWith(7, 'bob', true, 'B0B0-B0B0')
})

it('drops the answer of a lookup for a name that was changed since', async () => {
  let answer: (found: SyncPerson) => void = () => {}
  api.syncSharePerson = vi.fn(() => new Promise<SyncPerson>((resolve) => (answer = resolve)))
  await typeName('alice')
  act(() => button('Find').click())
  await typeName('bob')
  answer(person('alice'))
  await flush()
  expect(document.body.textContent).not.toContain('alice words')
})

it('offers to finish a removal whose rekey did not complete', async () => {
  act(() => root.unmount())
  api.syncShareInfo = vi.fn(() => Promise.resolve({ ...INFO, pendingRemovals: ['bob'] }))
  api.syncRetryRekey = vi.fn(() => Promise.resolve(INFO))
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() => root.render(<ShareDialog deck={{ id: 7, name: 'Biology' } as DeckInfo} notify={() => {}} onClose={() => {}} />))
  await flush()
  expect(document.body.textContent).toContain('Removal of bob is not finished')
  act(() => button('Finish it now').click())
  await flush()
  expect(api.syncRetryRekey).toHaveBeenCalledWith(7)
})
