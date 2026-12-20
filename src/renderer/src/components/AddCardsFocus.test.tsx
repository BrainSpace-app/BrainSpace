// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { DeckInfo, StudySession } from '../../../shared/api'
import { Study } from '../views/Study'
import { AddCardsDialog } from './AddCardsDialog'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const deck = { id: 1, name: 'Italian', parentId: null, depth: 0, path: 'Italian' } as DeckInfo

let root: Root
let host: HTMLElement
beforeEach(() => {
  ;(window as unknown as { api: object }).api = { onPluginsChanged: () => () => {}, plugins: () => Promise.resolve([]) }
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

const settle = (): Promise<void> => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 20))))
const dialog = <AddCardsDialog decks={[deck]} deckId={1} onAdded={vi.fn()} onClose={vi.fn()} notify={vi.fn()} />

it('opens with the cursor in the front', async () => {
  act(() => root.render(dialog))
  await act(() => vi.dynamicImportSettled())
  const [front] = document.querySelectorAll('.editor-input')
  expect(front).toBeDefined()
  // browsers move the focus along with the selection, happy-dom does not
  expect(front.contains(document.getSelection()!.anchorNode)).toBe(true)
})

it('leaves the keys of a card being studied alone while a dialog is open', async () => {
  const session = {
    item: { card: { id: 7, front: 'ciao', back: 'hello', variants: [] }, queue: 'new', presentation: { type: 'basic' }, intervals: {} },
    counts: { new: 1, learning: 0, review: 0 },
    nextLearningAt: null
  } as unknown as StudySession
  const answer = vi.fn(() => Promise.resolve({ leech: false, suspended: false }))
  Object.assign(window.api, { appEvent: () => Promise.resolve(), study: () => Promise.resolve(session), answer })
  const study = <Study deckId={1} deckName="Italian" decks={[deck]} onDone={vi.fn()} onChanged={vi.fn()} notify={vi.fn()} />
  const press = (key: string): void => act(() => void document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })))

  act(() => root.render(<>{study}{dialog}</>))
  await settle()
  press(' ')
  press('3')
  expect(answer).not.toHaveBeenCalled()

  act(() => root.render(<>{study}</>))
  press(' ')
  press('3')
  await settle()
  expect(answer).toHaveBeenCalledWith(7, 3, expect.any(Number))
})
