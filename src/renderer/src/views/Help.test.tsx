// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Help } from './Help'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root
let host: HTMLElement
let opener: HTMLButtonElement
const onOpen = vi.fn()
const onClose = vi.fn()

beforeEach(() => {
  vi.clearAllMocks()
  opener = document.createElement('button')
  document.body.append(opener)
  opener.focus()
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  opener.remove()
})

async function show(to = 'getting-started'): Promise<void> {
  await act(() => Promise.resolve(root.render(<Help to={to} onOpen={onOpen} onClose={onClose} />)))
}

it('opens as a modal dialog, switches topics, and closes on Escape or Close button', async () => {
  await show()
  const dialog = document.querySelector('[role="dialog"]')!
  expect(dialog.getAttribute('aria-modal')).toBe('true')
  expect(document.getElementById(dialog.getAttribute('aria-labelledby')!)?.textContent).toBe('Help')
  expect(document.activeElement).toBe(dialog.querySelector('input[type="search"]'))

  const topicButton = [...dialog.querySelectorAll<HTMLButtonElement>('nav[aria-label="Help topics"] button')][1]
  act(() => topicButton.click())
  expect(onOpen).toHaveBeenCalledOnce()

  act(() => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
  expect(onClose).toHaveBeenCalledTimes(1)

  const closeButton = dialog.querySelector<HTMLButtonElement>('button[aria-label="Close help"]')!
  act(() => closeButton.click())
  expect(onClose).toHaveBeenCalledTimes(2)
})
