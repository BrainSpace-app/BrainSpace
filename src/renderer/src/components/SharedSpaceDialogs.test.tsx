// @vitest-environment happy-dom
import { act, useEffect } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SharedSpaceInfo, SharedSpaceInvite, SharedSpaceMember, SharedSpaceSummary } from '../../../shared/sharedSpaces'
import type { SyncStatus } from '../../../shared/sync'
import { loadSettings, reloadSettings } from '../settings'
import { SharedSpacesContext, useSharedSpacesState, type SharedSpacesState } from '../sharedSpaces'
import { SharedSpaceDialogs } from './SharedSpaceDialogs'

const member = (name: string, more: Partial<SharedSpaceMember> = {}): SharedSpaceMember => ({
  name,
  role: 'write',
  state: 'member',
  me: false,
  here: false,
  fingerprintWords: `${name} words`,
  fingerprint: `${name}-code`,
  verified: false,
  keyChanged: false,
  ...more
})
const INFO: SharedSpaceInfo = {
  path: 'Uni/Algebra',
  shared: true,
  reason: null,
  me: 'ada',
  role: 'owner',
  owner: 'ada',
  members: [member('ada', { role: 'owner', me: true }), member('bob', { here: true })],
  links: [],
  canLink: true,
  pendingRemovals: []
}
const INVITE: SharedSpaceInvite = { serverUrl: 'https://sync.example.org', next: 'join', connectedTo: null, name: 'Algebra', owner: 'ada', role: 'write', path: null }
const LINK = 'https://sync.example.org/join/1f#k3y'
const status = (url: string | null): SyncStatus => ({ server: { target: url && { kind: 'server', url, user: 'bob' }, locked: null, signedOut: false } }) as unknown as SyncStatus

let root: Root
let api: Record<string, ReturnType<typeof vi.fn>>
let state: SharedSpacesState
let onStatus: Set<(status: SyncStatus) => void>
const notify = vi.fn()
const onSettings = vi.fn()
const onOpen = vi.fn()
const onMoved = vi.fn()

function Host() {
  const shared = useSharedSpacesState(notify)
  useEffect(() => {
    state = shared
  })
  return (
    <SharedSpacesContext.Provider value={shared}>
      <SharedSpaceDialogs notify={notify} reload={() => Promise.resolve()} onSettings={onSettings} onOpen={onOpen} onMoved={onMoved} />
    </SharedSpacesContext.Provider>
  )
}

const flush = (): Promise<void> =>
  act(async () => {
    for (let i = 0; i < 8; i++) await Promise.resolve()
  })
const find = (label: string): HTMLElement | undefined =>
  [...document.querySelectorAll<HTMLElement>('button, [role=menuitem]')].find((b) => (b.getAttribute('aria-label') ?? b.textContent?.trim()) === label)
const press = async (label: string): Promise<void> => {
  const button = find(label)
  expect(button, label).toBeDefined()
  act(() => button!.click())
  await flush()
}
const text = (): string => document.body.textContent ?? ''
const type = async (label: string, value: string): Promise<void> => {
  const input = [...document.querySelectorAll('input')].find((i) => i.getAttribute('aria-label') === label || i.closest('label')?.textContent?.includes(label))!
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await flush()
}
const submit = async (): Promise<void> => {
  act(() => void document.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
  await flush()
}
const share = async (info: Partial<SharedSpaceInfo> = {}): Promise<void> => {
  api.sharedSpaceInfo.mockResolvedValue({ ...INFO, ...info })
  act(() => state.share('Uni/Algebra'))
  await flush()
}

beforeEach(async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  vi.clearAllMocks()
  onStatus = new Set()
  api = {
    sharedSpaces: vi.fn(() => Promise.resolve([] as SharedSpaceSummary[])),
    onSharedSpaces: vi.fn(() => () => {}),
    onSyncStatus: vi.fn((handler: (status: SyncStatus) => void) => {
      onStatus.add(handler)
      return () => onStatus.delete(handler)
    }),
    syncStatus: vi.fn(() => Promise.resolve(status(null))),
    settings: vi.fn(() => Promise.resolve({})),
    noteTree: vi.fn(() => Promise.resolve([{ kind: 'folder', path: 'Uni', name: 'Uni', children: [] }])),
    moveNote: vi.fn(() => Promise.resolve('Uni/Algebra')),
    copyText: vi.fn(() => Promise.resolve()),
    sharedSpaceInfo: vi.fn(),
    shareSpace: vi.fn(() => Promise.resolve(INFO)),
    sharedSpacePerson: vi.fn((name: string) => Promise.resolve({ name, fingerprint: 'seen-code', fingerprintWords: 'river stone', previous: null, previousWords: null, verified: false, changed: false })),
    sharedSpaceAdd: vi.fn(() => Promise.resolve(INFO)),
    sharedSpaceSetRole: vi.fn(() => Promise.resolve(INFO)),
    sharedSpaceRemove: vi.fn(() => Promise.resolve(INFO)),
    sharedSpaceCreateLink: vi.fn(() => Promise.resolve({ ...INFO, links: [{ id: 'a', role: 'write', createdAt: 1, expiresAt: null, usesLeft: null, url: LINK }] })),
    sharedSpaceRevokeLink: vi.fn(() => Promise.resolve(INFO)),
    sharedSpaceLeave: vi.fn(() => Promise.resolve()),
    sharedSpaceOpenLink: vi.fn(() => Promise.resolve(INVITE)),
    sharedSpaceJoin: vi.fn(() => Promise.resolve({ doc: 's-00000000', path: 'Algebra' }))
  }
  ;(window as unknown as { api: unknown }).api = api
  await loadSettings()
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() => root.render(<Host />))
  await flush()
})

