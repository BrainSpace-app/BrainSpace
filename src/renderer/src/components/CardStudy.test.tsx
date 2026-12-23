// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { BrainSpaceApi } from '../../../shared/api'
import { CardStudy, type StudyMode } from './CardStudy'
import { Dialog, DialogContent, DialogTitle } from './shadcn/dialog'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let host: HTMLElement
let root: Root
const answer = vi.fn(() => Promise.resolve({ leech: false, suspended: false }))
const ids = [1, 2]

beforeEach(() => {
  answer.mockClear()
  window.api = new Proxy(
    {
      answer,
      getCard: (id: number) => Promise.resolve({ id, deckId: 1, deckName: 'Verbs', front: `question ${id}`, back: `solution ${id}`, tags: '', variants: [] }),
      cardIntervals: () => Promise.resolve(['1m', '6m', '10m', '4d'])
    },
    { get: (own: Record<string, unknown>, name: string) => own[name] ?? (name.startsWith('on') ? () => () => {} : () => Promise.resolve([])) }
  ) as unknown as BrainSpaceApi
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

const show = (mode: StudyMode, picture = false): Promise<void> =>
  act(() => {
    root.render(
      <>
        <CardStudy ids={ids} mode={mode} onEdit={vi.fn()} onAnswered={vi.fn()} onClose={vi.fn()} notify={vi.fn()} />
        <Dialog open={picture}>
          <DialogContent aria-describedby={undefined}>
            <DialogTitle>Picture</DialogTitle>
          </DialogContent>
        </Dialog>
      </>
    )
    return Promise.resolve()
  })
const press = async (target: EventTarget, key: string): Promise<KeyboardEvent> => {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
  await act(() => {
    target.dispatchEvent(event)
    return Promise.resolve()
  })
  return event
}
const button = (label: string): HTMLButtonElement => [...document.querySelectorAll('button')].find((b) => b.textContent?.includes(label))!

it('leaves Enter and space to the focused button, and still rates with the number keys', async () => {
  await show('practice')
  await press(document.body, ' ')
  expect(document.body.textContent).toContain('solution 1')
  for (const label of ['Edit', 'Again']) {
    for (const key of ['Enter', ' ']) {
      button(label).focus()
      expect((await press(button(label), key)).defaultPrevented).toBe(false)
    }
  }
  expect(answer).not.toHaveBeenCalled()
  await press(button('Again'), '2')
  expect(answer).toHaveBeenCalledExactlyOnceWith(1, 2, expect.any(Number))
})

it('starts on Show answer, so that the space bar reveals the card also when it can go back', async () => {
  await show('explore')
  expect(document.activeElement).toBe(button('Show answer'))
})

it('ignores its keys while a shadcn dialog is open over it', async () => {
  await show('practice')
  await press(document.body, ' ')
  await show('practice', true)
  await press(document.querySelector('[data-slot="dialog-content"]')!, '3')
  await press(document.body, 'Enter')
  expect(answer).not.toHaveBeenCalled()
  await show('practice')
  await press(document.body, '3')
  expect(answer).toHaveBeenCalledTimes(1)
})
