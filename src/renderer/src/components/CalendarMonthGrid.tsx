import { CalendarDays, Plus } from 'lucide-react'
import { useState, type DragEvent } from 'react'
import { fromLocalDate, occurrences, type CalendarEvent, type LocalDate, type Occurrence } from '../../../shared/calendar'
import { appleSource, appleStyle } from '../appleCalendar'
import { monthGridDays, moveEvent } from '../calendarLayout'
import { KINDS, titleOf } from '../calendarText'
import styles from '../css/CalendarMonthGrid.module.css'
import type { SpaceTag } from './CalendarAgenda'
import { CalendarEventPopover } from './CalendarEventPopover'
import { Button } from './shadcn/button'
import { Popover, PopoverContent, PopoverTrigger } from './shadcn/popover'

const MAX_INLINE = 4
const MAX_WITH_OVERFLOW = 3

const spaceClass = (space: SpaceTag | null): string =>
  space && space.color !== 'plain' ? (styles[`space-${space.color}`] ?? '') : ''

function EventPill({
  occurrence,
  space,
  onSave,
  onEdit,
  onRemove,
  onDragStart
}: {
  occurrence: Occurrence
  space: SpaceTag | null
  onSave: (event: CalendarEvent) => void
  onEdit: (event: CalendarEvent) => void
  onRemove: (event: CalendarEvent, onlyDay?: LocalDate) => void
  onDragStart: (occurrence: Occurrence) => void
}) {
  const { event } = occurrence
  const source = appleSource(event)
  const done = (event.kind === 'deadline' || event.kind === 'block') && event.done
  const Icon = KINDS[event.kind].icon
  const time = event.kind === 'deadline' ? null : event.time
  return (
    <CalendarEventPopover occurrence={occurrence} space={space} onSave={onSave} onEdit={onEdit} onRemove={onRemove}>
      <button
        type="button"
        draggable={!source}
        style={appleStyle(event)}
        title={source && `Apple Calendar · ${source.name}`}
        data-event-id={event.id}
        className={`${styles.pill} ${styles[event.kind]} ${spaceClass(space)} ${done ? styles.done : ''}`}
        onClick={(e) => e.stopPropagation()}
        onDragStart={(e) => {
          e.dataTransfer.effectAllowed = 'move'
          e.dataTransfer.setData('text/plain', event.id)
          onDragStart(occurrence)
        }}
      >
        {source && <CalendarDays size={12} aria-label="Apple Calendar" />}
        {time ? <span className={styles.pillTime}>{time}</span> : !source && <Icon size={12} className={styles.pillIcon} aria-hidden="true" />}
        <span className={styles.pillTitle}>{titleOf(event)}</span>
      </button>
    </CalendarEventPopover>
  )
}

