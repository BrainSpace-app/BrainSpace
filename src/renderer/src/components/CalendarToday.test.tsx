// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { CalendarEvent } from '../../../shared/calendar'
import { loadSettings } from '../settings'
import { CalendarToday } from './CalendarToday'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root
let host: HTMLElement

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 11, 14, 8))
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.useRealTimers()
})

it("shows today's events of every subject and the next exam, and opens the calendar", async () => {
  const calendar: CalendarEvent[] = [
    { id: 'l', kind: 'lecture', title: 'Analysis', date: '2026-12-07', time: '10:00', minutes: 90, room: '', repeat: { until: '2027-02-01', skipped: [] }, space: 'Uni/Math' },
    { id: 'e', kind: 'exam', title: 'Statistics', date: '2026-12-21', time: null, room: '', space: 'Uni/Stats' },
    { id: 'o', kind: 'other', title: 'Dentist', date: '2026-12-15', time: '09:00', minutes: 30, room: '', repeat: null, space: null }
  ]
  window.api = { settings: () => Promise.resolve({ calendar }), setSetting: vi.fn(() => Promise.resolve()) } as unknown as typeof window.api
  await loadSettings()
  const onOpen = vi.fn()
  act(() => root.render(<CalendarToday notify={() => {}} onOpen={onOpen} />))
  expect(host.querySelector('p')!.textContent).toBe('Statistics in 7 days')
  expect([...host.querySelectorAll('li')].map((li) => li.textContent)).toEqual(['10:00–11:30 · AnalysisMath'])
  act(() => host.querySelector('button')!.click())
  expect(onOpen).toHaveBeenCalled()
})
