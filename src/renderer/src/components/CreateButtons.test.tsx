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

it('has one button for a deck, a note and a folder', () => {
  const [onDeck, onNote, onFolder] = [vi.fn(), vi.fn(), vi.fn()]
  act(() => root.render(<CreateButtons onDeck={onDeck} onNote={onNote} onFolder={onFolder} />))
  const click = (name: string): void => act(() => host.querySelector<HTMLButtonElement>(`[aria-label="${name}"]`)!.click())
  click('New deck')
  click('New note')
  click('New note')
  click('New folder')
  expect([onDeck, onNote, onFolder].map((f) => f.mock.calls.length)).toEqual([1, 2, 1])
})

it('has a button for a new space when spaces can be made', () => {
  const onSpace = vi.fn()
  act(() => root.render(<CreateButtons onDeck={vi.fn()} onNote={vi.fn()} onFolder={vi.fn()} onSpace={onSpace} />))
  act(() => host.querySelector<HTMLButtonElement>('[aria-label="New space"]')!.click())
  expect(onSpace).toHaveBeenCalledTimes(1)
})
