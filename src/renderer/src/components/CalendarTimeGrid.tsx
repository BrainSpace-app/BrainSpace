import { CalendarDays } from 'lucide-react'
import { appleSource, appleStyle } from '../appleCalendar'
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import {
  endTime,
  fromLocalDate,
  MAX_MINUTES,
  occurrences,
  plannedMinutes,
  type CalendarEvent,
  type EventKind,
  type LocalDate,
  type LocalTime,
  type Occurrence
} from '../../../shared/calendar'
import {
  canResize,
  eventDurationMinutes,
  isAllDayOccurrence,
  layoutTimedEvents,
  minutesToTime,
  moveEvent,
  resizeEvent,
  snapMinutes
} from '../calendarLayout'
import { KINDS, minutesText, titleOf } from '../calendarText'
import styles from '../css/CalendarTimeGrid.module.css'
import type { SpaceTag } from './CalendarAgenda'
import { CalendarEventPopover } from './CalendarEventPopover'

const HOUR_HEIGHT = 56
const TOTAL_HEIGHT = 24 * HOUR_HEIGHT
const HOURS = Array.from({ length: 24 }, (_, i) => i)
const DRAG_THRESHOLD = 6
const DEFAULT_SCROLL_HOUR = 7.5
const DAY_MINUTES = 24 * 60

const kindClass = (kind: EventKind): string => (kind === 'block' ? styles.blockKind : styles[kind])
const spaceClass = (space: SpaceTag | null): string =>
  space && space.color !== 'plain' ? (styles[`space-${space.color}`] ?? '') : ''

const minuteTop = (minutes: number): number => (minutes / 60) * HOUR_HEIGHT
const nowMinutes = (): number => {
  const now = new Date()
  return now.getHours() * 60 + now.getMinutes()
}

interface DraftRange {
  date: LocalDate
  startMin: number
  endMin: number
}

interface ActiveMove {
  occurrence: Occurrence
  targetDate: LocalDate
  startMin: number
  duration: number
}

interface ActiveResize {
  occurrence: Occurrence
  startMin: number
  duration: number
}

