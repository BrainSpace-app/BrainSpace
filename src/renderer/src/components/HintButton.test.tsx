// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { IconButton } from './ui'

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

const tooltip = (): string | undefined => document.querySelector('[role="tooltip"]')?.textContent ?? undefined

it('mounts no tooltip until the button is hovered or focused', () => {
  act(() => root.render(<IconButton icon="×" title="Delete" onClick={() => {}} />))
  expect(document.querySelector('[data-slot="tooltip-trigger"]')).toBeNull()
  expect(host.querySelector('button')!.getAttribute('aria-label')).toBe('Delete')
})

it('shows the tooltip on keyboard focus and keeps the focus on the button', () => {
  act(() => root.render(<IconButton icon="×" title="Delete" onClick={() => {}} />))
  act(() => host.querySelector('button')!.focus())
  const button = host.querySelector('button')!
  expect(document.activeElement).toBe(button)
  expect(button.dataset.slot).toBe('tooltip-trigger')
  expect(tooltip()).toBe('Delete')
})

it('still runs its action once the tooltip is mounted', () => {
  const onClick = vi.fn()
  act(() => root.render(<IconButton icon="×" title="Delete" onClick={onClick} />))
  act(() => {
    host.querySelector('button')!.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }))
  })
  act(() => host.querySelector('button')!.click())
  expect(host.querySelector('button')!.dataset.slot).toBe('tooltip-trigger')
  expect(onClick).toHaveBeenCalledTimes(1)
})
