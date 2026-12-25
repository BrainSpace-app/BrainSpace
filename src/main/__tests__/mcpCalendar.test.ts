import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { z } from 'zod'
import type { ExternalChange } from '../../shared/api'
import { readCalendarEvents } from '../../shared/calendar'
import { readSpaces } from '../../shared/spaces'
import { Store } from '../db'
import { registerCalendarTools } from '../mcpCalendar'
import { Service } from '../service'

type Handler = (args: Record<string, unknown>) => { structuredContent?: Record<string, unknown> }

let dir: string
let store: Store
let service: Service
let tools: Record<string, Handler>
let reported: ExternalChange[]

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'brainspace-mcp-calendar-'))
  store = new Store(join(dir, 'test.db'))
  service = new Service(store)
  service.setSetting('spaces', { 'Uni/Math': { color: 'sky', pattern: 'dots', groups: [] } })
  tools = {}
  reported = []
  registerCalendarTools(
    {
      registerTool: ((name: string, config: { inputSchema?: z.ZodRawShape }, handler: Handler) =>
        void (tools[name] = (args) => handler(config.inputSchema ? z.object(config.inputSchema).parse(args) : args))) as never
    },
    service,
    (change) => reported.push(change)
  )
})

afterEach(() => {
  store.close()
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

const call = (name: string, args: Record<string, unknown> = {}): Record<string, unknown> => tools[name](args).structuredContent ?? {}
const stored = () => readCalendarEvents(service.settings().calendar)
const days = (from: string, to: string, extra: Record<string, unknown> = {}): string[] =>
  (call('list_calendar_events', { from, to, ...extra }).items as { on: string; title: string }[]).map((e) => `${e.on} ${e.title}`)

it('adds a weekly lecture for a space and lists each of its weeks in a range', () => {
  const lecture = call('add_calendar_event', { kind: 'lecture', title: 'Analysis', date: '2026-12-14', time: '10:00', minutes: 90, room: 'H1', repeat_until: '2027-01-04', space: 'Uni/Math' })
  expect(lecture).toMatchObject({ kind: 'lecture', repeat_until: '2027-01-04', space: 'Uni/Math', undo_token: expect.any(Number) as number })
  call('add_calendar_event', { kind: 'deadline', title: 'Essay', date: '2026-12-20' })
  expect(days('2026-12-01', '2027-01-31')).toEqual(['2026-12-14 Analysis', '2026-12-20 Essay', '2026-12-21 Analysis', '2026-12-28 Analysis', '2027-01-04 Analysis'])
  expect(days('2026-12-01', '2027-01-31', { space: 'Uni/Math' })).toHaveLength(4)
  expect(stored().find((e) => e.title === 'Essay')).toMatchObject({ time: '23:59', done: false, space: null })
  expect(reported.map((r) => r.summary)).toEqual(['Added "Analysis" to the calendar', 'Added "Essay" to the calendar'])
})

it('changes only what is given, takes one week out of a series, and deletes', () => {
  const { id } = call('add_calendar_event', { kind: 'lecture', title: 'Analysis', date: '2026-12-14', time: '10:00', minutes: 90, repeat_until: '2026-12-28' }) as { id: string }
  call('update_calendar_event', { id, room: 'H2', time: '12:00' })
  expect(stored()[0]).toMatchObject({ title: 'Analysis', room: 'H2', time: '12:00', minutes: 90, repeat: { until: '2026-12-28' } })
  call('delete_calendar_event', { id, only_date: '2026-12-21' })
  expect(days('2026-12-01', '2026-12-31')).toEqual(['2026-12-14 Analysis', '2026-12-28 Analysis'])
  call('delete_calendar_event', { id })
  expect(stored()).toEqual([])
})

it('refuses events the app could not read, and spaces that are not there', () => {
  expect(() => call('add_calendar_event', { kind: 'block', title: 'Study', date: '2026-12-14' })).toThrow('not a valid event')
  expect(() => call('add_calendar_event', { kind: 'exam', title: 'Final', date: '2027-02-30' })).toThrow('not a valid event')
  expect(() => call('add_calendar_event', { kind: 'exam', title: 'Final', date: '2027-02-03', space: 'Nowhere' })).toThrow('no space')
  expect(() => call('update_calendar_event', { id: 'missing', title: 'x' })).toThrow('no event')
  expect(stored()).toEqual([])
})

it('takes a change back by its undo token', () => {
  call('add_calendar_event', { kind: 'exam', title: 'Final', date: '2027-02-03' })
  const { undo_token } = call('add_calendar_event', { kind: 'exam', title: 'Oral', date: '2027-02-10' }) as { undo_token: number }
  call('undo_calendar_change', { undo_token })
  expect(stored().map((e) => e.title)).toEqual(['Final'])
})

it('keeps a countdown on the exam it had the day of when that exam moves', () => {
  const countdown = { id: 'm', kind: 'exam', title: '', date: '2027-01-05', w: 2, collapsed: false }
  service.setSetting('spaces', { 'Uni/Math': { color: 'sky', pattern: 'dots', groups: [{ id: 'g', title: '', collapsed: false, modules: [countdown] }] } })
  const { id } = call('add_calendar_event', { kind: 'exam', title: 'Analysis', date: '2027-01-05', space: 'Uni/Math' }) as { id: string }
  call('update_calendar_event', { id, date: '2027-01-08' })
  expect(readSpaces(service.settings().spaces)['Uni/Math'].groups[0].modules).toEqual([{ ...countdown, date: null, eventId: id }])
})
