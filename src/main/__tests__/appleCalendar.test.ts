import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { toAppleEvent, type ImportEvent } from '../../shared/appleCalendar'
import type { CalendarEvent } from '../../shared/calendar'
import { AppleCalendarController, type CalendarCommand, type CalendarReply } from '../appleCalendar'
import { Store } from '../db'
import { Service } from '../service'

const deadline: CalendarEvent = { id: 'essay', kind: 'deadline', date: '2026-12-10', title: 'Essay', time: '23:59', done: false, space: null }
const imported: ImportEvent = { id: '1', calendarId: 'uni', date: deadline.date, title: 'Lab', room: 'B', time: '09:00', minutes: 90 }
const request = { op: 'events', from: deadline.date, to: deadline.date } as const
const calendar = { id: 'uni', name: 'University', color: '#3388aa' }
const calls: CalendarCommand[] = []
let store: Store
let service: Service
let controller: AppleCalendarController

const helper = (command: CalendarCommand): Promise<CalendarReply> => {
  calls.push(command)
  switch (command.op) {
    case 'access':
    case 'status':
    case 'remove':
      return Promise.resolve({ access: 'granted' })
    case 'calendars':
      return Promise.resolve({ calendars: [calendar, { ...calendar, id: 'mine' }] })
    case 'sync':
      return Promise.resolve({ calendarId: 'mine', links: Object.fromEntries(command.events.map((e) => [e.id, 'apple-' + e.id])) })
    case 'events':
      return Promise.resolve({ events: [imported, { ...imported, calendarId: 'other' }] })
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  calls.length = 0
  store = new Store(':memory:')
  service = new Service(store)
  service.setSetting('calendar', [deadline])
  controller = new AppleCalendarController(service, helper)
  service.onCalendarChange = () => controller.changed()
})

afterEach(() => {
  store.close()
  vi.useRealTimers()
})

it('preserves local dates, rooms and weekly exceptions and marks completed work', () => {
  const repeat = { until: '2027-01-04', skipped: ['2026-12-28'] }
  const base = { id: 'm', date: '2026-12-14', title: 'Math', room: 'B', space: null }
  expect(toAppleEvent({ ...base, kind: 'lecture', time: '10:00', minutes: 90, repeat })).toEqual({
    id: 'm', date: '2026-12-14', time: '10:00', title: 'Math', room: 'B', minutes: 90, repeat
  })
  expect(toAppleEvent({ ...base, kind: 'exam', time: null })).toMatchObject({ time: null, minutes: 1440, repeat: null })
  expect(toAppleEvent({ ...deadline, done: true })).toMatchObject({ date: '2026-12-10', title: '✓ Essay', time: '23:59', minutes: 1 })
})

it('does not run the helper before connection or write after permission is denied', async () => {
  await controller.request(request)
  await controller.request({ op: 'status' })
  expect(calls).toEqual([])
  const denied = new AppleCalendarController(service, (command) => {
    calls.push(command)
    return Promise.resolve({ access: 'denied' })
  })
  expect(await denied.request({ op: 'connect' })).toMatchObject({ connected: false, denied: true })
  expect(calls).toEqual([{ op: 'access' }])
})

it('publishes the latest edit, removal and undo with the previous Apple identifiers', async () => {
  await controller.request({ op: 'connect' })
  service.setSetting('calendar', [{ ...deadline, done: true }])
  await vi.advanceTimersByTimeAsync(1000)
  const undo = service.rememberSettings(['calendar'])
  service.setSetting('calendar', [])
  await vi.advanceTimersByTimeAsync(1000)
  service.undoChange(undo)
  await vi.advanceTimersByTimeAsync(1000)
  const updates = calls.filter((c) => c.op === 'sync')
  expect(updates.map((c) => c.events.map((e) => e.title))).toEqual([['Essay'], ['✓ Essay'], [], ['✓ Essay']])
  expect(updates[1]).toMatchObject({ calendarId: 'mine', links: { essay: 'apple-essay' } })
})

it('imports only selected calendars without changing the saved plan and reuses a kept calendar', async () => {
  await controller.request({ op: 'connect' })
  await controller.request({ op: 'select', ids: ['mine', 'uni', 'uni', 'missing'] })
  const reopened = new AppleCalendarController(service, helper)
  expect(await reopened.request(request)).toMatchObject({ selected: ['uni'], calendars: [calendar], events: [imported] })
  expect(calls.at(-1)).toEqual({ ...request, calendarIds: ['uni'] })
  expect(service.settings().calendar).toEqual([deadline])
  await reopened.request({ op: 'disconnect', remove: false })
  expect(calls.some((c) => c.op === 'remove')).toBe(false)
  const [connected, removed] = await Promise.all([reopened.request({ op: 'connect' }), reopened.request({ op: 'disconnect', remove: true })])
  expect(connected.connected).toBe(true)
  expect(removed).toMatchObject({ connected: false, selected: [] })
  expect(calls.filter((c) => c.op === 'sync').at(-1)?.calendarId).toBe('mine')
  expect(calls.at(-1)).toEqual({ op: 'remove', calendarId: 'mine', links: { essay: 'apple-essay' } })
})

it('retains identifiers after partial failure and retries without duplicating the calendar', async () => {
  const partial = new AppleCalendarController(service, (command) => command.op === 'sync'
    ? Promise.resolve({ calendarId: 'mine', links: { essay: 'saved' }, error: 'Could not save an event' })
    : helper(command))
  expect(await partial.request({ op: 'connect' })).toMatchObject({ error: 'Could not save an event' })
  const reopened = new AppleCalendarController(service, helper)
  await reopened.request({ op: 'refresh' })
  expect(calls.find((c) => c.op === 'sync')).toMatchObject({ calendarId: 'mine', links: { essay: 'saved' } })
})
