// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TourStep } from '../tour'
import { Tour } from './Tour'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const steps: TourStep[] = [
  { target: 'one', title: 'First', text: 'a' },
  { target: 'missing', title: 'Not on the page', text: 'b' },
  { target: 'two', title: 'Second', text: 'c' }
]

let root: Root
let host: HTMLElement
beforeEach(() => {
  host = document.createElement('div')
  host.innerHTML = '<button data-tour="one">one</button><button data-tour="two">two</button>'
  document.body.append(host)
  root = createRoot(host.appendChild(document.createElement('div')))
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

const title = (): string | null | undefined => document.querySelector('#tour-title')?.textContent
const click = (label: string): void =>
  act(() => [...document.querySelectorAll('button')].find((b) => b.textContent === label || b.getAttribute('aria-label') === label)!.click())

describe('Tour', () => {
  it('goes through the steps whose element is on the page', () => {
    const onClose = vi.fn()
    act(() => root.render(<Tour steps={steps} onClose={onClose} />))
    expect(title()).toBe('First')
    expect(document.body.textContent).toContain('1 of 2')
    click('Next')
    expect(title()).toBe('Second')
    click('Back')
    expect(title()).toBe('First')
    click('Next')
    click('Done')
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('ends with Escape or its close button', () => {
    const onClose = vi.fn()
    act(() => root.render(<Tour steps={steps} onClose={onClose} />))
    act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })))
    click('End the tour')
    expect(onClose).toHaveBeenCalledTimes(2)
  })

  it('closes at once when nothing it points out is on the page', () => {
    const onClose = vi.fn()
    act(() => root.render(<Tour steps={[{ target: 'missing', title: 'x', text: 'y' }]} onClose={onClose} />))
    expect(onClose).toHaveBeenCalled()
  })
})
