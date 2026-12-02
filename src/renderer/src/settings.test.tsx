// @vitest-environment happy-dom
import { act, useEffect } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useSetting } from './settings'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const readPrefs = (stored: unknown): Record<string, number> => (stored as Record<string, number>) ?? {}

let root: Root
let host: HTMLElement
let setSetting: ReturnType<typeof vi.fn>

beforeEach(() => {
  vi.useFakeTimers()
  setSetting = vi.fn(() => Promise.resolve())
  window.api = { setSetting } as unknown as typeof window.api
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.useRealTimers()
})

function SavesPageLater({ page }: { page: number }) {
  const [, setPrefs] = useSetting('test.prefs', readPrefs)
  useEffect(() => {
    const timer = setTimeout(() => setPrefs((prev) => ({ ...prev, page })), 400)
    return () => clearTimeout(timer)
  }, [page, setPrefs])
  return null
}

describe('useSetting', () => {
  it('saves a delayed change once, not again on every render it causes', () => {
    act(() => root.render(<SavesPageLater page={3} />))
    for (let i = 0; i < 10; i++) act(() => void vi.advanceTimersByTime(400))
    expect(setSetting).toHaveBeenCalledTimes(1)
    expect(setSetting).toHaveBeenCalledWith('test.prefs', { page: 3 })
  })

  it('does not save a change that keeps the current value', () => {
    function KeepsValue() {
      const [prefs, setPrefs] = useSetting('test.same', readPrefs)
      useEffect(() => setPrefs(prefs), [prefs, setPrefs])
      return null
    }
    act(() => root.render(<KeepsValue />))
    expect(setSetting).not.toHaveBeenCalled()
  })
})
