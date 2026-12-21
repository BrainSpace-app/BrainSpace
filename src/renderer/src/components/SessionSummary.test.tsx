// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { SessionSummary, rememberedShare } from './SessionSummary'

it('counts every rating but Again as remembered', () => {
  expect(rememberedShare([])).toBe(0)
  expect(rememberedShare([1, 2, 3, 4])).toBe(0.75)
})

it('ends a session with what was done, and an empty one with why there is nothing to do', () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const host = document.createElement('div')
  const root = createRoot(host)
  act(() => root.render(<SessionSummary ratings={[3, 3, 1, 4]} elapsedMs={125_000} nextLearningAt={null} scope="“Verbs”" onDone={vi.fn()} />))
  expect(host.textContent).toContain('Session complete!')
  expect(host.textContent).toContain('2:05')
  expect(host.textContent).toContain('75 %')
  expect(host.querySelector('[role="img"]')?.getAttribute('aria-label')).toBe('Again 1, Hard 0, Good 2, Easy 1')

  act(() => root.render(<SessionSummary ratings={[]} elapsedMs={0} nextLearningAt={null} scope="“Verbs”" onDone={vi.fn()} />))
  expect(host.textContent).toContain('Nothing to study right now')
  expect(host.textContent).toContain('No cards in “Verbs” are available to study right now')
  act(() => root.unmount())
})
