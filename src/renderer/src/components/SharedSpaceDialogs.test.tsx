// @vitest-environment happy-dom
import { act, useEffect, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { findJoinLink } from '../../../shared/sharedSpaces'
import type { SharedSpaceInfo, SharedSpaceInvite, SharedSpaceMember, SharedSpaceSummary } from '../../../shared/sharedSpaces'
import type { SyncStatus } from '../../../shared/sync'
import { loadSettings, reloadSettings } from '../settings'
import { DEFAULT_SPACE_DEFAULTS, type Space } from '../../../shared/spaces'
import { SharedSpacesContext, useSharedSpacesState, type SharedSpacesState } from '../sharedSpaces'
import { SharedSpaceDialogs } from './SharedSpaceDialogs'
import { SpaceSettingsDialog } from './SpaceSettingsDialog'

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
const LINK = `https://sync.example.org/join/${'1f'.repeat(16)}#${'k3Y'.repeat(14)}A`
const status = (url: string | null, server: Partial<SyncStatus['server']> = {}, files = true): SyncStatus =>
  ({ cloud: { target: null }, server: { target: url && { kind: 'server', url, user: 'bob' }, state: 'idle', locked: null, signedOut: false, ...server }, library: { files } }) as unknown as SyncStatus
const summary = (more: Partial<SharedSpaceSummary> = {}): SharedSpaceSummary => ({ doc: 's-00000000', path: 'Algebra', role: 'write', owner: 'ada', members: [], ...more })

let root: Root
let api: Record<string, ReturnType<typeof vi.fn>>
let state: SharedSpacesState
let onStatus: Set<(status: SyncStatus) => void>
const notify = vi.fn()
const onSettings = vi.fn()
const onOpen = vi.fn()
const onMoved = vi.fn()
const onShowDeck = vi.fn()

function Host() {
  const shared = useSharedSpacesState(notify)
  useEffect(() => {
    state = shared
  })
  return (
    <SharedSpacesContext.Provider value={shared}>
      <SharedSpaceDialogs notify={notify} reload={() => Promise.resolve()} onSettings={onSettings} onOpen={onOpen} onMoved={onMoved} onShowDeck={onShowDeck} />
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
    syncStatus: vi.fn(() => Promise.resolve(status('https://sync.example.org'))),
    syncServerInfo: vi.fn(() => Promise.resolve({ url: 'https://sync.example.org', local: true, registration: false, registrationMode: 'invite', providers: [], features: [] })),
    syncSignIn: vi.fn(() => Promise.resolve({ target: { kind: 'server', url: 'https://sync.example.org', user: 'bob' }, exists: false, encrypted: true })),
    syncSignInAgain: vi.fn(() => Promise.resolve()),
    syncStopSignIn: vi.fn(() => Promise.resolve()),
    syncConnect: vi.fn(() => Promise.resolve({ status: status('https://sync.example.org'), recoveryKey: 'AAAA-BBBB' })),
    syncDisconnect: vi.fn(() => Promise.resolve(status(null))),
    syncUnlock: vi.fn(() => Promise.resolve(status('https://sync.example.org'))),
    syncSetFiles: vi.fn(() => Promise.resolve(status('https://sync.example.org'))),
    sharedSpaceClipboardLink: vi.fn(() => Promise.resolve(null)),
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
    sharedSpacesLost: vi.fn(() => Promise.resolve([] as object[])),
    sharedSpaceTakeBack: vi.fn(() => Promise.resolve({ doc: 's-00000000', path: 'Algebra' })),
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
  const made = { ...INFO, links: [{ id: 'a', role: 'write' as const, createdAt: 1, expiresAt: null, usesLeft: null, url: LINK }] }

  it('shares and copies a link with one click, and says before what the link allows', async () => {
    await share({ shared: false, role: null, members: [] })
    expect(api.shareSpace).not.toHaveBeenCalled()
    expect(text()).toContain('Whoever has the link can edit, for 7 days.')
    expect(document.querySelector('[aria-label="Role"]')).toBeNull()
    await press('Share and copy link')
    expect(api.shareSpace).toHaveBeenCalledWith('Uni/Algebra')
    expect(api.sharedSpaceCreateLink).toHaveBeenCalledWith('Uni/Algebra', { role: 'write', expiresInDays: 7, uses: null })
    expect(api.copyText).toHaveBeenCalledExactlyOnceWith(LINK)
    expect(notify).toHaveBeenCalledWith('Link copied')
  })

  it('makes no link when the space could not be shared', async () => {
    await share({ shared: false, role: null, members: [] })
    api.shareSpace.mockResolvedValue({ ...INFO, shared: false, canLink: false, reason: { kind: 'deck-shared', deck: 'Rings' } })
    await press('Share and copy link')
    expect(api.sharedSpaceCreateLink).not.toHaveBeenCalled()
    await press('Show “Rings”')
    expect(onShowDeck).toHaveBeenCalledWith('Uni/Algebra', 'Rings')
  })

  it('keeps role, expiry and number of people under the options', async () => {
    await share()
    await press('Options')
    for (const label of ['Role', 'Expires', 'Works for']) expect(document.querySelector(`[aria-label="${label}"]`)).not.toBeNull()
  })

  it('leads to the sync settings without a server', async () => {
    api.syncStatus.mockResolvedValue(status(null))
    await share({ shared: false, role: null, members: [], reason: { kind: 'no-server' } })
    expect(find('Share and copy link')).toBeUndefined()
    await press('Open sync settings')
    expect(onSettings).toHaveBeenCalled()
  })

  it('unlocks the server on the spot, and then goes on', async () => {
    api.syncStatus.mockResolvedValue(status('https://sync.example.org', { locked: { syncPassword: true, webdavPassword: false } }))
    await share({ shared: false, role: null, members: [], reason: { kind: 'error', message: 'Unlock the sync server first' } })
    await type('Sync password', 'a sync password')
    api.sharedSpaceInfo.mockResolvedValue({ ...INFO, shared: false, role: null, members: [] })
    await submit()
    expect(api.syncUnlock).toHaveBeenCalledWith('server', { password: 'a sync password', webdavPassword: null })
    expect(find('Share and copy link')).toBeDefined()
  })

  it('signs in again on the spot', async () => {
    api.syncStatus.mockResolvedValue(status('https://sync.example.org', { signedOut: true }))
    await share({ shared: false, role: null, members: [], reason: { kind: 'signed-out' } })
    await press('Sign in again…')
    expect(api.syncSignInAgain).toHaveBeenCalledWith('browser')
  })

  it('turns the sync of files on', async () => {
    await share({ shared: false, role: null, members: [], reason: { kind: 'files-off' } })
    await press('Turn on')
    expect(api.syncSetFiles).toHaveBeenCalledWith(true)
  })

  it('does not blame an old server for links while the server cannot be reached', async () => {
    await share({ canLink: false, reason: { kind: 'error', message: 'The sync server cannot be reached' } })
    expect(text()).toContain('The sync server cannot be reached')
    expect(text()).not.toContain('cannot make links yet')
    act(() => onStatus.forEach((tell) => tell({ ...status('https://sync.example.org'), cloud: {} } as SyncStatus)))
    await flush()
    expect(api.sharedSpaceInfo.mock.calls.map(([, maySync]) => maySync as boolean)).toEqual([true, false])
    api.sharedSpaceInfo.mockResolvedValue(INFO)
    await press('Try again')
    expect(api.sharedSpaceInfo).toHaveBeenLastCalledWith('Uni/Algebra', true)
    expect(find('Create link')).toBeDefined()
  })

  it('makes a link and copies it', async () => {
    await share()
    await press('Create link')
    expect(api.sharedSpaceCreateLink).toHaveBeenCalledWith('Uni/Algebra', { role: 'write', expiresInDays: 7, uses: null })
    expect(api.copyText).toHaveBeenCalledWith(LINK)
    await press('Revoke link: Can edit · no end')
    expect(api.sharedSpaceRevokeLink).toHaveBeenCalledWith('Uni/Algebra', 'a')
  })

  it('copies an invitation with the link, the server and the steps, and shows the link nowhere', async () => {
    await share(made)
    expect(document.body.innerHTML).not.toContain(LINK.split('#')[1])
    await press('Copy invitation: Can edit · no end')
    const [copied] = api.copyText.mock.calls[0] as [string]
    expect(copied).toContain('“Algebra”')
    expect(copied.split('\n')).toContain(LINK)
    expect(copied).toContain('Sign in to https://sync.example.org and click Join space')
    expect(findJoinLink(copied)).toBe(LINK)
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

describe('sharing in the settings of a space', () => {
  const onChange = vi.fn()
  const onClose = vi.fn()
  const nothing = (): void => {}

  function Settings() {
    const shared = useSharedSpacesState(notify)
    const [open, setOpen] = useState(true)
    const [space, setSpace] = useState<Space>({ color: 'sky', pattern: 'dots', groups: [] })
    useEffect(() => {
      state = shared
    })
    const change = (next: Space): void => {
      onChange(next)
      setSpace(next)
    }
    const close = (): void => {
      onClose()
      setOpen(false)
    }
    return (
      <SharedSpacesContext.Provider value={shared}>
        <SpaceSettingsDialog
          open={open} path="Uni/Algebra" name="Algebra" space={space} defaults={DEFAULT_SPACE_DEFAULTS} cards={0} due={0} favorite={false} notify={notify}
          onChange={change} onFavorite={nothing} onStudy={nothing} onGraph={nothing} onForget={nothing} onUnspace={nothing} onDelete={nothing}
          onSyncSettings={onSettings} onShowSharedDeck={onShowDeck} onClose={close}
        />
      </SharedSpacesContext.Provider>
    )
  }
  const NOT_SHARED: Partial<SharedSpaceInfo> = { shared: false, role: null, members: [] }
  const openSettings = async (info: Partial<SharedSpaceInfo> = {}): Promise<void> => {
    api.sharedSpaceInfo.mockResolvedValue({ ...INFO, ...info })
    act(() => root.render(<Settings />))
    await flush()
  }
  const openSharing = async (info: Partial<SharedSpaceInfo> = {}): Promise<void> => {
    await openSettings(info)
    await press('Sharing')
    await vi.waitFor(async () => {
      await flush()
      expect(api.sharedSpaceInfo).toHaveBeenCalled()
    })
    await flush()
  }

  it('asks for nothing of shared spaces before its part is opened', async () => {
    await openSettings()
    expect(api.sharedSpaceInfo).not.toHaveBeenCalled()
    expect(api.sharedSpaces).not.toHaveBeenCalled()
  })

  it('shares a space, and hears of the shared spaces from then on', async () => {
    await openSharing(NOT_SHARED)
    expect(api.onSharedSpaces).toHaveBeenCalledTimes(1)
    await press('Share and copy link')
    expect(api.shareSpace).toHaveBeenCalledWith('Uni/Algebra')
    expect(api.copyText).toHaveBeenCalledExactlyOnceWith(LINK)
    expect(find('Copy invitation: Can edit · no end')).toBeDefined()
    expect(find('Actions for bob')).toBeDefined()
    expect(document.querySelectorAll('[role=dialog]')).toHaveLength(1)
  })

  it('asks before the owner stops sharing, and closes then', async () => {
    await openSharing()
    await press('Stop sharing…')
    await press('Cancel')
    expect(api.sharedSpaceLeave).not.toHaveBeenCalled()
    await press('Stop sharing…')
    await press('Stop sharing')
    expect(api.sharedSpaceLeave).toHaveBeenCalledWith('Uni/Algebra')
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(document.querySelector('[role=dialog]')).toBeNull()
  })

  it('stays open when leaving fails', async () => {
    api.sharedSpaceLeave.mockRejectedValue(new Error('The sync server cannot be reached'))
    await openSharing({ role: 'read', me: 'bob' })
    expect(find('Create link')).toBeUndefined()
    await press('Leave space…')
    await press('Leave space')
    expect(notify).toHaveBeenCalledWith('The sync server cannot be reached', 'error')
    expect(onClose).not.toHaveBeenCalled()
  })

  it('closes before it leads to the sync settings', async () => {
    await openSharing({ ...NOT_SHARED, reason: { kind: 'no-server' } })
    expect(text()).toContain('Sharing needs a sync server')
    await press('Open sync settings')
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(onSettings).toHaveBeenCalledTimes(1)
  })

  it('closes before it shows the deck or the space in the way', async () => {
    await openSharing({ ...NOT_SHARED, reason: { kind: 'deck-shared', deck: 'Rings' } })
    await press('Show “Rings”')
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(onShowDeck).toHaveBeenCalledWith('Uni/Algebra', 'Rings')
  })

  it('shows the shared space around this one in the share dialog', async () => {
    await openSharing({ ...NOT_SHARED, reason: { kind: 'inside-shared', path: 'Uni' } })
    await press('Show “Uni”')
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(state.dialog).toEqual({ kind: 'share', path: 'Uni' })
  })

  it('keeps a changed look', async () => {
    const chosen = (): string[] => [...document.querySelectorAll('[role=radio][aria-checked=true]')].map((radio) => radio.getAttribute('aria-label') ?? radio.textContent ?? '')
    await openSettings(NOT_SHARED)
    act(() => document.querySelector<HTMLElement>('[role=radio][aria-label="Mint"]')!.click())
    await flush()
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ color: 'mint', pattern: 'dots', groups: [] })
    await press('Sharing')
    await vi.waitFor(async () => {
      await flush()
      expect(find('Share and copy link')).toBeDefined()
    })
    await press('Share and copy link')
    await press('Look')
    expect(chosen()).toContain('Mint')
    expect(onChange).toHaveBeenCalledTimes(1)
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

  it('offers the link in the clipboard, and opens it only after a click', async () => {
    api.sharedSpaceClipboardLink.mockResolvedValue(LINK)
    act(() => state.join())
    await flush()
    expect(document.querySelector('input')!.value).toBe(LINK)
    expect(text()).toContain('From your clipboard')
    expect(api.sharedSpaceOpenLink).not.toHaveBeenCalled()
    await press('Continue')
    expect(api.sharedSpaceOpenLink).toHaveBeenCalledWith(LINK)
  })

  it('takes a pasted link at once, without reading the clipboard', async () => {
    act(() => state.join(LINK))
    await flush()
    expect(api.sharedSpaceClipboardLink).not.toHaveBeenCalled()
    expect(find('Join space')).toBeDefined()
  })

  it('finds the link in a pasted invitation', async () => {
    act(() => state.join())
    await flush()
    const data = new DataTransfer()
    data.setData('text/plain', `Join my space.\n\n${LINK}\n\n1. Install`)
    act(() => void document.querySelector('input')!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })))
    await flush()
    expect(api.sharedSpaceOpenLink).toHaveBeenCalledWith(LINK)
  })

  it('connects to the server of the link, and keeps the window open until the recovery key is saved', async () => {
    await open({ next: 'connect', name: null, owner: null, role: null })
    expect(api.syncServerInfo).toHaveBeenCalledWith('https://sync.example.org')
    expect(text()).toContain('This space is on sync.example.org')
    expect(text()).toContain('Ask whoever sent you the link')
    await press('Sign in…')
    expect(api.syncSignIn).toHaveBeenCalledWith('https://sync.example.org', 'browser')
    await type('Sync password', 'a sync password')
    expect((find('Connect') as HTMLButtonElement).disabled).toBe(true)
    await type('Repeat the sync password', 'a sync password')
    await submit()
    expect(api.syncConnect).toHaveBeenCalledWith({ target: { kind: 'server', url: 'https://sync.example.org', user: 'bob' }, password: 'a sync password' })
    expect(text()).toContain('AAAA-BBBB')
    act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })))
    expect((find('Cancel') as HTMLButtonElement).disabled).toBe(true)
    expect(text()).toContain('AAAA-BBBB')
    api.sharedSpaceOpenLink.mockResolvedValue(INVITE)
    await press('I have saved it')
    expect(api.sharedSpaceOpenLink).toHaveBeenLastCalledWith(LINK)
    expect(find('Join space')).toBeDefined()
  })

  it('goes on with the sync password when the sign-in is done already', async () => {
    const signedIn = { target: { kind: 'server' as const, url: 'https://sync.example.org', user: 'bob' }, exists: true, encrypted: true }
    api.syncConnect.mockResolvedValue({ status: status('https://sync.example.org'), recoveryKey: null })
    await open({ next: 'connect', signedIn })
    expect(text()).toContain('Signed in as bob')
    expect(find('Sign in…')).toBeUndefined()
    await type('Sync password', 'a sync password')
    api.sharedSpaceOpenLink.mockResolvedValue(INVITE)
    await submit()
    expect(api.syncSignIn).not.toHaveBeenCalled()
    expect(find('Join space')).toBeDefined()
  })

  it('lets someone sign in with another account instead', async () => {
    await open({ next: 'connect', signedIn: { target: { kind: 'server', url: 'https://sync.example.org', user: 'eve' }, exists: false, encrypted: true } })
    await press('Sign in differently')
    await press('Sign in…')
    expect(text()).toContain('Signed in as bob')
  })

  it('keeps a waiting sign-in when the same link is opened again', async () => {
    api.syncSignIn.mockReturnValue(new Promise(() => {}))
    await open({ next: 'connect' })
    await press('Sign in…')
    act(() => state.join(LINK))
    await flush()
    expect(text()).toContain('Go on in your browser')
    expect(api.syncStopSignIn).not.toHaveBeenCalled()
  })

  it('keeps an unsaved recovery key when any link is opened', async () => {
    await open({ next: 'connect' })
    await press('Sign in…')
    await type('Sync password', 'a sync password')
    await type('Repeat the sync password', 'a sync password')
    await submit()
    act(() => state.join(LINK.replace('1f', '2e')))
    await flush()
    expect(text()).toContain('AAAA-BBBB')
  })

  it('opens a link that came while the recovery key was shown once the key is saved', async () => {
    const other = LINK.replace('1f', '2e')
    await open({ next: 'connect' })
    await press('Sign in…')
    await type('Sync password', 'a sync password')
    await type('Repeat the sync password', 'a sync password')
    await submit()
    act(() => state.join(other))
    await flush()
    expect(api.sharedSpaceOpenLink).not.toHaveBeenCalledWith(other)
    api.sharedSpaceOpenLink.mockResolvedValue(INVITE)
    await press('I have saved it')
    expect(api.sharedSpaceOpenLink).toHaveBeenLastCalledWith(other)
    expect(document.querySelector('input')!.value).toBe(other)
    expect(find('Join space')).toBeDefined()
  })

  it('opens the same link again after something else was typed, and after it failed', async () => {
    api.sharedSpaceOpenLink.mockRejectedValueOnce(new Error('No connection'))
    act(() => state.join(LINK))
    await flush()
    expect(text()).toContain('No connection')
    act(() => state.join(LINK))
    await flush()
    expect(find('Join space')).toBeDefined()
    await type('Link', 'something else')
    expect(find('Join space')).toBeUndefined()
    act(() => state.join(LINK))
    await flush()
    expect(document.querySelector('input')!.value).toBe(LINK)
    expect(find('Join space')).toBeDefined()
  })

  it('names the server of a link from the browser, and asks it nothing before a click', async () => {
    api.sharedSpaceOpenLink.mockResolvedValue({ ...INVITE, next: 'connect' })
    act(() => state.join(LINK))
    await flush()
    expect(text()).toContain('This space is on sync.example.org')
    expect(api.syncServerInfo).not.toHaveBeenCalled()
    await press('Continue')
    expect(api.syncServerInfo).toHaveBeenCalledExactlyOnceWith('https://sync.example.org')
    expect(find('Sign in…')).toBeDefined()
  })

  it('opens another link in place of the one shown, and the one from the clipboard at once', async () => {
    api.sharedSpaceClipboardLink.mockResolvedValue(LINK)
    act(() => state.join())
    await flush()
    act(() => state.join(LINK))
    await flush()
    expect(api.sharedSpaceOpenLink).toHaveBeenLastCalledWith(LINK)
    const other = LINK.replace('1f', '2e')
    act(() => state.join(other))
    await flush()
    expect(api.sharedSpaceOpenLink).toHaveBeenLastCalledWith(other)
  })

  it('stops a sign-in that is waiting when the window closes', async () => {
    api.syncSignIn.mockReturnValue(new Promise(() => {}))
    await open({ next: 'connect' })
    await press('Sign in…')
    expect(text()).toContain('Go on in your browser')
    await press('Cancel')
    expect(api.syncStopSignIn).toHaveBeenCalled()
  })

  it('says why the server does not answer, and tries again', async () => {
    api.syncServerInfo.mockRejectedValueOnce(new Error('The sync server cannot be reached'))
    await open({ next: 'connect' })
    expect(document.querySelector('[role=alert]')?.textContent).toBe('The sync server cannot be reached')
    await press('Try again')
    expect(find('Sign in…')).toBeDefined()
  })

  it('gets back a space the server still has', async () => {
    api.sharedSpacesLost.mockResolvedValue([{ doc: 's-00000000', name: 'Algebra', owner: 'bob' }, { doc: 's-11111111', name: null, owner: 'ada' }])
    act(() => state.join())
    await flush()
    expect(text()).toContain('Spaces you are still in')
    expect(find('Get back “Shared space”')).toBeDefined()
    await press('Get back “Algebra”')
    expect(api.sharedSpaceTakeBack).toHaveBeenCalledExactlyOnceWith('s-00000000')
    expect(onOpen).toHaveBeenCalledWith('Algebra')
  })

  it('names both servers when another one is connected, and switches only after a click', async () => {
    await open({ next: 'other-server', connectedTo: 'https://home.example.net' })
    expect(text()).toContain('You sync with home.example.net')
    expect(api.syncDisconnect).not.toHaveBeenCalled()
    api.sharedSpaceOpenLink.mockResolvedValue({ ...INVITE, next: 'connect' })
    await press('Switch server')
    expect(api.syncDisconnect).toHaveBeenCalledWith('server')
    expect(find('Sign in…')).toBeDefined()
  })

  it('unlocks a locked account and goes on', async () => {
    api.syncStatus.mockResolvedValue(status('https://sync.example.org', { locked: { syncPassword: true, webdavPassword: false } }))
    await open({ next: 'unlock' })
    await type('Sync password', 'a sync password')
    api.sharedSpaceOpenLink.mockResolvedValue(INVITE)
    await submit()
    expect(api.syncUnlock).toHaveBeenCalled()
    expect(find('Join space')).toBeDefined()
  })

  it('leads someone who is signed out to signing in instead of an error', async () => {
    api.syncStatus.mockResolvedValue(status('https://sync.example.org', { signedOut: true }))
    api.sharedSpaceOpenLink.mockRejectedValue(new Error('Signed out'))
    act(() => state.join(LINK))
    await flush()
    api.sharedSpaceOpenLink.mockResolvedValue(INVITE)
    await press('Sign in again…')
    expect(find('Join space')).toBeDefined()
  })

  it('signs in before it asks for the sync password when both are missing', async () => {
    const locked = { syncPassword: true, webdavPassword: false }
    api.syncStatus.mockResolvedValue(status('https://sync.example.org', { locked, signedOut: true }))
    await open({ next: 'unlock' })
    api.syncStatus.mockResolvedValue(status('https://sync.example.org', { locked }))
    await press('Sign in again…')
    expect(find('Unlock')).toBeDefined()
  })

  it('turns the sync of files on with the join, and says so before', async () => {
    api.syncStatus.mockResolvedValue(status('https://sync.example.org', {}, false))
    await open()
    expect(text()).toContain('This also turns on “Sync notes and files”')
    expect(api.syncSetFiles).not.toHaveBeenCalled()
    await submit()
    expect(api.syncSetFiles).toHaveBeenCalledWith(true)
    expect(api.sharedSpaceJoin).toHaveBeenCalledWith(LINK)
  })

  it('opens the space as soon as it is there, while the rest is still downloading', async () => {
    let finish: (mount: object) => void = () => {}
    api.sharedSpaceJoin.mockReturnValue(new Promise((resolve) => (finish = resolve)))
    await open()
    await submit()
    expect(onOpen).not.toHaveBeenCalled()
    const [handler] = api.onSharedSpaces.mock.calls.at(-1) as [(spaces: SharedSpaceSummary[]) => void]
    act(() => handler([summary()]))
    await flush()
    expect(onOpen).toHaveBeenCalledExactlyOnceWith('Algebra')
    expect(document.querySelector('[role=dialog]')).toBeNull()
    finish({ doc: 's-00000000', path: 'Algebra' })
    await flush()
    expect(onOpen).toHaveBeenCalledTimes(1)
  })

  it('leaves someone who closed the window while joining where they are', async () => {
    let finish: (mount: object) => void = () => {}
    api.sharedSpaceJoin.mockReturnValue(new Promise((resolve) => (finish = resolve)))
    await open()
    await submit()
    await press('Close')
    finish({ doc: 's-00000000', path: 'Algebra' })
    await flush()
    expect(onOpen).not.toHaveBeenCalled()
    expect(notify).toHaveBeenCalledWith('You joined “Algebra”')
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
  const listen = async (role: SharedSpaceSummary['role']): Promise<void> => {
    api.settings.mockResolvedValue({ sharedSpaces: { 's-00000000': 'Uni/Algebra' } })
    await act(() => reloadSettings())
    const [handler] = api.onSharedSpaces.mock.calls[0] as [(spaces: SharedSpaceSummary[]) => void]
    act(() => handler([summary({ path: 'Uni/Algebra', role })]))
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