afterEach(() => {
  act(() => root.unmount())
  document.body.innerHTML = ''
})

describe('sharing', () => {
  it('shares only after a click, and then offers a link', async () => {
    await share({ shared: false, role: null, members: [] })
    expect(api.shareSpace).not.toHaveBeenCalled()
    await press('Share space')
    expect(api.shareSpace).toHaveBeenCalledWith('Uni/Algebra')
    expect(find('Create link')).toBeDefined()
  })

  it('leads to the sync settings without a server', async () => {
    await share({ shared: false, role: null, members: [], reason: { kind: 'no-server' } })
    expect(find('Share space')).toBeUndefined()
    await press('Open sync settings')
    expect(onSettings).toHaveBeenCalled()
  })

  it('names the deck that is in the way', async () => {
    await share({ shared: false, role: null, members: [], reason: { kind: 'deck-shared', deck: 'Rings' } })
    expect(text()).toContain('The deck “Rings” is shared on its own')
  })

  it('makes a link and copies it', async () => {
    await share()
    await press('Create link')
    expect(api.sharedSpaceCreateLink).toHaveBeenCalledWith('Uni/Algebra', { role: 'write', expiresInDays: 7, uses: null })
    expect(api.copyText).toHaveBeenCalledWith(LINK)
    await press('Revoke link: Can edit · no end')
    expect(api.sharedSpaceRevokeLink).toHaveBeenCalledWith('Uni/Algebra', 'a')
  })

  it('offers no copy of a link made on another device', async () => {
    await share({ links: [{ id: 'b', role: 'read', createdAt: 1, expiresAt: null, usesLeft: 1, url: null }] })
    expect(text()).toContain('Can read · no end · 1 use left')
    expect(find('Copy link: Can read · no end · 1 use left')).toBeUndefined()
  })

  it('adds a person with the key whose words it showed', async () => {
    await share()
    await type('User name', 'cleo')
    await submit()
    expect(text()).toContain('river stone')
    expect(api.sharedSpaceAdd).not.toHaveBeenCalled()
    await press('Add cleo')
    expect(api.sharedSpaceAdd).toHaveBeenCalledWith('Uni/Algebra', 'cleo', 'write', 'seen-code')
  })

  it('shows a found person only while the name is still the one that was looked up', async () => {
    let answer: (person: object) => void = () => {}
    api.sharedSpacePerson.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    await share()
    await type('User name', 'cleo')
    await submit()
    await type('User name', 'bob')
    answer({ name: 'cleo', fingerprint: 'x', fingerprintWords: 'river stone', previous: null, changed: false })
    await flush()
    expect(text()).not.toContain('river stone')
  })

  const openMenu = async (name: string): Promise<void> => {
    act(() => void find(`Actions for ${name}`)!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })))
    await flush()
  }

  it('changes a role, and says that the links for editing ended', async () => {
    const links = [{ id: 'a', role: 'write' as const, createdAt: 1, expiresAt: null, usesLeft: null, url: LINK }]
    await share({ links })
    api.sharedSpaceSetRole.mockResolvedValue({ ...INFO, members: [INFO.members[0], member('bob', { role: 'read' })] })
    await openMenu('bob')
    await press('Can read')
    expect(api.sharedSpaceSetRole).toHaveBeenCalledWith('Uni/Algebra', 'bob', 'read')
    expect(notify).toHaveBeenCalledWith('bob: Can read. Links for editing stopped working.')
    expect(find('Copy link: Can edit · no end')).toBeUndefined()
  })

  it('says nothing about links when none ended, and does nothing for the role someone has', async () => {
    await share({ members: [INFO.members[0], member('bob', { role: 'read' })] })
    await openMenu('bob')
    await press('Can read')
    expect(api.sharedSpaceSetRole).not.toHaveBeenCalled()
    await openMenu('bob')
    await press('Can edit')
    expect(notify).toHaveBeenCalledWith('bob: Can edit')
  })

  it('asks before the owner stops sharing', async () => {
    await share()
    await press('Stop sharing…')
    expect(api.sharedSpaceLeave).not.toHaveBeenCalled()
    await press('Stop sharing')
    expect(api.sharedSpaceLeave).toHaveBeenCalledWith('Uni/Algebra')
    expect(document.querySelector('[role=dialog]')).toBeNull()
  })

  it('lets a reader leave, but not manage', async () => {
    await share({ role: 'read', me: 'bob' })
    expect(find('Create link')).toBeUndefined()
    expect(find('Actions for bob')).toBeUndefined()
    expect(text()).toContain('Your changes stay on this device')
    expect(find('Leave space…')).toBeDefined()
  })

  it('finishes a removal that was interrupted', async () => {
    await share({ pendingRemovals: ['cleo'] })
    await press('Finish now')
    expect(api.sharedSpaceRemove).toHaveBeenCalledWith('Uni/Algebra', 'cleo')
  })
})

