// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { BrainSpaceApi, CardRecord, DeckInfo } from '../../../shared/api'
import { BookmarkFilter } from './Bookmark'
import { CardList } from './Cards'
import { Dialog, DialogContent, DialogTitle } from './shadcn/dialog'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const deck = { id: 1, name: 'Biology', parentId: null, path: 'Biology', depth: 0, showQuestionWithAnswer: true } as unknown as DeckInfo

const card = (id: number, front: string, bookmarked: boolean): CardRecord => ({
  id,
  front,
  back: 'answer',
  variants: [],
  deckId: 1,
  deckName: 'Biology',
  tags: '',
  suspended: false,
  bookmarked,
  kind: 'new',
  due: 0,
  reps: 0,
  lapses: 0
})

let host: HTMLElement
let root: Root
let setBookmarked: ReturnType<typeof vi.fn>

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  setBookmarked = vi.fn(() => Promise.resolve(3))
  const answers: Record<string, unknown> = {
    searchCards: [card(1, 'Mitochondria', true), card(2, 'Ribosome', false)],
    settings: {},
    pluginInfo: [],
    plugins: []
  }
  window.api = new Proxy(
    {},
    {
      get: (_target, name: string) =>
        name === 'setBookmarked' ? setBookmarked : name.startsWith('on') ? () => () => {} : () => Promise.resolve(answers[name])
    }
  ) as BrainSpaceApi
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

const renderList = async (): Promise<void> => {
  await act(() => Promise.resolve(root.render(<CardList decks={[deck]} deckId={1} query="" version={0} onCount={vi.fn()} onChanged={vi.fn()} onTag={vi.fn()} notify={vi.fn()} />)))
  await act(() => new Promise((resolve) => setTimeout(resolve, 250)))
}
const button = (name: string): HTMLButtonElement => host.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!
const buttonWithText = (text: string): HTMLButtonElement => [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === text)!

it('marks only the bookmarked cards in the list', async () => {
  await renderList()
  const rows = [...host.querySelectorAll('tbody tr')]
  expect(rows[0].querySelector('[aria-label="Bookmarked"]')).not.toBeNull()
  expect(rows[1].querySelector('[aria-label="Bookmarked"]')).toBeNull()
})

it('bookmarks and un-bookmarks one card from its row', async () => {
  await renderList()
  await act(() => Promise.resolve(button('Remove bookmark').click()))
  expect(setBookmarked).toHaveBeenLastCalledWith([1], false)
  await act(() => Promise.resolve(button('Bookmark').click()))
  expect(setBookmarked).toHaveBeenLastCalledWith([2], true)
})

it('bookmarks several selected cards at once', async () => {
  await renderList()
  await act(() => Promise.resolve(host.querySelector<HTMLButtonElement>('[role="checkbox"][aria-label="Select all cards"]')!.click()))
  expect(host.querySelector('.bulk-bar')?.textContent).toContain('2 cards selected')
  await act(() => Promise.resolve(buttonWithText('Bookmark').click()))
  expect(setBookmarked).toHaveBeenLastCalledWith([1, 2], true)
})

it('offers bookmarking in the right-click menu', async () => {
  await renderList()
  act(() => {
    host.querySelectorAll('tbody tr')[1].querySelector('td')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
  })
  const items = [...document.querySelectorAll('[role="menu"] [role="menuitem"]')].map((b) => b.textContent)
  expect(items).toContain('Bookmark')
  expect(items).not.toContain('Remove bookmark')
})

it('keeps the search to bookmarked cards with a toggle that writes the term into the search', async () => {
  const onChange = vi.fn()
  await act(() => Promise.resolve(root.render(<BookmarkFilter query="cell" onChange={onChange} />)))
  const toggle = host.querySelector<HTMLButtonElement>('button')!
  expect(toggle.getAttribute('aria-pressed')).toBe('false')
  act(() => toggle.click())
  expect(onChange).toHaveBeenLastCalledWith('is:bookmarked cell')

  await act(() => Promise.resolve(root.render(<BookmarkFilter query="is:bookmarked cell" onChange={onChange} />)))
  expect(host.querySelector('button')!.getAttribute('aria-pressed')).toBe('true')
  act(() => host.querySelector<HTMLButtonElement>('button')!.click())
  expect(onChange).toHaveBeenLastCalledWith('cell')
})

it('selects all cards with the shortcut, but not behind a shadcn dialog', async () => {
  const selectAll = (): KeyboardEvent => {
    const event = new KeyboardEvent('keydown', { key: 'a', metaKey: true, bubbles: true, cancelable: true })
    act(() => void document.body.dispatchEvent(event))
    return event
  }
  await renderList()
  const over = document.createElement('div')
  document.body.append(over)
  const overRoot = createRoot(over)
  act(() =>
    overRoot.render(
      <Dialog open>
        <DialogContent aria-describedby={undefined}>
          <DialogTitle>Help</DialogTitle>
        </DialogContent>
      </Dialog>
    )
  )
  expect(selectAll().defaultPrevented).toBe(false)
  act(() => overRoot.unmount())
  over.remove()
  expect(selectAll().defaultPrevented).toBe(true)
})
