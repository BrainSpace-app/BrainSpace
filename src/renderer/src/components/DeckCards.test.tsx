// @vitest-environment happy-dom
import { $getRoot, getNearestEditorFromDOMNode } from 'lexical'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { CardInput, CardRecord, DeckInfo } from '../../../shared/api'
import { CARD_TYPE_SETTING } from '../../../shared/cardTypes'
import type { PluginInfo } from '../../../shared/plugins'
import { setPluginInfos } from '../plugins/info'
import { updateSetting } from '../settings'
import { BookmarkedCards } from './BookmarkedCards'
import { DeckCards } from './DeckCards'
import { FieldInput } from './FieldInput'

const deck = { id: 3, name: 'Verbs', path: 'Verbs', parentId: null, depth: 0, total: 0 } as DeckInfo

let root: Root
let host: HTMLElement
let cards: CardRecord[]
const notify = vi.fn()
const onChanged = vi.fn()
const addCard = vi.fn()
const searchCards = vi.fn()

const stored = (input: CardInput): CardRecord => ({
  id: cards.length + 1,
  front: input.front,
  back: input.back,
  variants: [],
  deckId: 3,
  deckName: 'Verbs',
  tags: '',
  suspended: false,
  bookmarked: false,
  kind: 'new',
  due: 0,
  reps: 0,
  lapses: 0
})

const wait = (ms: number): Promise<void> => act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)))

function Page() {
  return <DeckCards deck={{ ...deck, total: cards.length }} decks={[deck]} version={onChanged.mock.calls.length} notify={notify} onChanged={onChanged} />
}
const show = async (): Promise<void> => {
  act(() => root.render(<Page />))
  await wait(200)
}

const field = (label: string): HTMLInputElement => host.querySelector(`input[aria-label^="${label}"]`)!
const front = (): HTMLInputElement => field('Front of')
const back = (): HTMLInputElement => field('Back of')
const type = (input: HTMLInputElement, text: string): void =>
  act(() => {
    input.focus()
    Reflect.set(Object.getPrototypeOf(input) as object, 'value', text, input)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
const press = (input: HTMLInputElement, key: string, init: KeyboardEventInit = {}): void =>
  act(() => {
    input.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }))
  })
const add = async (f: string, b: string): Promise<void> => {
  type(front(), f)
  type(back(), b)
  press(back(), 'Enter')
  await wait(0)
}

beforeEach(async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  cards = []
  notify.mockReset()
  onChanged.mockReset()
  onChanged.mockImplementation(() => root.render(<Page />))
  addCard.mockReset()
  addCard.mockImplementation((input: CardInput) => {
    const card = stored(input)
    cards = [card, ...cards]
    return Promise.resolve(card)
  })
  searchCards.mockReset()
  searchCards.mockImplementation((query: string) => Promise.resolve(cards.filter((c) => c.front.includes(query))))
  const calls: Record<string, unknown> = { addCard, searchCards }
  ;(window as unknown as { api: object }).api = new Proxy(calls, {
    get: (api, name: string) => api[name] ?? (name.startsWith('on') ? () => () => {} : () => Promise.resolve(undefined))
  })
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await show()
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  setPluginInfos([])
})

it('adds cards one after another to an empty deck with the keyboard', async () => {
  expect(host.textContent).toContain('No cards yet.')
  type(front(), 'essere')
  press(front(), 'Enter')
  expect(document.activeElement).toBe(back())
  expect(addCard).not.toHaveBeenCalled()
  type(back(), 'to be')
  press(back(), 'Enter')
  await wait(0)
  await wait(200)

  expect(addCard).toHaveBeenCalledExactlyOnceWith({ deckId: 3, front: 'essere', back: 'to be', tags: '', variants: [] })
  expect([front().value, back().value]).toEqual(['', ''])
  expect(document.activeElement).toBe(front())
  expect(onChanged).toHaveBeenCalledOnce()
  expect(host.querySelector('tbody')!.textContent).toContain('essere')
  expect(host.textContent).toContain('1 card')
  expect(notify).not.toHaveBeenCalled()

  await add('avere', 'to have')
  expect(addCard).toHaveBeenCalledTimes(2)
})

it('adds with the button, and from the front when the back is filled', async () => {
  const button = host.querySelector<HTMLButtonElement>('button[aria-label="Add the card to Verbs"]')!
  expect(button.disabled).toBe(true)
  type(front(), 'a')
  type(back(), 'b')
  act(() => button.click())
  await wait(0)
  type(back(), 'd')
  type(front(), 'c')
  press(front(), 'Enter')
  await wait(0)
  expect(addCard).toHaveBeenCalledTimes(2)
})

it('goes to the empty front instead of adding a card without one', () => {
  type(front(), '   ')
  type(back(), 'to be')
  press(back(), 'Enter')
  expect(addCard).not.toHaveBeenCalled()
  expect(document.activeElement).toBe(front())
})

it('empties the row with Escape', () => {
  type(front(), 'essere')
  type(back(), 'to be')
  press(back(), 'Escape')
  expect([front().value, back().value]).toEqual(['', ''])
  expect(document.activeElement).toBe(front())
})

