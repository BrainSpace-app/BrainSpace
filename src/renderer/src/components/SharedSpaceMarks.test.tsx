// @vitest-environment happy-dom
import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { SharedSpaceSummary } from '../../../shared/sharedSpaces'
import type { SyncRole } from '../../../shared/sync'
import { SharedSpacesContext } from '../sharedSpaces'
import { SharedMark, SharedPlace, SpaceMembers } from './SharedSpaceMarks'

const summary = (role: SyncRole): SharedSpaceSummary => ({
  doc: 's-00000000',
  path: 'Algebra',
  role,
  owner: 'ada',
  members: [
    { name: 'ada', role: 'owner', state: 'member', me: role === 'owner', here: true },
    { name: 'bob', role: 'read', state: 'member', me: role !== 'owner', here: true }
  ]
})

let root: Root
const here = vi.fn(() => Promise.resolve())
const share = vi.fn()
const show = (role: SyncRole, children: ReactNode): void =>
  act(() =>
    root.render(
      <SharedSpacesContext.Provider value={{ spaces: [summary(role)], dialog: null, watch: () => () => {}, leaving: null, mayLeave: () => Promise.resolve(true), share, join: () => {}, close: () => {}, mayRemove: () => true }}>
        {children}
      </SharedSpacesContext.Provider>
    )
  )

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  vi.useFakeTimers()
  vi.clearAllMocks()
  ;(window as unknown as { api: unknown }).api = { sharedSpaceHere: here }
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  document.body.innerHTML = ''
  vi.useRealTimers()
})

it('tells a reader that changes stay here', () => {
  show('read', <SharedPlace path="Algebra/Week 1.md" />)
  expect(document.querySelector('[role=note]')?.textContent).toContain('Your changes stay on this device')
})

it('says nothing to someone who can edit, and marks what is only theirs', () => {
  show('write', <SharedPlace path="Algebra/Week 1.md" />)
  expect(document.querySelector('[role=note]')).toBeNull()
  show('write', <SharedPlace path="Algebra/Private/Week 1.md" />)
  expect(document.querySelector('[role=note]')?.textContent).toContain('Only for me')
})

it('says it is here at once and every 30 seconds, but not from the private folder', () => {
  show('write', <SharedPlace path="Algebra/Week 1.md" />)
  expect(here).toHaveBeenCalledTimes(1)
  act(() => void vi.advanceTimersByTime(60_000))
  expect(here).toHaveBeenCalledTimes(3)
  show('write', <SharedPlace path="Algebra/Private" />)
  act(() => void vi.advanceTimersByTime(60_000))
  expect(here).toHaveBeenCalledTimes(3)
  expect(here).toHaveBeenLastCalledWith('Algebra')
})

it('names the members and who is here for screen readers, and opens them', () => {
  show('owner', <SpaceMembers path="Algebra" />)
  const button = document.querySelector<HTMLElement>('[aria-label="Members: 2 members, here now: bob"]')!
  act(() => button.click())
  expect(share).toHaveBeenCalledWith('Algebra')
})

it('marks a shared space only', () => {
  show('owner', <><SharedMark path="Algebra" /><SharedMark path="Physics" /></>)
  expect([...document.querySelectorAll('[role=img]')].map((mark) => mark.getAttribute('aria-label'))).toEqual(['Shared with 1 person'])
})
