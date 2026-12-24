// @vitest-environment happy-dom
import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { BrainSpaceApi, DeckInfo, DeckOptions } from '../../../shared/api'
import { DeckOptionsModal } from './DeckDialogs'
import { FolderLimitsDialog } from './FolderLimitsDialog'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const deck = { id: 1, name: 'Biology', parentId: null } as DeckInfo
const options: DeckOptions = {
  newPerDay: 20,
  reviewsPerDay: 200,
  desiredRetention: 0.9,
  learnSteps: [1, 10],
  relearnSteps: [10],
  fsrs: true,
  showQuestionWithAnswer: true,
  leechAction: 'tag'
}

let host: HTMLElement
let root: Root
const notify = vi.fn()
const onSaved = vi.fn(() => Promise.resolve())
const renameDeck = vi.fn(() => Promise.resolve())
const setDeckOptions = vi.fn(() => Promise.resolve())
const setFolderOptions = vi.fn(() => Promise.resolve())

beforeEach(() => {
  vi.clearAllMocks()
  window.api = {
    getDeckOptions: () => Promise.resolve(options),
    getFolderOptions: () => Promise.resolve({ newPerDay: null, reviewsPerDay: null }),
    renameDeck,
    setDeckOptions,
    setFolderOptions
  } as unknown as BrainSpaceApi
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

const show = (dialog: ReactNode): Promise<void> => act(() => Promise.resolve(root.render(dialog)))
const showDeckOptions = (): Promise<void> =>
  show(<DeckOptionsModal deck={deck} decks={[deck]} notify={notify} onClose={() => {}} onSaved={onSaved} onDelete={() => {}} />)

const field = (label: string): HTMLInputElement =>
  [...document.querySelectorAll('label')].find((l) => l.textContent?.trim() === label)!.querySelector('input')!

const errorOf = (label: string): string | null => {
  const input = field(label)
  const id = input.getAttribute('aria-describedby')
  return input.getAttribute('aria-invalid') === 'true' && id ? document.getElementById(id)!.textContent : null
}

const fill = (label: string, value: string): void =>
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(label), value)
    field(label).dispatchEvent(new Event('input', { bubbles: true }))
  })

const save = (): Promise<void> =>
  act(() => Promise.resolve([...document.querySelectorAll('button')].find((b) => b.textContent === 'Save')!.click()))

it('shows a wrong daily limit of a deck at its field and saves nothing', async () => {
  await showDeckOptions()
  fill('Name', 'Cells')
  fill('New cards per day', '5.5')
  await save()
  expect(errorOf('New cards per day')).toBe('Enter a whole number, 0 or more')
  expect(errorOf('Max reviews per day')).toBeNull()
  expect(renameDeck).not.toHaveBeenCalled()
  expect(setDeckOptions).not.toHaveBeenCalled()
  expect(notify).not.toHaveBeenCalled()

  fill('New cards per day', '5')
  expect(errorOf('New cards per day')).toBeNull()
  await save()
  expect(setDeckOptions).toHaveBeenCalledExactlyOnceWith(1, { ...options, newPerDay: 5 })
  expect(onSaved).toHaveBeenCalledOnce()
})

it('shows wrong learning steps at their field, before the name is saved', async () => {
  await showDeckOptions()
  fill('Name', 'Cells')
  fill('Learning steps (min)', '1 abc')
  fill('Relearning steps (min)', '0')
  await save()
  expect(errorOf('Learning steps (min)')).toBe('Enter minutes above 0, separated by spaces')
  expect(errorOf('Relearning steps (min)')).toBe('Enter minutes above 0, separated by spaces')
  expect(renameDeck).not.toHaveBeenCalled()
  expect(setDeckOptions).not.toHaveBeenCalled()

  fill('Learning steps (min)', '1 15')
  expect(errorOf('Learning steps (min)')).toBeNull()
  fill('Relearning steps (min)', '')
  await save()
  expect(setDeckOptions).toHaveBeenCalledExactlyOnceWith(1, { ...options, learnSteps: [1, 15], relearnSteps: [] })
  expect(notify).not.toHaveBeenCalled()
})

it('shows a name the deck cannot have at the name', async () => {
  renameDeck.mockRejectedValueOnce(new Error('A deck with that name already exists here'))
  await showDeckOptions()
  fill('Name', 'Cells')
  await save()
  expect(errorOf('Name')).toBe('A deck with that name already exists here')
  expect(setDeckOptions).not.toHaveBeenCalled()
  expect(notify).not.toHaveBeenCalled()
})

it('shows a wrong daily limit of a folder at its field, and allows an empty one', async () => {
  await show(<FolderLimitsDialog path="School" name="School" notify={notify} onClose={() => {}} onSaved={() => {}} />)
  fill('Max reviews per day', '-1')
  await save()
  expect(errorOf('Max reviews per day')).toBe('Enter a whole number, 0 or more, or leave it empty')
  expect(errorOf('New cards per day')).toBeNull()
  expect(setFolderOptions).not.toHaveBeenCalled()

  fill('Max reviews per day', '')
  await save()
  expect(setFolderOptions).toHaveBeenCalledExactlyOnceWith('School', { newPerDay: null, reviewsPerDay: null })
  expect(notify).not.toHaveBeenCalled()
})

it('does not take text that is no number for an empty limit', async () => {
  await show(<FolderLimitsDialog path="School" name="School" notify={notify} onClose={() => {}} onSaved={() => {}} />)
  Object.defineProperty(field('New cards per day'), 'validity', { value: { badInput: true } })
  await save()
  expect(errorOf('New cards per day')).toBe('Enter a whole number, 0 or more, or leave it empty')
  expect(setFolderOptions).not.toHaveBeenCalled()
})