it('leaves Enter and Escape to a running composition', () => {
  type(front(), 'に')
  type(back(), 'ほん')
  press(back(), 'Enter', { isComposing: true })
  press(back(), 'Enter', { keyCode: 229 })
  press(back(), 'Escape', { isComposing: true })
  expect(addCard).not.toHaveBeenCalled()
  expect(back().value).toBe('ほん')
})

it('adds a card once for a fast double Enter and a held Enter', async () => {
  let finish = (_card: CardRecord): void => {}
  addCard.mockImplementation(() => new Promise<CardRecord>((resolve) => (finish = resolve)))
  type(front(), 'essere')
  type(back(), 'to be')
  act(() => {
    for (let i = 0; i < 2; i++) back().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
  })
  press(back(), 'Enter')
  press(back(), 'Enter', { repeat: true })
  expect(addCard).toHaveBeenCalledOnce()
  act(() => finish(stored({ deckId: 3, front: 'essere', back: 'to be', tags: '' })))
  await wait(0)
  press(front(), 'Enter')
  expect(addCard).toHaveBeenCalledOnce()
})

it('keeps the text and shows the error when saving fails, and can try again', async () => {
  addCard.mockRejectedValueOnce(new Error('disk full'))
  await add('essere', 'to be')
  expect(notify).toHaveBeenCalledExactlyOnceWith('disk full', 'error')
  expect([front().value, back().value]).toEqual(['essere', 'to be'])
  expect(onChanged).not.toHaveBeenCalled()
  press(back(), 'Enter')
  await wait(0)
  expect(addCard).toHaveBeenCalledTimes(2)
  expect(front().value).toBe('')
})

it('says so when the filter hides the new card, and keeps the filter', async () => {
  type(field('Search the cards'), 'ess')
  await add('avere', 'to have')
  expect(notify).toHaveBeenCalledExactlyOnceWith('Card added. The filter hides it in this list.')
  expect(field('Search the cards').value).toBe('ess')
  notify.mockClear()
  await add('essere', 'to be')
  expect(notify).not.toHaveBeenCalled()
})

it('does not take the focus back from another field', async () => {
  let finish = (_card: CardRecord): void => {}
  addCard.mockImplementation(() => new Promise<CardRecord>((resolve) => (finish = resolve)))
  await add('essere', 'to be')
  act(() => field('Search the cards').focus())
  act(() => finish(stored({ deckId: 3, front: 'essere', back: 'to be', tags: '' })))
  await wait(0)
  expect(document.activeElement).toBe(field('Search the cards'))
})

it('keeps plain keys from the page, leaves shortcuts alone and starts no drag of the widget', () => {
  const keys = vi.fn()
  const drag = vi.fn()
  window.addEventListener('keydown', keys)
  host.addEventListener('dragstart', drag)
  press(front(), 'a')
  press(front(), 'Escape')
  expect(keys).not.toHaveBeenCalled()
  press(front(), 'k', { metaKey: true })
  expect(keys).toHaveBeenCalledOnce()
  const row = host.querySelector('[role="group"][aria-label="Add a card to Verbs"]')!
  expect(row.getAttribute('draggable')).toBe('true')
  const event = new Event('dragstart', { bubbles: true, cancelable: true })
  act(() => void row.dispatchEvent(event))
  expect(event.defaultPrevented).toBe(true)
  window.removeEventListener('keydown', keys)
})

it.each(['<b>', 'a < b', 'a <b and c> d', 'R&D', '&lt;', '  spaced  out ', '"quoted"', 'a\u00a0b', '\\(x < y\\)'])('saves %j as the Add cards dialog does', async (text) => {
  await add(text, 'x')
  const saved = (addCard.mock.calls[0][0] as CardInput).front

  const typed = vi.fn()
  act(() => root.render(<FieldInput label="Front" value="" onChange={typed} notify={notify} />))
  await wait(0)
  const editor = getNearestEditorFromDOMNode(host.querySelector('.editor-input'))!
  act(() => editor.update(() => void $getRoot().selectEnd().insertText(text), { discrete: true }))
  await wait(0)
  expect(saved).toBe((typed.mock.lastCall![0] as string).trim())
})

it('lets AI add card types when that is switched on for every added card', async () => {
  const suggestVariants = vi.fn(() => Promise.resolve([]))
  const addCardVariants = vi.fn(() => Promise.resolve([]))
  Object.assign(window.api, { suggestVariants, addCardVariants })
  await add('off', 'x')
  expect(suggestVariants).not.toHaveBeenCalled()

  act(() => {
    updateSetting(CARD_TYPE_SETTING, (s) => s, () => ({ on: true, autoAi: true, enabled: ['cloze'] }))
    setPluginInfos([{ id: 'ai', enabled: true, status: 'ok', extends: ['cards.suggestVariants'] } as unknown as PluginInfo])
  })
  await add('on', 'x')
  expect(suggestVariants).toHaveBeenCalledExactlyOnceWith('on', 'x', expect.arrayContaining(['cloze']))
  expect(addCardVariants).toHaveBeenCalledExactlyOnceWith(2, [])
  act(() => updateSetting(CARD_TYPE_SETTING, (s) => s, () => null))
})

it('has no row in the bookmarks widget', async () => {
  act(() => root.render(<BookmarkedCards decks={[3]} allDecks={[deck]} version={0} notify={notify} onChanged={onChanged} />))
  await wait(200)
  expect(host.textContent).not.toBe('')
  expect(front()).toBeNull()
})
