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
const onIntroduction = vi.fn()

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
  await act(() => Promise.resolve(root.render(<Help to={to} onOpen={onOpen} onClose={onClose} onIntroduction={onIntroduction} />)))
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

it('offers the introduction, on every page of the help', async () => {
  await show('studying')
  const button = [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Watch the introduction')!
  act(() => button.click())
  expect(onIntroduction).toHaveBeenCalledOnce()
})

it('leaves the introduction out over an open dialog, which would cover the tour', async () => {
  const dialog = document.createElement('div')
  dialog.setAttribute('role', 'dialog')
  document.body.append(dialog)
  await show('studying#deck-options')
  expect(document.querySelector('[aria-label="Close help"]')).not.toBeNull()
  expect([...document.querySelectorAll('button')].map((b) => b.textContent.trim())).not.toContain('Watch the introduction')
  dialog.remove()
})

it('names only the topic below the title of a search result', async () => {
  await show()
  const search = document.querySelector<HTMLInputElement>('input[type="search"]')!
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'suspend')
    search.dispatchEvent(new Event('input', { bubbles: true }))
  })
  const topics = [...document.querySelectorAll('[aria-live="polite"] button b + span')].map((line) => line.textContent)
  expect(topics).toContain('How studying works')
})
