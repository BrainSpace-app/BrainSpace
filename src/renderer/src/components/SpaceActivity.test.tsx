// @vitest-environment happy-dom
import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import type { DeckInfo } from '../../../shared/api'
import type { SharedSpaceSummary } from '../../../shared/sharedSpaces'
import type { ActivityEntry, ActivityQuery } from '../../../shared/spaceActivity'
import type { SyncRole } from '../../../shared/sync'
import { SharedSpacesContext } from '../sharedSpaces'
import { resetActivity } from '../spaceActivityStore'
import { SharedMark, SpaceMembers } from './SharedSpaceMarks'
import { LastEdit, SpaceActivity, WorkerMark } from './SpaceActivityEntry'
import type { OpenItem } from './SpaceActivityHost'

const summary = (role: SyncRole = 'owner'): SharedSpaceSummary => ({
  doc: 's-00000000',
  path: 'Algebra',
  role,
  owner: 'ada',
  members: [
    { name: 'ada', role: 'owner', state: 'member', me: true, here: true },
    { name: 'bob', role: 'write', state: 'member', me: false, here: true }
  ]
})
const entry = (id: number, over: Partial<ActivityEntry> = {}): ActivityEntry => ({
  id: `e${id}`, at: Date.now() - id * 60_000, by: 'bob', me: false, action: 'edited', kind: 'note', name: `Week ${id}.md`, from: null, path: `Algebra/Week ${id}.md`, deckId: null, count: 1, isNew: false, ...over
})

let entries: ActivityEntry[]
let unseen: number
let emit: (space: string) => void
let root: Root
let visibility: DocumentVisibilityState
const stop = vi.fn()
const onOpen = vi.fn()
const api = {
  spaceActivity: vi.fn((_space: string, { before, by, path, deckId, limit = 40 }: ActivityQuery) => {
    const found = entries.filter((e) => (!by || e.by === by) && (!path || e.path === path) && (!deckId || e.deckId === deckId))
    const from = before ? found.findIndex((e) => e.id === before) + 1 : 0
    return Promise.resolve({ entries: found.slice(from, from + limit), hasMore: found.length > from + limit })
  }),
  spaceActivitySeen: vi.fn(() => {
    unseen = 0
    return Promise.resolve()
  }),
  spaceActivityUnseen: vi.fn(() => Promise.resolve(unseen ? [{ path: 'Algebra', count: unseen }] : [])),
  spaceWorkingOn: vi.fn(() => Promise.resolve()),
  spaceWorkers: vi.fn(() => Promise.resolve([{ name: 'ada', path: 'Algebra/Week 1.md', deckId: null }, { name: 'bob', path: 'Algebra/Week 1.md', deckId: null as number | null }])),
  onSpaceActivity: vi.fn((handler: (space: string) => void) => {
    emit = handler
    return stop
  })
}

const settle = (ms = 0): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
const loadParts = async (): Promise<void> => {
  await Promise.all([import('./SpaceActivityHost'), import('./SpaceActivityMarks'), import('./SpaceActivityPanel')])
}

const show = async (children: ReactNode, { spaces = [summary()], place = 'Algebra', open = [] }: { spaces?: SharedSpaceSummary[]; place?: string | null; open?: OpenItem[] } = {}): Promise<void> => {
  act(() =>
    root.render(
      <SharedSpacesContext.Provider value={{ spaces, dialog: null, watch: () => () => {}, leaving: null, mayLeave: () => Promise.resolve(true), share: () => {}, join: () => {}, close: () => {}, mayRemove: () => true }}>
        {children}
        <SpaceActivity place={place} open={open} decks={[{ id: 1, name: 'Rings' } as DeckInfo]} onOpen={onOpen} />
      </SharedSpacesContext.Provider>
    )
  )
  await settle()
  await settle()
}
const button = (label: string): HTMLButtonElement => [...document.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') ?? b.textContent ?? '').startsWith(label))!
const click = async (label: string): Promise<void> => {
  act(() => button(label).click())
  await settle()
  await settle()
}
const dialog = (): HTMLElement | null => document.querySelector('[role=dialog]')
const press = (key: string): void => act(() => void document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })))

beforeAll(loadParts)
beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] })
  vi.clearAllMocks()
  resetActivity()
  visibility = 'visible'
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility)
  entries = [entry(1, { isNew: true }), entry(2, { by: 'ada', me: true, kind: 'card', action: 'added', name: 'Rings', deckId: 1, path: null, count: 12 }), entry(3, { action: 'deleted', path: null })]
  unseen = 1
  ;(window as unknown as { api: unknown }).api = api
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  document.body.innerHTML = ''
  vi.restoreAllMocks()
  vi.useRealTimers()
})

