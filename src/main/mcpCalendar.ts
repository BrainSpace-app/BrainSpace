import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import type { ExternalChange } from '../shared/api'
import { CALENDAR_SETTING, DEADLINE_TIME, EVENT_KINDS, occurrences, readCalendarEvents, repeats, withoutDay, type CalendarEvent } from '../shared/calendar'
import { newId, readSpaces } from '../shared/spaces'
import { keepExamLinks } from './examLinks'
import type { Service } from './service'

const text = (value: unknown) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }],
  structuredContent: (Array.isArray(value) ? { items: value } : value) as Record<string, unknown>
})

const day = z.string().describe('A day as YYYY-MM-DD')
const fields = {
  kind: z.enum(EVENT_KINDS as [CalendarEvent['kind'], ...CalendarEvent['kind'][]]).describe('lecture, exam, deadline, block (a study block) or other'),
  title: z.string(),
  date: day.describe('Its day as YYYY-MM-DD; the first day of a weekly series'),
  time: z.string().nullable().optional().describe(`HH:MM, 24-hour. Needed for a lecture and a block; optional for an exam and other; a deadline's due time, ${DEADLINE_TIME} by default`),
  minutes: z.number().int().nullable().optional().describe('The length of a lecture, a block or a timed other event, 5 to 720'),
  room: z.string().optional().describe('For a lecture, an exam or other'),
  repeat_until: day.nullable().optional().describe('For a lecture or other: repeat every week until this day (the end of the semester); null for once'),
  done: z.boolean().optional().describe('For a deadline or a block: ticked off'),
  space: z.string().nullable().optional().describe('The space (subject) it belongs to, by its path from list_spaces; null for none')
}
type Fields = { [K in keyof typeof fields]?: z.infer<(typeof fields)[K]> }

const describeEvent = (event: CalendarEvent) => ({
  id: event.id,
  kind: event.kind,
  title: event.title,
  date: event.date,
  time: event.time,
  ...('minutes' in event && { minutes: event.minutes }),
  ...('room' in event && { room: event.room }),
  ...('done' in event && { done: event.done }),
  ...('repeat' in event && { repeat_until: event.repeat?.until ?? null, skipped_days: event.repeat?.skipped ?? [] }),
  space: event.space
})

/** The tools that read and change the app's calendar: lectures, exams, deadlines, study blocks and other events. */
export function registerCalendarTools(server: Pick<McpServer, 'registerTool'>, service: Service, changed: (change: ExternalChange) => void): void {
  const events = (): CalendarEvent[] => readCalendarEvents(service.settings()[CALENDAR_SETTING])
  const find = (id: string): CalendarEvent => {
    const event = events().find((e) => e.id === id)
    if (!event) throw new Error(`There is no event ${id}; list_calendar_events shows them`)
    return event
  }
  const checkSpace = (space: string | null | undefined): void => {
    if (space && !readSpaces(service.settings().spaces)[space]) throw new Error(`There is no space "${space}"; list_spaces shows them`)
  }
  /** The event the fields describe, on top of `before`, checked as the app reads stored events. */
  const eventOf = (input: Fields, before: CalendarEvent | null): CalendarEvent => {
    checkSpace(input.space)
    const old = (before ?? {}) as Record<string, unknown>
    const keptRepeat = before && repeats(before) ? before.repeat : null
    const until = input.repeat_until === undefined ? keptRepeat?.until : input.repeat_until
    const raw = {
      ...old,
      id: before?.id ?? newId(),
      ...Object.fromEntries(Object.entries(input).filter(([key, value]) => value !== undefined && key !== 'repeat_until')),
      repeat: until ? { until, skipped: keptRepeat?.skipped ?? [] } : null
    }
    const [event] = readCalendarEvents([raw])
    if (!event) throw new Error('That is not a valid event: check the day and time formats, that a lecture or block has a time and minutes (5 to 720), and that repeat_until is not before date')
    return event
  }
  /** Saves a change of the calendar; returns the token that undoes it. */
  const save = (summary: string, change: (now: CalendarEvent[]) => CalendarEvent[]): number => {
    const undoToken = service.rememberSettings([CALENDAR_SETTING])
    keepExamLinks(service)
    service.setSetting(CALENDAR_SETTING, change(events()))
    changed({ summary, undoToken })
    return undoToken
  }

  server.registerTool(
    'list_calendar_events',
    {
      description: 'The calendar events from one day to another, weekly series expanded into each of their days, in order. Optionally only those of a space.',
      inputSchema: { from: day, to: day, space: z.string().optional().describe('Only the events of this space, by its path') },
      annotations: { readOnlyHint: true }
    },
    ({ from, to, space }) =>
      text(
        occurrences(space === undefined ? events() : events().filter((e) => e.space === space), from, to).map((o) => ({ ...describeEvent(o.event), on: o.date }))
      )
  )

  server.registerTool(
    'add_calendar_event',
    { description: 'Add a lecture, exam, deadline, study block or other event to the calendar, optionally for a space. Returns it with its id.', inputSchema: fields, annotations: { destructiveHint: false } },
    (input) => {
      const event = eventOf(input, null)
      const undo_token = save(`Added "${event.title}" to the calendar`, (now) => [...now, event])
      return text({ ...describeEvent(event), undo_token })
    }
  )

  server.registerTool(
    'update_calendar_event',
    {
      description: 'Change a calendar event; only what you give changes. Changing a weekly series changes every week of it.',
      inputSchema: { id: z.string(), ...Object.fromEntries(Object.entries(fields).map(([key, schema]) => [key, schema.optional()])) },
      annotations: { destructiveHint: false, idempotentHint: true }
    },
    ({ id, ...input }) => {
      const event = eventOf(input, find(id))
      const undo_token = save(`Changed "${event.title}" in the calendar`, (now) => now.map((e) => (e.id === id ? event : e)))
      return text({ ...describeEvent(event), undo_token })
    }
  )

  server.registerTool(
    'delete_calendar_event',
    {
      description: 'Delete a calendar event. For a weekly series, give only_date to take out one day and keep the rest.',
      inputSchema: { id: z.string(), only_date: day.optional() },
      annotations: { destructiveHint: true }
    },
    ({ id, only_date }) => {
      const event = find(id)
      const kept = only_date ? withoutDay(event, only_date) : null
      const undo_token = save(`Deleted "${event.title}" from the calendar`, (now) => (kept ? now.map((e) => (e.id === id ? kept : e)) : now.filter((e) => e.id !== id)))
      return text({ id, deleted: kept ? only_date : true, undo_token })
    }
  )

  server.registerTool(
    'undo_calendar_change',
    { description: 'Take back a change of the calendar by the undo token its tool returned.', inputSchema: { undo_token: z.number().int() }, annotations: { destructiveHint: true } },
    ({ undo_token }) => {
      service.undoChange(undo_token)
      changed({ summary: 'Took back a change of the calendar' })
      return text({ undone: true })
    }
  )
}
