// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { CardRecord } from '../../../shared/api'
import { CardList } from './Cards'

const card = (id: number, front: string): CardRecord => ({
  id,
  front,
  back: `${front} back`,
  variants: [],
  deckId: 1,
  deckName: 'Spanish',
  tags: '',
  suspended: false,
  bookmarked: false,
  kind: 'new',
  due: 0,
  reps: 0,
  lapses: 0
})

let root: Root
let host: HTMLElement

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const cards = [card(1, 'hola'), card(2, 'adiós')]
  ;(window as unknown as { api: object }).api = new Proxy(
    { searchCards: () => Promise.resolve(cards), onSyncPresence: () => () => {} },
    { get: (api, name) => (api as Record<string | symbol, unknown>)[name] ?? (() => Promise.resolve(null)) }
  )
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

async function renderList(): Promise<void> {
  vi.useFakeTimers()
  act(() =>
    root.render(
      <CardList decks={[]} deckId={1} query="" version={0} onCount={vi.fn()} onChanged={vi.fn()} onTag={vi.fn()} notify={vi.fn()} />
    )
  )
  await act(async () => {
    await vi.advanceTimersByTimeAsync(300)
  })
  vi.useRealTimers()
}

it('opens a card from a button on its front', async () => {
  await renderList()
  const open = [...host.querySelectorAll('tbody button')].find((b) => b.textContent === 'hola') as HTMLButtonElement
  expect(open).toBeDefined()
  act(() => open.click())
  expect(document.querySelector('[role="dialog"]')).not.toBeNull()
})

it('selects cards with labelled checkboxes', async () => {
  await renderList()
  const second = host.querySelector('[role="checkbox"][aria-label="Select card 2"]') as HTMLButtonElement
  expect(second.getAttribute('aria-checked')).toBe('false')
  act(() => second.click())
  expect(second.getAttribute('aria-checked')).toBe('true')

  const all = host.querySelector('[role="checkbox"][aria-label="Select all cards"]') as HTMLButtonElement
  expect(all.getAttribute('aria-checked')).toBe('mixed')
  act(() => all.click())
  expect(host.querySelectorAll('tbody [role="checkbox"][aria-checked="true"]')).toHaveLength(2)
})