it('does nothing at all without a shared space', async () => {
  await show(
    <>
      <WorkerMark path="Physics/Plan.md" />
      <WorkerMark deckId={1} />
      <LastEdit folder="Physics/Plan.md" item={{ path: 'Physics/Plan.md', name: 'Plan' }}>
        Last changed today
      </LastEdit>
    </>,
    { spaces: [], place: 'Physics', open: [{ path: 'Physics/Plan.md' }] }
  )
  await settle(120_000)
  expect(Object.values(api).map((call) => call.mock.calls.length)).toEqual([0, 0, 0, 0, 0, 0])
  expect(vi.getTimerCount()).toBe(0)
  expect(document.body.textContent).toBe('Last changed today')
})

it('marks what is new in the header and the sidebar, and shows it in the panel', async () => {
  await show(<><SharedMark path="Algebra" /><SpaceMembers path="Algebra" /></>)
  expect(document.querySelector('[role=img]')?.getAttribute('aria-label')).toBe('Shared with 1 person, something new')
  await click('Activity, 1 new')
  expect(dialog()?.textContent).toContain('Activity Algebra')
  expect([...dialog()!.querySelectorAll('h3')].length).toBeGreaterThan(0)
  expect([...dialog()!.querySelectorAll('li')].map((li) => li.textContent)).toEqual([expect.stringContaining('bob edited Week 1'), expect.stringContaining('You added 12 cards to Rings'), expect.stringContaining('bob deleted Week 3')])
  expect(button('bob edited Week 1').getAttribute('aria-label')).toMatch(/, new$/)
  expect(api.spaceActivitySeen).not.toHaveBeenCalled()
  press('Escape')
  await settle()
  expect(dialog()).toBeNull()
  expect(api.spaceActivitySeen).toHaveBeenCalledExactlyOnceWith('Algebra')
  expect(document.activeElement).toBe(button('Activity'))
  expect(document.querySelector('[role=img]')?.getAttribute('aria-label')).toBe('Shared with 1 person')
})

it('opens an item and not one that is gone', async () => {
  await show(<SpaceMembers path="Algebra" />)
  await click('Activity')
  expect(button('bob deleted Week 3')).toBeUndefined()
  await click('You added 12 cards to Rings')
  expect(onOpen).toHaveBeenCalledWith({ path: null, deckId: 1, folder: false })
  expect(dialog()).toBeNull()
})

it('loads more, and the changes of others while it is open', async () => {
  entries = Array.from({ length: 50 }, (_, i) => entry(i + 1))
  await show(<SpaceMembers path="Algebra" />)
  await click('Activity')
  expect(dialog()!.querySelectorAll('li')).toHaveLength(40)
  await click('Show more')
  expect(api.spaceActivity).toHaveBeenLastCalledWith('Algebra', { before: 'e40', limit: 40 })
  expect(dialog()!.querySelectorAll('li')).toHaveLength(50)
  expect(button('Show more')).toBeUndefined()
  entries = [entry(0, { name: 'Week 0.md', isNew: true }), ...entries]
  act(() => { emit('Algebra'); emit('Algebra') })
  await settle(300)
  expect(dialog()!.querySelectorAll('li')[0].textContent).toContain('Week 0')
  expect(api.spaceActivity).toHaveBeenCalledTimes(3)
})

it('shows an empty space, and an error that can be tried again', async () => {
  entries = []
  api.spaceActivity.mockRejectedValueOnce(new Error('No way'))
  await show(<SpaceMembers path="Algebra" />)
  await click('Activity')
  expect(dialog()!.querySelector('[role=alert]')?.textContent).toContain('No way')
  await click('Try again')
  expect(dialog()!.textContent).toContain('No changes yet.')
})

it('says when it is loading', async () => {
  api.spaceActivity.mockReturnValueOnce(new Promise(() => {}))
  await show(<SpaceMembers path="Algebra" />)
  await click('Activity')
  expect(dialog()!.querySelector('[role=status]')?.getAttribute('aria-label')).toBe('Loading activity')
})

