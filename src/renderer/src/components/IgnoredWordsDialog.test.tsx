// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { IgnoredWordsDialog } from './IgnoredWordsDialog'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

it('leaves the word being changed on Escape, and closes on the next one', () => {
  const root = createRoot(document.body.appendChild(document.createElement('div')))
  const onClose = vi.fn()
  const escape = (): void =>
    act(() => {
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
  act(() => root.render(<IgnoredWordsDialog words={['cer']} onSave={vi.fn()} onClose={onClose} />))
  act(() => document.querySelector<HTMLElement>('button[title="Change"]')!.click())
  expect(document.activeElement?.getAttribute('aria-label')).toBe('Change cer')
  escape()
  expect(document.querySelector('input[aria-label="Change cer"]')).toBeNull()
  expect(onClose).not.toHaveBeenCalled()
  document.querySelector<HTMLElement>('button[title="Change"]')!.focus()
  escape()
  expect(onClose).toHaveBeenCalledTimes(1)
  act(() => root.unmount())
})