/** Week (7-column) or Day (1-column) 24-hour time grid with all-day strip, drag-to-create, drag-to-move and resize. */
export function CalendarTimeGrid({
  days,
  today,
  events,
  spaceOf,
  onSave,
  onEdit,
  onRemove,
  onCreate,
  onOpenDay
}: {
  days: LocalDate[]
  today: LocalDate
  events: CalendarEvent[]
  spaceOf: (event: CalendarEvent) => SpaceTag | null
  onSave: (event: CalendarEvent) => void
  onEdit: (event: CalendarEvent) => void
  onRemove: (event: CalendarEvent, onlyDay?: LocalDate) => void
  onCreate: (date: LocalDate, time?: LocalTime, minutes?: number) => void
  onOpenDay?: (date: LocalDate) => void
}) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const colRefs = useRef(new Map<LocalDate, HTMLDivElement>())
  const suppressClickRef = useRef(false)
  const [nowMin, setNowMin] = useState(nowMinutes)
  const [draft, setDraft] = useState<DraftRange | null>(null)
  const [activeMove, setActiveMove] = useState<ActiveMove | null>(null)
  const [activeResize, setActiveResize] = useState<ActiveResize | null>(null)

  const shown = occurrences(events, days[0], days.at(-1)!)
  const byDay = new Map<LocalDate, Occurrence[]>()
  for (const occurrence of shown) {
    const list = byDay.get(occurrence.date)
    if (list) list.push(occurrence)
    else byDay.set(occurrence.date, [occurrence])
  }

  useEffect(() => {
    const timer = window.setInterval(() => setNowMin(nowMinutes()), 60_000)
    return () => window.clearInterval(timer)
  }, [])

  useLayoutEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = DEFAULT_SCROLL_HOUR * HOUR_HEIGHT
  }, [])

  const pointerToMinutes = (clientY: number, colEl: HTMLElement): number => {
    const rect = colEl.getBoundingClientRect()
    const raw = ((clientY - rect.top) / HOUR_HEIGHT) * 60
    return snapMinutes(raw, 15)
  }

  const dayAtClientX = (clientX: number, fallback: LocalDate): LocalDate => {
    for (const d of days) {
      const el = colRefs.current.get(d)
      if (!el) continue
      const rect = el.getBoundingClientRect()
      if (clientX >= rect.left && clientX <= rect.right) return d
    }
    return fallback
  }

  const startSlotSelect = (date: LocalDate, e: ReactPointerEvent<HTMLDivElement>): void => {
    if (e.button !== 0) return
    const colEl = colRefs.current.get(date)
    if (!colEl) return
    const originY = e.clientY
    const anchorMin = Math.min(DAY_MINUTES - 15, pointerToMinutes(e.clientY, colEl))
    let moved = false
    let latest: DraftRange = { date, startMin: anchorMin, endMin: Math.min(DAY_MINUTES, anchorMin + 60) }

    const onMove = (ev: PointerEvent): void => {
      if (!moved && Math.abs(ev.clientY - originY) < DRAG_THRESHOLD) return
      moved = true
      const cur = pointerToMinutes(ev.clientY, colEl)
      const startMin = Math.min(anchorMin, cur)
      const endMin = Math.min(DAY_MINUTES, Math.max(startMin + 15, Math.max(anchorMin, cur)))
      latest = { date, startMin, endMin }
      setDraft(latest)
    }

    const onUp = (): void => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      setDraft(null)
      if (moved) onCreate(latest.date, minutesToTime(latest.startMin), latest.endMin - latest.startMin)
      else onCreate(date, minutesToTime(anchorMin), 60)
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  const startMove = (occurrence: Occurrence, startMin: number, e: ReactPointerEvent<HTMLButtonElement>): void => {
    if (e.button !== 0) return
    const colEl = colRefs.current.get(occurrence.date)
    if (!colEl) return
    const originX = e.clientX
    const originY = e.clientY
    const duration = eventDurationMinutes(occurrence.event)
    const grabOffset = pointerToMinutes(e.clientY, colEl) - startMin
    let moved = false
    let latest: ActiveMove = { occurrence, targetDate: occurrence.date, startMin, duration }

    const onMove = (ev: PointerEvent): void => {
      if (!moved && Math.hypot(ev.clientX - originX, ev.clientY - originY) < DRAG_THRESHOLD) return
      moved = true
      const targetDate = dayAtClientX(ev.clientX, occurrence.date)
      const targetEl = colRefs.current.get(targetDate) ?? colEl
      const nextStart = Math.max(0, Math.min(DAY_MINUTES - Math.min(duration, DAY_MINUTES), pointerToMinutes(ev.clientY, targetEl) - grabOffset))
      latest = { occurrence, targetDate, startMin: snapMinutes(nextStart, 15), duration }
      setActiveMove(latest)
    }

    const onUp = (): void => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      setActiveMove(null)
      if (!moved) return
      suppressClickRef.current = true
      window.setTimeout(() => {
        suppressClickRef.current = false
      }, 0)
      if (latest.targetDate === occurrence.date && latest.startMin === startMin) return
      onSave(moveEvent(occurrence, latest.targetDate, minutesToTime(latest.startMin)))
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  const startResize = (occurrence: Occurrence, startMin: number, e: ReactPointerEvent<HTMLSpanElement>): void => {
    e.stopPropagation()
    e.preventDefault()
    if (e.button !== 0) return
    const colEl = colRefs.current.get(occurrence.date)
    if (!colEl) return
    const initialDuration = eventDurationMinutes(occurrence.event)
    let latestDuration = initialDuration

    const onMove = (ev: PointerEvent): void => {
      const endMin = pointerToMinutes(ev.clientY, colEl)
      const nextDuration = Math.max(15, Math.min(MAX_MINUTES, Math.min(DAY_MINUTES - startMin, endMin - startMin)))
      latestDuration = nextDuration
      setActiveResize({ occurrence, startMin, duration: nextDuration })
    }

    const onUp = (): void => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      setActiveResize(null)
      suppressClickRef.current = true
      window.setTimeout(() => {
        suppressClickRef.current = false
      }, 0)
      if (latestDuration !== initialDuration) onSave(resizeEvent(occurrence.event, latestDuration))
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  const isSingleDay = days.length === 1
  const label = isSingleDay ? 'Day calendar' : 'Week calendar'

  return (
    <div className={styles.timeGrid} style={{ '--cols': days.length } as React.CSSProperties} aria-label={label}>
      <div className={styles.headRow}>
        <div className={styles.gutterHead} aria-hidden="true" />
        <div className={styles.dayHeads}>
          {days.map((day) => {
            const d = fromLocalDate(day)
            const isToday = day === today
            const planned = isSingleDay ? plannedMinutes(events, day) : 0
            const dayName = (
              <>
                <span className={styles.weekday}>{d.toLocaleDateString(undefined, { weekday: 'short' })}</span>
                <span className={`${styles.dayNum} ${isToday ? styles.todayNum : ''}`}>{d.getDate()}</span>
              </>
            )
            return (
              <div key={day} className={styles.dayHead} data-date={day}>
                {onOpenDay ? (
                  <button type="button" className={styles.dayHeadButton} onClick={() => onOpenDay(day)}>
                    {dayName}
                  </button>
                ) : (
                  <span className={styles.dayHeadButton}>{dayName}</span>
                )}
                {planned > 0 && <span className={styles.planned}>{minutesText(planned)} planned</span>}
              </div>
            )
          })}
        </div>
      </div>

      <div className={styles.allDayRow}>
        <div className={styles.allDayGutter}>All day</div>
        <div className={styles.allDayCols}>
          {days.map((day) => {
            const items = (byDay.get(day) ?? []).filter((o) => isAllDayOccurrence(o.event))
            return (
              <div key={day} className={styles.allDayCell} data-allday={day} onClick={() => onCreate(day)}>
                {items.map((occurrence) => {
                  const { event } = occurrence
                  const space = spaceOf(event)
                  const done = event.kind === 'deadline' && event.done
                  const source = appleSource(event)
                  const Icon = source ? CalendarDays : KINDS[event.kind].icon
                  return (
                    <CalendarEventPopover key={`${event.id}:${occurrence.date}`} occurrence={occurrence} space={space} onSave={onSave} onEdit={onEdit} onRemove={onRemove}>
                      <button
                        type="button"
                        data-event-id={event.id}
                        style={appleStyle(event)}
                        title={source && `Apple Calendar · ${source.name}`}
                        className={`${styles.allDayChip} ${kindClass(event.kind)} ${spaceClass(space)} ${done ? styles.done : ''}`}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <Icon size={12} aria-hidden="true" />
                        <span className={styles.allDayTitle}>{titleOf(event)}</span>
                        {event.kind === 'deadline' && <span className={styles.allDayMeta}>due {event.time}</span>}
                      </button>
                    </CalendarEventPopover>
                  )
                })}
              </div>
            )
          })}
        </div>
      </div>

      <div className={styles.scroll} ref={scrollRef}>
        <div className={styles.body} style={{ height: TOTAL_HEIGHT }}>
          <div className={styles.hours} aria-hidden="true">
            {HOURS.slice(1).map((h) => (
              <span key={h} className={styles.hourLabel} style={{ top: h * HOUR_HEIGHT }}>
                {`${String(h).padStart(2, '0')}:00`}
              </span>
            ))}
          </div>

          <div className={styles.columns}>
            {days.map((day) => {
              const weekday = fromLocalDate(day).getDay()
              const isWeekend = weekday === 0 || weekday === 6
              const isToday = day === today
              const placed = layoutTimedEvents(byDay.get(day) ?? [])

              return (
                <div
                  key={day}
                  ref={(el) => {
                    if (el) colRefs.current.set(day, el)
                    else colRefs.current.delete(day)
                  }}
                  data-date={day}
                  className={`${styles.column} ${isWeekend ? styles.weekendCol : ''} ${isToday ? styles.todayCol : ''}`}
                  style={{ height: TOTAL_HEIGHT }}
                  onPointerDown={(e) => startSlotSelect(day, e)}
                >
                  {HOURS.map((h) => (
                    <div key={h}>
                      {h > 0 && <div className={styles.hourLine} style={{ top: h * HOUR_HEIGHT }} />}
                      <div className={styles.halfLine} style={{ top: h * HOUR_HEIGHT + HOUR_HEIGHT / 2 }} />
                    </div>
                  ))}

                  {isToday && <div className={styles.nowLine} style={{ top: minuteTop(nowMin) }} aria-hidden="true" />}

                  {draft && draft.date === day && (
                    <div
                      className={styles.draft}
                      style={{
                        top: minuteTop(draft.startMin),
                        height: Math.max(18, minuteTop(draft.endMin - draft.startMin))
                      }}
                    >
                      {minutesToTime(draft.startMin)}–{minutesToTime(draft.endMin)}
                    </div>
                  )}

                  {placed.map((item) => {
                    const { occurrence } = item
                    const { event } = occurrence
                    const source = appleSource(event)
                    const isMoving = activeMove?.occurrence.event.id === event.id && activeMove.occurrence.date === occurrence.date
                    if (isMoving) return null
                    const isResizing = activeResize?.occurrence.event.id === event.id && activeResize.occurrence.date === occurrence.date
                    const startMin = item.startMin
                    const duration = isResizing ? activeResize.duration : eventDurationMinutes(event)
                    const visualEnd = Math.min(DAY_MINUTES, Math.max(startMin + 25, startMin + duration))
                    const height = Math.max(22, minuteTop(visualEnd - startMin) - 2)
                    const space = spaceOf(event)
                    const done = event.kind === 'block' && event.done
                    const room = 'room' in event ? event.room : ''
                    const widthPct = 100 / item.columns
                    const leftPct = item.column * widthPct
                    const rangeText = `${minutesToTime(startMin)}–${endTime(minutesToTime(startMin), duration)}`

                    return (
                      <CalendarEventPopover key={`${event.id}:${occurrence.date}`} occurrence={occurrence} space={space} onSave={onSave} onEdit={onEdit} onRemove={onRemove}>
                        <button
                          type="button"
                          data-event-id={event.id}
                          className={`${styles.block} ${kindClass(event.kind)} ${spaceClass(space)} ${done ? styles.done : ''} ${isResizing ? styles.dragging : ''}`}
                          title={source && `Apple Calendar · ${source.name}`}
                          style={{
                            ...appleStyle(event),
                            top: minuteTop(startMin) + 1,
                            height,
                            left: `calc(${leftPct}% + 2px)`,
                            width: `calc(${widthPct}% - 4px)`
                          }}
                          onPointerDown={(e) => {
                            e.stopPropagation()
                            if (!source) startMove(occurrence, startMin, e)
                          }}
                          onClick={(e) => {
                            e.stopPropagation()
                            if (suppressClickRef.current) e.preventDefault()
                          }}
                        >
                          <span className={styles.blockTitle}>
                            {source && <CalendarDays size={12} aria-label="Apple Calendar" />} {titleOf(event)}
                          </span>
                          {height >= 36 && (
                            <span className={styles.blockMeta}>
                              {rangeText}
                              {room ? ` · ${room}` : ''}
                            </span>
                          )}
                          {space && height >= 56 && <span className={styles.blockSpace}>{space.name}</span>}
                          {!source && canResize(event) && (
                            <span
                              className={styles.resizeHandle}
                              aria-hidden="true"
                              onPointerDown={(e) => startResize(occurrence, startMin, e)}
                              onClick={(e) => e.stopPropagation()}
                            />
                          )}
                        </button>
                      </CalendarEventPopover>
                    )
                  })}

                  {activeMove && activeMove.targetDate === day && (
                    <div
                      className={`${styles.block} ${kindClass(activeMove.occurrence.event.kind)} ${spaceClass(spaceOf(activeMove.occurrence.event))} ${styles.dragging}`}
                      style={{
                        top: minuteTop(activeMove.startMin) + 1,
                        height: Math.max(22, minuteTop(Math.max(25, activeMove.duration)) - 2),
                        left: '2px',
                        width: 'calc(100% - 4px)',
                        pointerEvents: 'none'
                      }}
                    >
                      <span className={styles.blockTitle}>{titleOf(activeMove.occurrence.event)}</span>
                      <span className={styles.blockMeta}>
                        {minutesToTime(activeMove.startMin)}–{endTime(minutesToTime(activeMove.startMin), activeMove.duration)}
                      </span>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      </div>
    </div>
  )
}