/** Full-size month grid with inline event chips, click-to-add, day jump, overflow popover and drag-to-move. */
export function CalendarMonthGrid({
  anchor,
  today,
  events,
  spaceOf,
  onSave,
  onEdit,
  onRemove,
  onCreate,
  onOpenDay
}: {
  anchor: LocalDate
  today: LocalDate
  events: CalendarEvent[]
  spaceOf: (event: CalendarEvent) => SpaceTag | null
  onSave: (event: CalendarEvent) => void
  onEdit: (event: CalendarEvent) => void
  onRemove: (event: CalendarEvent, onlyDay?: LocalDate) => void
  onCreate: (date: LocalDate) => void
  onOpenDay: (date: LocalDate) => void
}) {
  const [dragging, setDragging] = useState<Occurrence | null>(null)
  const [dropDay, setDropDay] = useState<LocalDate | null>(null)

  const days = monthGridDays(anchor)
  const weeks = days.length / 7
  const anchorMonth = anchor.slice(0, 7)
  const shown = occurrences(events, days[0], days.at(-1)!)
  const byDay = new Map<LocalDate, Occurrence[]>()
  for (const occurrence of shown) {
    const list = byDay.get(occurrence.date)
    if (list) list.push(occurrence)
    else byDay.set(occurrence.date, [occurrence])
  }

  const weekdayLabels = days.slice(0, 7).map((d) => fromLocalDate(d).toLocaleDateString(undefined, { weekday: 'short' }))

  const endDrag = (): void => {
    setDropDay(null)
    setDragging(null)
  }

  const handleDrop = (target: LocalDate, e: DragEvent): void => {
    e.preventDefault()
    endDrag()
    if (dragging && dragging.date !== target) onSave(moveEvent(dragging, target))
  }

  return (
    <div className={styles.month} role="grid" aria-label="Month calendar" onDragEnd={endDrag}>
      <div className={styles.weekdays} role="row">
        {weekdayLabels.map((label, idx) => (
          <div key={label} role="columnheader" className={`${styles.weekday} ${idx >= 5 ? styles.weekendHead : ''}`}>
            {label}
          </div>
        ))}
      </div>
      <div className={styles.grid} style={{ '--weeks': weeks } as React.CSSProperties}>
        {days.map((day, idx) => {
          const isOutside = day.slice(0, 7) !== anchorMonth
          const isToday = day === today
          const isWeekend = idx % 7 >= 5
          const dayDate = fromLocalDate(day)
          const dayNum = dayDate.getDate()
          const dayLabel = dayNum === 1 ? dayDate.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : String(dayNum)
          const items = byDay.get(day) ?? []
          const visible = items.length > MAX_INLINE ? items.slice(0, MAX_WITH_OVERFLOW) : items
          const hiddenCount = items.length - visible.length
          const fullLabel = dayDate.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })

          return (
            <div
              key={day}
              role="gridcell"
              data-date={day}
              data-outside={isOutside || undefined}
              data-today={isToday || undefined}
              className={`${styles.cell} ${isWeekend ? styles.weekend : ''} ${isOutside ? styles.outside : ''} ${dropDay === day ? styles.dropTarget : ''}`}
              onClick={() => onCreate(day)}
              onDragOver={(e) => {
                if (!dragging) return
                e.preventDefault()
                e.dataTransfer.dropEffect = 'move'
                if (dropDay !== day) setDropDay(day)
              }}
              onDragLeave={() => {
                if (dropDay === day) setDropDay(null)
              }}
              onDrop={(e) => handleDrop(day, e)}
            >
              <div className={styles.cellHead}>
                <button
                  type="button"
                  className={`${styles.dayNumber} ${isToday ? styles.today : ''}`}
                  aria-label={`Open ${fullLabel}`}
                  onClick={(e) => {
                    e.stopPropagation()
                    onOpenDay(day)
                  }}
                >
                  {dayLabel}
                </button>
                <button
                  type="button"
                  className={styles.quickAdd}
                  aria-label={`Add event on ${fullLabel}`}
                  onClick={(e) => {
                    e.stopPropagation()
                    onCreate(day)
                  }}
                >
                  <Plus size={13} />
                </button>
              </div>
              <div className={styles.events}>
                {visible.map((occurrence) => (
                  <EventPill
                    key={`${occurrence.event.id}:${occurrence.date}`}
                    occurrence={occurrence}
                    space={spaceOf(occurrence.event)}
                    onSave={onSave}
                    onEdit={onEdit}
                    onRemove={onRemove}
                    onDragStart={setDragging}
                  />
                ))}
                {hiddenCount > 0 && (
                  <Popover>
                    <PopoverTrigger asChild>
                      <button
                        type="button"
                        className={styles.more}
                        onClick={(e) => e.stopPropagation()}
                      >
                        +{hiddenCount} more
                      </button>
                    </PopoverTrigger>
                    <PopoverContent
                      className={styles.morePopover}
                      align="start"
                      onClick={(e) => e.stopPropagation()}
                      onPointerDown={(e) => e.stopPropagation()}
                    >
                      <div className={styles.moreHead}>
                        <strong>{fullLabel}</strong>
                        <Button variant="ghost" size="xs" onClick={() => onOpenDay(day)}>
                          Day view
                        </Button>
                      </div>
                      <div className={styles.moreList}>
                        {items.map((occurrence) => (
                          <EventPill
                            key={`${occurrence.event.id}:${occurrence.date}`}
                            occurrence={occurrence}
                            space={spaceOf(occurrence.event)}
                            onSave={onSave}
                            onEdit={onEdit}
                            onRemove={onRemove}
                            onDragStart={setDragging}
                          />
                        ))}
                      </div>
                    </PopoverContent>
                  </Popover>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
