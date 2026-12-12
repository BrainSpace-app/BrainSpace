import { addDays, isMinutes, occurrences, toLocalDate, type CalendarEvent, type EventOf, type LocalDate, type LocalTime } from '../../shared/calendar'
import { eventDurationMinutes, minutesToTime, timeToMinutes } from './calendarLayout'

const OPEN = 8 * 60
const CLOSE = 20 * 60
const quarterHour = (minute: number): number => Math.ceil(minute / 15) * 15

export function studySlots(events: CalendarEvent[], exam: EventOf<'exam'>, now: Date, minutes: number, until = exam.date) {
  const slots: { date: LocalDate; time: LocalTime }[] = []
  if (!isMinutes(minutes)) return slots
  const today = toLocalDate(now)
  const currentMinute = now.getHours() * 60 + now.getMinutes() + (now.getSeconds() || now.getMilliseconds() ? 1 : 0)
  for (let date = today; date <= until && slots.length < 3; date = addDays(date, 1)) {
    const limit = date === exam.date ? Math.min(CLOSE, timeToMinutes(exam.time ?? '00:00')) : CLOSE
    let start = date === today ? Math.max(OPEN, quarterHour(currentMinute)) : OPEN
    for (const occurrence of occurrences(events, addDays(date, -1), date)) {
      const { event } = occurrence
      if (event.kind === 'deadline') continue
      if (event.time === null) {
        if (occurrence.date === date) start = CLOSE
        continue
      }
      const busyStart = timeToMinutes(event.time) - (occurrence.date === date ? 0 : 24 * 60)
      if (start + minutes <= busyStart) break
      start = Math.max(start, quarterHour(busyStart + eventDurationMinutes(event)))
    }
    if (start + minutes <= limit) slots.push({ date, time: minutesToTime(start) })
    if (date === exam.date) break
  }
  return slots
}
