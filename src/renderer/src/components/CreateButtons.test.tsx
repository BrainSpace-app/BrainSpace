// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { CreateButtons } from './CreateButtons'

let root: Root
let host: HTMLElement

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

async function choose(name: string) {
  const button = host.querySelector('button')!
  act(() => {
    button.focus()
    button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  })
  const items = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
  act(() => items.find((item) => item.textContent?.trim() === name)!.click())
  await act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)))
}

it('offers a deck, a note and a folder', async () => {
  const [onDeck, onNote, onFolder] = [vi.fn(), vi.fn(), vi.fn()]
  act(() => root.render(<CreateButtons onDeck={onDeck} onNote={onNote} onFolder={onFolder} />))
  await choose('New deck')
  await choose('New note')
  await choose('New note')
  await choose('New folder')
  expect([onDeck, onNote, onFolder].map((f) => f.mock.calls.length)).toEqual([1, 2, 1])
})

it('offers a new space when spaces can be made', async () => {
  const onSpace = vi.fn()
  act(() => root.render(<CreateButtons onDeck={vi.fn()} onNote={vi.fn()} onFolder={vi.fn()} onSpace={onSpace} />))
  await choose('New space')
  expect(onSpace).toHaveBeenCalledTimes(1)
})
