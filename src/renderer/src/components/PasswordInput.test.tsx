// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { PasswordInput } from './PasswordInput'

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

it('hides the password until it is asked to show it, and hides it again', () => {
  act(() => root.render(<PasswordInput value="correct horse" readOnly />))
  const input = host.querySelector('input')!
  const toggle = host.querySelector('button')!
  expect(input.type).toBe('password')
  expect(toggle.getAttribute('aria-label')).toBe('Show password')

  act(() => toggle.click())
  expect(input.type).toBe('text')
  expect(input.value).toBe('correct horse')
  expect(toggle.getAttribute('aria-label')).toBe('Hide password')

  act(() => toggle.click())
  expect(input.type).toBe('password')
})
