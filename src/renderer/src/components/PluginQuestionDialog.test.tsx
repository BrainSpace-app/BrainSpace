// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { PluginQuestion } from '../../../shared/plugins'
import { PluginQuestionDialog } from './PluginQuestionDialog'
import { Dialog, DialogContent, DialogTitle } from './shadcn/dialog'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const biology: PluginQuestion = { id: 'q1', title: 'Study helper wants to delete a deck', text: 'This deletes the deck “<b>Biology</b>”.', action: 'Delete' }
const physics: PluginQuestion = { ...biology, id: 'q2', text: 'This deletes the deck “Physics”.' }

let root: Root
let open: PluginQuestion | null
let tell: (question: PluginQuestion | null) => void
const answer = vi.fn(() => Promise.resolve())

const render = (ui = <PluginQuestionDialog />): Promise<void> => act(() => Promise.resolve(root.render(ui)))
const button = (text: string): HTMLButtonElement => [...document.querySelectorAll('button')].find((b) => b.textContent === text)!
const dialog = (): Element | null => document.querySelector('.modal')
const settle = (): void => act(() => void vi.advanceTimersByTime(1000))

beforeEach(() => {
  vi.useFakeTimers()
  answer.mockClear()
  open = null
  window.api = {
    pluginQuestion: () => Promise.resolve(open),
    answerPluginQuestion: answer,
    onPluginQuestion: (handler: typeof tell) => {
      tell = handler
      return () => {}
    }
  } as unknown as typeof window.api
  const host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  document.body.innerHTML = ''
  vi.useRealTimers()
})

it('shows the question as plain text, with the focus on the safe answer', async () => {
  await render()
  expect(dialog()).toBeNull()
  act(() => tell(biology))
  expect(dialog()!.textContent).toContain('This deletes the deck “<b>Biology</b>”.')
  expect(document.querySelector('h2')!.textContent).toBe(biology.title)
  expect(document.activeElement).toBe(button("Don't allow"))
  expect(document.getElementById(document.activeElement!.getAttribute('aria-describedby')!)!.textContent).toBe(biology.text)
})

it('sends the answer of each button and closes', async () => {
  await render()
  act(() => tell(biology))
  settle()
  act(() => button('Delete').click())
  expect(answer).toHaveBeenLastCalledWith('q1', true)
  expect(dialog()).toBeNull()
  act(() => tell(physics))
  act(() => button("Don't allow").click())
  expect(answer).toHaveBeenLastCalledWith('q2', false)
  expect(dialog()).toBeNull()
})

it('does not take a click meant for the question before it', async () => {
  await render()
  act(() => tell(biology))
  settle()
  act(() => tell(physics))
  act(() => button('Delete').click())
  expect(answer).not.toHaveBeenCalled()
  settle()
  act(() => button('Delete').click())
  expect(answer).toHaveBeenCalledWith('q2', true)
})

it('says no on Escape', async () => {
  await render()
  act(() => tell(biology))
  act(() => void document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })))
  expect(answer).toHaveBeenCalledExactlyOnceWith('q1', false)
  expect(dialog()).toBeNull()
})

it('shows a question that was open before the window loaded, and goes when it is over', async () => {
  open = biology
  await render()
  expect(dialog()).not.toBeNull()
  act(() => tell(null))
  expect(dialog()).toBeNull()
  expect(answer).not.toHaveBeenCalled()
})

it('comes over the settings, and leaves them open', async () => {
  const closeSettings = vi.fn()
  await render(
    <>
      <PluginQuestionDialog />
      <Dialog open onOpenChange={closeSettings}>
        <DialogContent aria-describedby={undefined}>
          <DialogTitle>Settings</DialogTitle>
          <button>Theme</button>
        </DialogContent>
      </Dialog>
    </>
  )
  act(() => button('Theme').focus())
  act(() => tell(biology))
  expect([...document.querySelectorAll('[role="dialog"]')].at(-1)).toBe(dialog())
  expect(document.activeElement).toBe(button("Don't allow"))
  act(() => void document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })))
  expect(answer).toHaveBeenCalledWith('q1', false)
  expect(closeSettings).not.toHaveBeenCalled()
  expect(document.activeElement).toBe(button('Theme'))
})