it('shows only what one person did', async () => {
  await show(<SpaceMembers path="Algebra" />)
  await click('Activity')
  const people = dialog()!.querySelector<HTMLElement>('[role=combobox]')!
  expect(people.getAttribute('aria-label')).toBe('Show activity of')
  act(() => people.focus())
  press('Enter')
  await settle()
  const bob = [...document.querySelectorAll<HTMLElement>('[role=option]')].find((option) => option.textContent === 'bob')!
  act(() => bob.focus())
  press('Enter')
  await settle()
  expect(api.spaceActivity).toHaveBeenLastCalledWith('Algebra', { by: 'bob', limit: 40 })
  expect(dialog()!.textContent).not.toContain('You added')
})

it('shows who edited last and leads to that history', async () => {
  await show(<LastEdit folder="Algebra/Week 1.md" item={{ path: 'Algebra/Week 1.md', name: 'Week 1' }}>Last changed today</LastEdit>)
  expect(document.body.textContent).toBe('Last edited by bob, 1 min ago')
  await click('Last edited by bob')
  expect(api.spaceActivity).toHaveBeenLastCalledWith('Algebra', { path: 'Algebra/Week 1.md', limit: 40 })
  await click('Only Week 1')
  expect(api.spaceActivity).toHaveBeenLastCalledWith('Algebra', { limit: 40 })
})

it('keeps the date of the file for a reader, and asks nothing for what is only for me', async () => {
  const item = { path: 'Algebra/Week 1.md', name: 'Week 1' }
  await show(<LastEdit folder={item.path} item={item}>Last changed today</LastEdit>, { spaces: [summary('read')] })
  expect(document.body.textContent).toBe('Last changed today · Last edited by bob, 1 min ago')
  api.spaceActivity.mockClear()
  const alone = { path: 'Algebra/Private/Diary.md', name: 'Diary' }
  await show(<LastEdit folder={alone.path} item={alone}>Mine</LastEdit>, { place: alone.path, open: [{ path: alone.path }] })
  expect(document.body.textContent).toBe('Mine')
  expect(api.spaceActivity).not.toHaveBeenCalled()
  expect(api.spaceWorkingOn).not.toHaveBeenCalled()
})

it('shows what others have open, but not what this person has', async () => {
  await show(<><SpaceMembers path="Algebra" /><WorkerMark path="Algebra/Week 1.md" /><WorkerMark path="Algebra/Week 2.md" /></>)
  expect(button('Members').getAttribute('aria-label')).toBe('Members: 2 members, here now: bob · Week 1')
  expect([...document.querySelectorAll('[role=img]')].map((mark) => mark.getAttribute('aria-label'))).toEqual(['Open now: bob'])
  await click('Activity')
  await click('bob has Week 1 open')
  expect(onOpen).toHaveBeenCalledWith({ path: 'Algebra/Week 1.md', deckId: null })
  await show(<WorkerMark path="Algebra/Week 1.md" />, { place: 'Physics' })
  expect(document.querySelector('[role=img]')).toBeNull()
})

it('tells what is open, repeats it, and takes it back when the window hides or the item closes', async () => {
  const last = (): unknown[] | undefined => api.spaceWorkingOn.mock.calls.at(-1)
  await show(null, { open: [{ path: 'Algebra/Week 1.md' }] })
  expect(api.spaceWorkingOn.mock.calls).toEqual([['Algebra', { path: 'Algebra/Week 1.md' }]])
  await settle(50_000)
  expect(api.spaceWorkingOn).toHaveBeenCalledTimes(3)
  visibility = 'hidden'
  act(() => void document.dispatchEvent(new Event('visibilitychange')))
  expect(last()).toEqual(['Algebra', null])
  await settle(60_000)
  expect(api.spaceWorkingOn).toHaveBeenCalledTimes(4)
  visibility = 'visible'
  act(() => void document.dispatchEvent(new Event('visibilitychange')))
  await show(null, { open: [{ deckId: 1, folder: 'Algebra' }] })
  expect(last()).toEqual(['Algebra', { deckId: 1 }])
  expect(api.spaceWorkingOn.mock.calls.filter((call) => (call as unknown[])[1] === null)).toHaveLength(1)
  await show(null)
  expect(last()).toEqual(['Algebra', null])
})

it('stops everything when the last shared space is gone', async () => {
  await show(null, { open: [{ path: 'Algebra/Week 1.md' }] })
  await show(null, { spaces: [], open: [{ path: 'Algebra/Week 1.md' }] })
  expect(stop).toHaveBeenCalledOnce()
  expect(vi.getTimerCount()).toBe(0)
})
