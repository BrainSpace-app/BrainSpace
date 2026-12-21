import type { CalendarEvent, LocalDate, LocalTime, Repeat } from './calendar'

export const APPLE_CALENDAR_SETTING = 'appleCalendar'

export type AppleRequest =
  | { op: 'status' | 'connect' | 'privacy' | 'refresh' }
  | { op: 'select'; ids: string[] }
  | { op: 'disconnect'; remove: boolean }
  | { op: 'events'; from: LocalDate; to: LocalDate }

export interface AppleCalendar {
  id: string
  name: string
  color: string
}

export interface ImportEvent {
  id: string
  calendarId: string
  title: string
  date: LocalDate
  time: LocalTime | null
  minutes: number | null
  room: string
}

export interface AppleResult {
  connected: boolean
  denied?: boolean
  error?: string
  calendars: AppleCalendar[]
  selected: string[]
  events?: ImportEvent[]
}

export interface ExportEvent {
  id: string
  title: string
  date: LocalDate
  time: LocalTime | null
  minutes: number
  room: string
  repeat: Repeat | null
}

const title = { exam: 'Exam', lecture: 'Lecture', block: 'Study block', other: 'Appointment', deadline: 'Deadline' }

export function toAppleEvent(event: CalendarEvent): ExportEvent {
  const done = 'done' in event && event.done
  return {
    id: event.id,
    title: (done ? '✓ ' : '') + (event.title || title[event.kind]),
    date: event.date,
    time: event.time,
    minutes: event.time === null ? 1440 : event.kind === 'deadline' ? 1 : 'minutes' in event ? event.minutes ?? 60 : 60,
    room: 'room' in event ? event.room : '',
    repeat: 'repeat' in event ? event.repeat : null
  }
}
