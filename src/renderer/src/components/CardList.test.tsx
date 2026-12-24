// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { CardRecord } from '../../../shared/api'
import { previewText } from '../util'
import { CardList } from './Cards'

vi.mock('../util', async (importOriginal) => {
  const util = await importOriginal<typeof import('../util')>()
  return { ...util, previewText: vi.fn(util.previewText) }
})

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
let cards: CardRecord[]

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  cards = [card(1, 'hola'), card(2, 'adiós')]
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

async function renderList(version = 0, onCount = vi.fn()): Promise<void> {
  vi.useFakeTimers()
  act(() =>
    root.render(
      <CardList decks={[]} deckId={1} query="" version={version} onCount={onCount} onChanged={vi.fn()} onTag={vi.fn()} notify={vi.fn()} />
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

const renderedRows = (): unknown[] => vi.mocked(previewText).mock.calls.map(([text]) => text)

it('renders again only the row whose selection changed', async () => {
  await renderList()
  vi.mocked(previewText).mockClear()
  act(() => (host.querySelector('[aria-label="Select card 2"]') as HTMLButtonElement).click())
  expect(renderedRows()).toEqual(['adiós', 'adiós back'])
})

it('renders no row again and reports no new count when a reload finds the same cards', async () => {
  const onCount = vi.fn()
  await renderList(0, onCount)
  vi.mocked(previewText).mockClear()
  await renderList(1, onCount)
  expect(renderedRows()).toEqual([])
  expect(onCount.mock.calls).toEqual([[2, false]])
})

it('lists tags, card types and the due date without columns of their own', async () => {
  cards = [
    card(1, 'hola'),
    { ...card(2, 'adiós'), tags: 'verbs', kind: 'review', due: Date.now() - 1000, variants: [{ type: 'typed', question: '', answer: 'bye' }] }
  ]
  await renderList()
  const headers = [...host.querySelectorAll('thead th')].map((th) => th.textContent).filter(Boolean)
  expect(headers).toEqual(['#', 'Front', 'Back', 'Status'])

  const [plain, tagged] = [...host.querySelectorAll('tbody tr')].map((row) => [...row.querySelectorAll('td')])
  expect(plain[2].textContent).toBe('hola')
  expect(plain[2].children).toHaveLength(1)
  expect(tagged[2].textContent).toBe('adiósverbs')
  expect(tagged[2].querySelector('[title^="Also studied as"]')).not.toBeNull()
  expect(tagged[4].textContent).toBe('Reviewdue now')
})

it('lists the cards on one line each when it is compact', async () => {
  vi.useFakeTimers()
  act(() =>
    root.render(<CardList compact decks={[]} deckId={1} query="" version={0} onCount={vi.fn()} onChanged={vi.fn()} onTag={vi.fn()} notify={vi.fn()} />)
  )
  await act(async () => {
    await vi.advanceTimersByTimeAsync(300)
  })
  vi.useRealTimers()
  expect(host.querySelector('table.cards')!.className).toContain('compact')
})
