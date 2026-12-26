// @vitest-environment happy-dom
import { act, useEffect } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadSettings, reloadSettings, storedSetting, updateSetting, useSetting } from './settings'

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

it('says when the settings cannot be read at the start, and keeps them when reading them again fails', async () => {
  const settings = vi.fn(() => Promise.resolve<Record<string, unknown>>({ 'test.kept': 1 }))
  Object.assign(window.api, { settings })
  await loadSettings()
  settings.mockRejectedValue(new Error('no answer'))
  await expect(loadSettings()).rejects.toThrow('no answer')
  await reloadSettings()
  expect(storedSetting('test.kept')).toBe(1)
})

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

  it('keeps showing its own value when another setting changes', () => {
    const readList = (stored: unknown): string[] => (Array.isArray(stored) ? stored.filter((s): s is string => typeof s === 'string') : [])
    let shown: string[] = []
    let open: (update: string[]) => void = () => {}
    function OpenFolders() {
      const [list, setList] = useSetting('test.open', readList)
      shown = list
      open = setList
      return null
    }
    act(() => root.render(<OpenFolders />))
    act(() => open(['Semester']))
    act(() => updateSetting('test.other', readList, () => ['x']))
    expect(shown).toEqual(['Semester'])
  })
})
