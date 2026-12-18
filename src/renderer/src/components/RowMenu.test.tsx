// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { RowMenu, useContextMenu, type MenuItem } from './RowMenu'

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
  vi.restoreAllMocks()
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

it('mounts the dropdown only once the button is hovered, and keeps the button usable as a menu button meanwhile', () => {
  act(() => root.render(<RowMenu items={[['Open', vi.fn()]]} />))
  const button = host.querySelector('button')!
  expect(button.getAttribute('aria-haspopup')).toBe('menu')
  expect(button.getAttribute('aria-expanded')).toBe('false')
  expect(button.dataset.state).toBeUndefined()
  act(() => {
    button.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }))
  })
  expect(host.querySelector('button')!.dataset.state).toBe('closed')
  expect(items()).toEqual([])
})

it('opens on a press that comes before the dropdown is mounted', () => {
  act(() => root.render(<RowMenu items={[['Open', vi.fn()]]} />))
  act(() => {
    host.querySelector('button')!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 }))
  })
  expect(items().map((item) => item.textContent)).toEqual(['Open'])
})

function ContextMenuButton({ items }: { items: MenuItem[] }) {
  const context = useContextMenu()
  return (
    <>
      <button onClick={(e) => context.show(e, items)}>Organize</button>
      {context.menu}
    </>
  )
}

it.each([
  { opens: 'at the pointer when there is room', pointer: [100, 50], size: [200, 300], at: [100, 50] },
  { opens: 'further up and left near the bottom right corner', pointer: [990, 590], size: [200, 300], at: [792, 292] },
  { opens: 'at the top left edge when it is larger than the window', pointer: [100, 50], size: [1200, 2000], at: [8, 8] }
])('opens a context menu $opens', ({ pointer, size, at }) => {
  vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1000)
  vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(600)
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(size[0])
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(size[1])
  act(() => root.render(<ContextMenuButton items={[['Open', vi.fn()]]} />))
  act(() => {
    host.querySelector('button')!.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: pointer[0], clientY: pointer[1] }))
  })
  const { left, top } = document.querySelector<HTMLElement>('[role="menu"]')!.style
  expect([left, top]).toEqual([`${at[0]}px`, `${at[1]}px`])
})
