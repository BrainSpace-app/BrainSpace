// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AppleRequest, AppleResult } from '../../../shared/appleCalendar'
import { loadSettings } from '../settings'
import { CalendarPage } from '../views/CalendarPage'
import { AppleCalendarSettings } from './AppleCalendarSettings'
import { CalendarToday } from './CalendarToday'

vi.mock('../platform', () => ({ isMac: true }))
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const connected: AppleResult = {
  connected: true,
  calendars: [{ id: 'uni', name: 'University', color: 'var(--new)' }],
  selected: ['uni'],
  events: [{ id: 'lab', title: 'Chemistry', calendarId: 'uni', date: '2026-12-11', time: '10:00', minutes: 90, room: 'B' }]
}
const off: AppleResult = { connected: false, calendars: [], selected: [] }
const setSetting = vi.fn()
const appleCalendar = vi.fn<(request: AppleRequest) => Promise<AppleResult>>()
let host: HTMLElement
let root: ReturnType<typeof createRoot>

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 11, 11, 10))
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  appleCalendar.mockReset().mockResolvedValue(connected)
  window.api = {
    appleCalendar,
    settings: () => Promise.resolve({ calendar: [
      { id: 'e', kind: 'exam', title: 'Algebra', date: '2026-12-15', time: '09:00', room: '', space: null }
    ] }),
    setSetting
  } as unknown as typeof window.api
  await loadSettings()
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.useRealTimers()
})

const click = async (label: string): Promise<void> => {
  const button = [...document.querySelectorAll('button')].find((item) => item.textContent.trim() === label || item.textContent.endsWith(label) || item.getAttribute('aria-label') === label)
  await act(() => Promise.resolve(button!.click()))
}

it('requests access only on connect and offers the privacy settings after denial', async () => {
  appleCalendar.mockResolvedValueOnce(off).mockResolvedValue({ ...off, denied: true })
  await act(() => Promise.resolve(root.render(<AppleCalendarSettings />)))
  expect(appleCalendar.mock.calls).toEqual([[{ op: 'status' }]])
  await click('Connect Apple Calendar')
  expect(appleCalendar).toHaveBeenLastCalledWith({ op: 'connect' })
  await click('Open System Settings')
  expect(appleCalendar).toHaveBeenLastCalledWith({ op: 'privacy' })
})

it('changes the selected calendars and asks before disconnecting', async () => {
  await act(() => Promise.resolve(root.render(<AppleCalendarSettings />)))
  await click('University')
  expect(appleCalendar).toHaveBeenLastCalledWith({ op: 'select', ids: [] })
  await click('Disconnect')
  expect(appleCalendar).toHaveBeenCalledTimes(2)
  appleCalendar.mockResolvedValue(off)
  await click('Keep calendar')
  expect(appleCalendar).toHaveBeenLastCalledWith({ op: 'disconnect', remove: false })
  expect(host.textContent).toContain('Connect Apple Calendar')
})

it('shows read-only Apple events, keeps them out of storage and schedules around them', async () => {
  await act(() => Promise.resolve(root.render(<CalendarPage spaces={{}} notify={() => {}} />)))
  expect(host.querySelector('[data-event-id^="apple:"]')?.getAttribute('draggable')).toBe('false')
  await click('Chemistry')
  const details = document.querySelector('[role="dialog"]')!
  expect(details.textContent).toContain('University')
  expect(details.querySelectorAll('button')).toHaveLength(1)
  await click('Close')
  expect(setSetting).not.toHaveBeenCalled()
})

it('checks Apple events for study conflicts and shows their source on the start page', async () => {
  await act(() => Promise.resolve(root.render(<CalendarPage spaces={{}} notify={() => {}} />)))
  await click('Plan study')
  expect(document.body.textContent).toContain('11:30–12:15')
  await act(() => Promise.resolve(root.render(<CalendarToday notify={() => {}} onOpen={() => {}} />)))
  expect(host.textContent).toContain('Chemistry')
  expect(host.textContent).toContain('Apple · University')
  expect(setSetting).not.toHaveBeenCalled()
})
