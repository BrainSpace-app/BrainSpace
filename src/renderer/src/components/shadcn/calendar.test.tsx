// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Calendar } from './calendar'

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
  host.remove()
})

describe('Calendar', () => {
  it('heads each week with its number, as a row header that carries no week data', () => {
    act(() => root.render(<Calendar defaultMonth={new Date(2027, 1, 1)} showWeekNumber />))
    const headers = [...host.querySelectorAll('tbody th[scope="row"]')]
    expect(headers.map((th) => th.textContent)).toEqual(['06', '07', '08', '09', '10'])
    expect(headers.every((th) => !th.hasAttribute('week'))).toBe(true)
  })

  it('draws the month buttons as the app’s buttons, with chevrons that take no button props', () => {
    act(() => root.render(<Calendar defaultMonth={new Date(2027, 1, 1)} disableNavigation />))
    const nav = [...host.querySelectorAll('nav button')]
    expect(nav.map((b) => b.getAttribute('data-slot'))).toEqual(['button', 'button'])
    expect([...host.querySelectorAll('nav svg')].some((svg) => svg.hasAttribute('disabled'))).toBe(false)
  })
})
