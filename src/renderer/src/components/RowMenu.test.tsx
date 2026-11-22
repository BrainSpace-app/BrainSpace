// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { RowMenu } from './RowMenu'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root
let host: HTMLElement
beforeEach(() => {
  host = document.createElement('main')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  document.body.innerHTML = ''
})

const items = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]

it('opens from the keyboard with the first item focused, and an item runs its action and closes the menu', () => {
  const edit = vi.fn()
  const remove = vi.fn()
  act(() => {
    root.render(<RowMenu items={[['Edit dashboard', edit], ['Delete deck…', remove, true]]} />)
  })
  const button = host.querySelector('button')!
  act(() => {
    button.focus()
    button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  })
  expect(items().map((item) => item.textContent)).toEqual(['Edit dashboard', 'Delete deck…'])
  expect(document.activeElement).toBe(items()[0])
  expect(items()[1].dataset.variant).toBe('destructive')
  act(() => items()[1].click())
  expect(remove).toHaveBeenCalledTimes(1)
  expect(items()).toEqual([])
})
