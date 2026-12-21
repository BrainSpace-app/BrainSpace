import { useCallback, useEffect, useState } from 'react'
import { CALENDAR_SETTING, readCalendarEvents, withoutDay, type CalendarEvent, type LocalDate } from '../../shared/calendar'
import { updateSetting, useSetting } from './settings'
import { pushUndo } from './undo'
import type { Notify } from './util'

const put = (events: CalendarEvent[], id: string, next: CalendarEvent | null): CalendarEvent[] => {
  if (!next) return events.filter((e) => e.id !== id)
  return events.some((e) => e.id === id) ? events.map((e) => (e.id === id ? next : e)) : [...events, next]
}

export const updateCalendar = (update: (events: CalendarEvent[]) => CalendarEvent[]): void =>
  updateSetting(CALENDAR_SETTING, readCalendarEvents, update)

const name = (event: CalendarEvent): string => event.title || 'the event'

/** The app's calendar; each change can be undone, a deletion also from its toast. */
export function useCalendar(notify: Notify) {
  const [events] = useSetting(CALENDAR_SETTING, readCalendarEvents)
  const replace = useCallback((id: string, next: CalendarEvent | null): CalendarEvent | null => {
    let before: CalendarEvent | null = null
    updateCalendar((now) => {
      before = now.find((e) => e.id === id) ?? null
      return put(now, id, next)
    })
    return before
  }, [])
  const save = useCallback(
    (event: CalendarEvent): void => {
      const before = replace(event.id, event)
      pushUndo({ label: before ? `Changed “${name(event)}”` : `Added “${name(event)}”`, undo: () => void replace(event.id, before) })
    },
    [replace]
  )
  const remove = useCallback(
    (event: CalendarEvent, onlyDay?: LocalDate): void => {
      const before = replace(event.id, onlyDay ? withoutDay(event, onlyDay) : null)
      notify(onlyDay ? `Took “${name(event)}” out of that day` : `Deleted “${name(event)}”`, 'ok', () => {
        replace(event.id, before)
        return Promise.resolve()
      })
    },
    [replace, notify]
  )
  return { events, save, remove }
}

export function useCalendarNow(): Date {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const refresh = (): void => setNow(new Date())
    const timer = window.setInterval(refresh, 60_000)
    window.addEventListener('focus', refresh)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', refresh)
    }
  }, [])
  return now
}