describe('joining', () => {
  const open = async (invite: Partial<SharedSpaceInvite> = {}): Promise<void> => {
    api.sharedSpaceOpenLink.mockResolvedValue({ ...INVITE, ...invite })
    act(() => state.join())
    await flush()
    await type('Link', `  ${LINK} `)
    await submit()
  }

  it('shows the space first, then joins and opens it', async () => {
    await open()
    expect(api.sharedSpaceOpenLink).toHaveBeenCalledWith(LINK)
    expect(text()).toContain('by ada · Can edit')
    expect(api.sharedSpaceJoin).not.toHaveBeenCalled()
    await submit()
    expect(api.sharedSpaceJoin).toHaveBeenCalledWith(LINK)
    expect(api.moveNote).not.toHaveBeenCalled()
    expect(onOpen).toHaveBeenCalledWith('Algebra')
  })

  it('says what to enter without a connection, and goes on once connected', async () => {
    await open({ next: 'connect', name: null, owner: null, role: null })
    expect(text()).toContain('https://sync.example.org')
    await press('Open sync settings')
    expect(onSettings).toHaveBeenCalled()
    api.sharedSpaceOpenLink.mockResolvedValue(INVITE)
    act(() => onStatus.forEach((handler) => handler(status('https://sync.example.org'))))
    await flush()
    expect(find('Join space')).toBeDefined()
  })

  it('names both servers when another one is connected', async () => {
    await open({ next: 'other-server', connectedTo: 'https://home.example.net' })
    expect(text()).toContain('https://home.example.net')
    expect(text()).toContain('Stop syncing…')
  })

  it('asks to unlock a locked account', async () => {
    await open({ next: 'unlock' })
    expect(text()).toContain('Sync is locked on this device')
  })

  it('keeps the link and shows why it did not work', async () => {
    api.sharedSpaceOpenLink.mockRejectedValue(new Error('This link no longer works'))
    act(() => state.join())
    await flush()
    await type('Link', LINK)
    await submit()
    expect(document.querySelector('[role=alert]')?.textContent).toBe('This link no longer works')
    expect(document.querySelector('input')!.value).toBe(LINK)
  })
})

describe('dragging out of “Only for me”', () => {
  const summary = (role: SharedSpaceSummary['role']): SharedSpaceSummary => ({ doc: 's-00000000', path: 'Uni/Algebra', role, owner: 'ada', members: [] })
  const listen = async (role: SharedSpaceSummary['role']): Promise<void> => {
    api.settings.mockResolvedValue({ sharedSpaces: { 's-00000000': 'Uni/Algebra' } })
    await act(() => reloadSettings())
    const [handler] = api.onSharedSpaces.mock.calls[0] as [(spaces: SharedSpaceSummary[]) => void]
    act(() => handler([summary(role)]))
    await flush()
  }
  const ask = async (from: string | null, to: string): Promise<{ answer: boolean | null }> => {
    const result: { answer: boolean | null } = { answer: null }
    act(() => void state.mayLeave({ name: 'Plan', from, to }).then((answer) => (result.answer = answer)))
    await flush()
    return result
  }

  it('asks before the others get it', async () => {
    await listen('write')
    const first = await ask('Uni/Algebra/Private/Plan.md', 'Uni/Algebra/Week 1')
    expect(text()).toContain('Move “Plan” out of “Only for me”?')
    expect(text()).toContain('Everyone in “Algebra” gets it.')
    expect(first.answer).toBeNull()
    await press('Cancel')
    expect(first.answer).toBe(false)
    const second = await ask('Uni/Algebra/Private/Plan.md', 'Uni/Algebra')
    await press('Share')
    expect(second.answer).toBe(true)
    expect(document.querySelector('[role=dialog]')).toBeNull()
  })

  it('tells a reader when the others would get it', async () => {
    await listen('read')
    await ask('Uni/Algebra/Private/Plan.md', 'Uni/Algebra')
    expect(text()).toContain('The others get it if you can edit “Algebra” later.')
    expect(find('Share')).toBeUndefined()
  })

  it('does not ask for a move that shares nothing kept private', async () => {
    await listen('write')
    for (const [from, to] of [['Uni/Algebra/Private/Plan.md', 'Uni/Algebra/Private/Week 1'], ['Uni/Algebra/Private/Plan.md', 'Uni'], ['Uni/Algebra/Plan.md', 'Uni/Algebra/Week 1'], [null, 'Uni/Algebra']] as const)
      expect((await ask(from, to)).answer).toBe(true)
  })
})
