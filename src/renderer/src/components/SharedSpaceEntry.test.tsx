// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { SharedSpaceSummary } from '../../../shared/sharedSpaces'
import { SharedSpacesContext } from '../sharedSpaces'
import { SharedPlace } from './SharedSpaceEntry'

const space = (path: string): SharedSpaceSummary => ({ doc: `s-${path}`, path, role: 'write', owner: 'ada', members: [] })

let root: Root
let visibility: DocumentVisibilityState
const open = vi.fn(() => Promise.resolve())
const show = (path: string | null, beside: string | null = null, spaces = [space('Algebra'), space('Physics')]): void =>
  act(() =>
    root.render(
      <SharedSpacesContext.Provider value={{ spaces, dialog: null, watch: () => () => {}, leaving: null, mayLeave: () => Promise.resolve(true), share: () => {}, join: () => {}, close: () => {}, mayRemove: () => true }}>
        <SharedPlace path={path} beside={beside} />
      </SharedSpacesContext.Provider>
    )
  )
const turn = (state: DocumentVisibilityState): void => {
  visibility = state
  document.dispatchEvent(new Event('visibilitychange'))
}

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  vi.useFakeTimers()
  vi.clearAllMocks()
  visibility = 'visible'
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility)
  ;(window as unknown as { api: unknown }).api = { sharedSpaceOpen: open, sharedSpaceHere: () => Promise.resolve() }
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  document.body.innerHTML = ''
  vi.restoreAllMocks()
  vi.useRealTimers()
})

it('tells once which space is open, also from the private folder, and when it is left', () => {
  show('Algebra')
  show('Algebra/Week 1.md')
  show('Algebra/Only for me/Diary.md')
  expect(open.mock.calls).toEqual([['Algebra', null]])
  show('Diary.md', 'Physics/Slides.pdf')
  show(null)
  expect(open.mock.calls.slice(1)).toEqual([[null, 'Physics'], [null, null]])
})

it('keeps a space open for a minute while the window is hidden, and opens it again at once', () => {
  show('Algebra')
  turn('hidden')
  vi.advanceTimersByTime(30_000)
  turn('visible')
  vi.advanceTimersByTime(60_000)
  expect(open).toHaveBeenCalledTimes(1)
  turn('hidden')
  vi.advanceTimersByTime(60_000)
  expect(open).toHaveBeenLastCalledWith(null, null)
  turn('visible')
  expect(open).toHaveBeenLastCalledWith('Algebra', null)
})

it('says nothing without shared spaces', () => {
  show('Algebra', null, [])
  expect(open).not.toHaveBeenCalled()
})
