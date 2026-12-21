import { BookOpen, CalendarClock, FileClock, GraduationCap, Timer, type LucideIcon } from 'lucide-react'
import { endTime, type CalendarEvent, type EventKind, type Occurrence } from '../../shared/calendar'
import { plural } from './util'

export const KINDS: Record<EventKind, { name: string; icon: LucideIcon }> = {
  lecture: { name: 'Lecture', icon: BookOpen },
  exam: { name: 'Exam', icon: GraduationCap },
  deadline: { name: 'Deadline', icon: FileClock },
  block: { name: 'Study block', icon: Timer },
  other: { name: 'Other', icon: CalendarClock }
}

export const titleOf = (event: CalendarEvent): string => event.title || KINDS[event.kind].name

export function minutesText(minutes: number): string {
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return [hours && `${hours} h`, rest && `${rest} min`].filter(Boolean).join(' ')
}

/** When an event takes place, as its row shows it: '09:00–10:30', 'due 23:59', '14:00', or '' for the whole day. */
export function timeText(event: CalendarEvent): string {
  if (event.kind === 'deadline') return `due ${event.time}`
  if (event.time === null) return ''
  const minutes = event.kind === 'exam' ? null : event.minutes
  return minutes ? `${event.time}–${endTime(event.time, minutes)}` : event.time
}

export function untilText(daysLeft: number): string {
  if (daysLeft === 0) return 'today'
  if (daysLeft === 1) return 'tomorrow'
  return `in ${plural(daysLeft, 'day')}`
}

/** What a day holds, for a screen reader: ', lecture: Analysis, exam: Oral'. */
export const describeDay = (day: Occurrence[]): string => day.map((o) => `, ${KINDS[o.event.kind].name.toLowerCase()}: ${titleOf(o.event)}`).join('')
