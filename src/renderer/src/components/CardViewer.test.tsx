// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { CardRecord } from '../../../shared/api'
import type { SyncCardVersion } from '../../../shared/sync'
import { CardViewer } from './Cards'

const card = (id: number, front: string): CardRecord => ({ id, front, back: `${front} back`, variants: [], deckId: 1, deckName: 'Spanish', tags: '', suspended: false, bookmarked: false, kind: 'new', due: 0, reps: 0, lapses: 0 })
const version = (front: string): SyncCardVersion => ({ by: 'ada@laptop', at: 1, front, back: 'x', tags: '', variants: null })

let root: Root
let host: HTMLElement
let api: Record<string, unknown>

const flush = (): Promise<void> => act(async () => {
  await Promise.resolve()
  await Promise.resolve()
})

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  api = { onSyncPresence: () => () => {} }
  ;(window as unknown as { api: object }).api = new Proxy(api, { get: (target, name) => target[name as string] ?? (() => Promise.resolve(null)) })
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.useRealTimers()
})

it('shows and restores only the history of the card shown, also when an older answer comes late', async () => {
  let answerFirst: (versions: SyncCardVersion[]) => void = () => {}
  api.syncCardVersions = (id: number) => (id === 1 ? new Promise<SyncCardVersion[]>((resolve) => (answerFirst = resolve)) : Promise.resolve([version('adiós'), version('adiós!')]))
  api.syncCardConflict = () => Promise.resolve(null)
  const restore = vi.fn(() => Promise.resolve())
  api.syncRestoreCardVersion = restore
  act(() => root.render(<CardViewer cards={[card(1, 'hola'), card(2, 'adiós')]} startId={1} decks={[]} notify={() => {}} onClose={() => {}} onChanged={() => Promise.resolve()} />))
  await flush()
  act(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }))
  })
  await flush()
  expect(document.body.textContent).toContain('History (2)')
  answerFirst([version('hola'), version('hola 2'), version('hola 3')])
  await flush()
  expect(document.body.textContent).toContain('History (2)')
  const toggle = [...document.querySelectorAll('button')].find((b) => b.textContent === 'History (2)')!
  act(() => toggle.click())
  const older = [...document.querySelectorAll('button')].filter((b) => b.textContent === 'Restore this version').find((b) => !b.disabled)!
  act(() => older.click())
  await flush()
  expect(restore).toHaveBeenCalledWith(2, version('adiós'))
})

it('repeats the presence while the card is being edited', async () => {
  vi.useFakeTimers()
  const presence = vi.fn(() => Promise.resolve())
  api.syncPresence = presence
  api.syncCardVersions = () => Promise.resolve([])
  act(() => root.render(<CardViewer cards={[card(1, 'hola')]} startId={1} startEditing decks={[]} notify={() => {}} onClose={() => {}} onChanged={() => Promise.resolve()} />))
  await act(async () => {
    await vi.advanceTimersByTimeAsync(25_000)
  })
  expect(presence.mock.calls.length).toBeGreaterThanOrEqual(3)
})

const press = async (key: string): Promise<void> => {
  act(() => void document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })))
  await flush()
}
const heading = (): string => document.querySelector('.modal h2')!.textContent

it('steps, bookmarks, edits and closes by key while the focus is in the dialog', async () => {
  api.syncCardVersions = () => Promise.resolve([])
  const setBookmarked = vi.fn(() => Promise.resolve(null))
  api.setBookmarked = setBookmarked
  const onClose = vi.fn()
  act(() => root.render(<CardViewer cards={[card(1, 'hola'), card(2, 'adiós')]} startId={1} decks={[]} notify={() => {}} onClose={onClose} onChanged={() => Promise.resolve()} />))
  await flush()
  const closeButton = document.querySelector<HTMLElement>('.modal [aria-label="Close"]')!
  closeButton.focus()
  expect(document.activeElement).toBe(closeButton)
  await press('ArrowRight')
  expect(heading()).toBe('2 / 2')
  await press('ArrowLeft')
  expect(heading()).toBe('1 / 2')
  await press('m')
  expect(setBookmarked).toHaveBeenCalledWith([1], true)
  await press('Escape')
  expect(onClose).toHaveBeenCalledTimes(1)
  act(() => closeButton.click())
  expect(onClose).toHaveBeenCalledTimes(2)
  await press('e')
  expect(heading()).toBe('Edit · 1 / 2')
})

it('keeps the buttons of the form in the footer, below what scrolls', async () => {
  api.syncCardVersions = () => Promise.resolve([])
  act(() => root.render(<CardViewer cards={[card(1, 'hola')]} startId={1} startEditing decks={[]} notify={() => {}} onClose={() => {}} onChanged={() => Promise.resolve()} />))
  await flush()
  const buttons = (selector: string): string[] => [...document.querySelectorAll(`${selector} button`)].map((b) => b.textContent.trim())
  expect(buttons('.modal-footer')).toEqual(['Delete', 'Bookmark', 'Cancel', 'Save'])
  expect(buttons('.modal-body')).not.toContain('Save')
})
