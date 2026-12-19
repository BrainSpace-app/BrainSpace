// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { DropdownMenuItem } from './shadcn/dropdown-menu'
import { MenuButton, SharedMenuProvider } from './SharedMenu'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root
let host: HTMLElement
beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  document.body.innerHTML = ''
})

const items = (): string[] => [...document.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent ?? '')
const button = (name: string): HTMLElement => host.querySelector<HTMLElement>(`[aria-label="${name}"]`)!
const press = (target: Element, key: string): void =>
  act(() => {
    target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
  })
const afterFocusReturn = (): Promise<void> => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)))

function Rows({ onPick }: { onPick: (row: string) => void }) {
  return (
    <SharedMenuProvider>
      {['First', 'Second'].map((row) => (
        <MenuButton key={row} trigger={<button aria-label={`Options for ${row}`}>⋯</button>}>
          <DropdownMenuItem onSelect={() => onPick(row)}>Rename {row}</DropdownMenuItem>
        </MenuButton>
      ))}
    </SharedMenuProvider>
  )
}

it('opens one menu for the button pressed from the keyboard, and gives the focus back on Escape', async () => {
  act(() => root.render(<Rows onPick={vi.fn()} />))
  expect(items()).toEqual([])
  const second = button('Options for Second')
  second.focus()
  press(second, 'Enter')
  expect(items()).toEqual(['Rename Second'])
  expect(second.getAttribute('aria-expanded')).toBe('true')
  expect(second.dataset.state).toBe('open')
  expect(button('Options for First').getAttribute('aria-expanded')).toBe('false')
  press(document.activeElement!, 'Escape')
  await afterFocusReturn()
  expect(items()).toEqual([])
  expect(second.getAttribute('aria-expanded')).toBe('false')
  expect(document.activeElement).toBe(second)
})

it('opens on a press of the main button and runs the picked item', () => {
  const onPick = vi.fn()
  act(() => root.render(<Rows onPick={onPick} />))
  act(() => {
    button('Options for First').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 }))
  })
  expect(items()).toEqual(['Rename First'])
  act(() => document.querySelector<HTMLElement>('[role="menuitem"]')!.click())
  expect(onPick).toHaveBeenCalledWith('First')
  expect(items()).toEqual([])
})

it('ignores a press of another mouse button and other keys', () => {
  act(() => root.render(<Rows onPick={vi.fn()} />))
  const first = button('Options for First')
  act(() => {
    first.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 2 }))
  })
  press(first, 'a')
  expect(items()).toEqual([])
})

it('opens from a button activation without a pointer event', () => {
  act(() => root.render(<Rows onPick={vi.fn()} />))
  const second = button('Options for Second')
  act(() => second.click())
  expect(items()).toEqual(['Rename Second'])
  expect(second.getAttribute('aria-expanded')).toBe('true')
})

it('opens a menu of its own outside a provider', () => {
  act(() =>
    root.render(
      <MenuButton trigger={<button aria-label="Options">⋯</button>}>
        <DropdownMenuItem>Rename</DropdownMenuItem>
      </MenuButton>
    )
  )
  const options = button('Options')
  options.focus()
  press(options, 'Enter')
  expect(items()).toEqual(['Rename'])
})
