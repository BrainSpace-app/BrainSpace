// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ShortcutInput } from './ShortcutInput'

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

it('takes the keys pressed, refuses one in use, and goes back to the default', () => {
  const onChange = vi.fn()
  const show = (value: string): void => act(() => root.render(<ShortcutInput label="Undo" value={value} fallback="CommandOrControl+Z" onChange={onChange} />))
  show('CommandOrControl+Z')
  const field = (): HTMLButtonElement => host.querySelector('button')!
  const press = (init: KeyboardEventInit): void =>
    act(() => {
      field().dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }))
    })
  expect(field().textContent?.trim()).toBe('Ctrl+Z')
  act(() => field().click())
  expect(field().textContent?.trim()).toBe('Press the keys…')
  press({ key: 'u' })
  expect(host.querySelector('[role="alert"]')?.textContent).toBe('Press it together with Ctrl')
  press({ key: 'k', ctrlKey: true })
  expect(host.querySelector('[role="alert"]')?.textContent).toBe('Ctrl+K is taken by Search Decks & Cards')
  press({ key: 'Escape' })
  expect(onChange).not.toHaveBeenCalled()
  expect(field().textContent?.trim()).toBe('Ctrl+Z')

  act(() => field().click())
  press({ key: 'U', ctrlKey: true, shiftKey: true })
  expect(onChange).toHaveBeenLastCalledWith('CommandOrControl+Shift+U')
  show('CommandOrControl+Shift+U')
  act(() => [...host.querySelectorAll('button')].find((b) => b.textContent === 'Reset to Ctrl+Z')!.click())
  expect(onChange).toHaveBeenLastCalledWith('CommandOrControl+Z')
})
