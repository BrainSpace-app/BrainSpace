import { useEffect, useState, type CSSProperties } from 'react'
import type { AppleResult } from '../../shared/appleCalendar'
import type { CalendarEvent, EventOf, LocalDate } from '../../shared/calendar'
import { isMac } from './platform'

type Source = AppleResult['calendars'][number]
type AppleEvent = EventOf<'other'> & { apple: Source }

export function appleSource(event: CalendarEvent): Source | undefined {
  return event.kind === 'other' && 'apple' in event ? (event as AppleEvent).apple : undefined
}

export function appleStyle(event: CalendarEvent): CSSProperties | undefined {
  const source = appleSource(event)
  return source ? { '--event-accent': source.color, cursor: 'pointer' } as CSSProperties : undefined
}

export function importedEvents(result: AppleResult): AppleEvent[] {
  const sources = new Map(result.calendars.map((source) => [source.id, source]))
  const events: AppleEvent[] = []
  if (!result.connected) return events
  for (const { id, calendarId, ...details } of result.events ?? []) {
    const apple = sources.get(calendarId)
    if (!apple || !result.selected.includes(calendarId)) continue
    events.push({ ...details, id: `apple:${calendarId}:${id}`, kind: 'other', space: null, repeat: null, apple })
  }
  return events
}

interface Snapshot {
  from: LocalDate
  to: LocalDate
  events: AppleEvent[]
  error?: string
}

export const APPLE_CHANGED = 'brainspace:apple-calendar'

export function useAppleEvents(from: LocalDate, to: LocalDate, enabled = true) {
  const [snapshot, setSnapshot] = useState<Snapshot>()
  const active = enabled && isMac && !!window.api.appleCalendar
  useEffect(() => {
    if (!active) {
      setSnapshot(undefined)
      return
    }
    let generation = 0
    const load = async (): Promise<void> => {
      const current = ++generation
      try {
        const result = await window.api.appleCalendar({ op: 'events', from, to })
        if (current === generation) setSnapshot({ from, to, events: importedEvents(result), error: result.error })
      } catch {
        if (current === generation) setSnapshot({ from, to, events: [], error: 'Could not load Apple Calendar.' })
      }
    }
    const refresh = (): void => void load()
    refresh()
    const timer = window.setInterval(refresh, 180_000)
    window.addEventListener(APPLE_CHANGED, refresh)
    return () => {
      generation++
      window.clearInterval(timer)
      window.removeEventListener(APPLE_CHANGED, refresh)
    }
  }, [active, from, to])
  const loaded = active && snapshot?.from === from && snapshot.to === to ? snapshot : undefined
  return { events: loaded?.events ?? [], loading: active && !loaded, error: loaded?.error }
}
