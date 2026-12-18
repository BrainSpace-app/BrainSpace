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

it('opens a context menu at the pointer, runs a picked item and closes', () => {
  const open = vi.fn()
  act(() => root.render(<ContextMenuButton items={[['Open', open], ['Delete', vi.fn(), true]]} />))
  act(() => {
    host.querySelector('button')!.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 100, clientY: 50 }))
  })
  const anchor = document.querySelector<HTMLElement>('[aria-haspopup="menu"]')!
  expect([anchor.style.left, anchor.style.top]).toEqual(['100px', '50px'])
  expect(items().map((item) => item.textContent)).toEqual(['Open', 'Delete'])
  expect(items()[1].dataset.variant).toBe('destructive')
  act(() => items()[0].click())
  expect(open).toHaveBeenCalledTimes(1)
  expect(items()).toEqual([])
})

it('closes a context menu on Escape and when the window loses focus', () => {
  act(() => root.render(<ContextMenuButton items={[['Open', vi.fn()]]} />))
  const show = (): void =>
    act(() => {
      host.querySelector('button')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
  show()
  act(() => {
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  })
  expect(items()).toEqual([])
  show()
  act(() => {
    window.dispatchEvent(new Event('blur'))
  })
  expect(items()).toEqual([])
})
