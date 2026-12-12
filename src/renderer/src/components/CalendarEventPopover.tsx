import { Clock, MapPin, Pencil, Repeat, Trash2, X } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { fromLocalDate, repeats, type CalendarEvent, type LocalDate, type Occurrence } from '../../../shared/calendar'
import { appleSource } from '../appleCalendar'
import { KINDS, timeText, titleOf } from '../calendarText'
import styles from '../css/CalendarEventPopover.module.css'
import type { SpaceTag } from './CalendarAgenda'
import { Button } from './shadcn/button'
import { Checkbox } from './shadcn/checkbox'
import { Popover, PopoverContent, PopoverTrigger } from './shadcn/popover'

const longDate = (date: LocalDate): string =>
  fromLocalDate(date).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })

const shortDate = (date: LocalDate): string =>
  fromLocalDate(date).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })

/** Click-to-inspect card for an event occurrence: details, quick tick-off, edit and delete. */
export function CalendarEventPopover({
  occurrence,
  space,
  onSave,
  onEdit,
  onRemove,
  children
}: {
  occurrence: Occurrence
  space: SpaceTag | null
  onSave: (event: CalendarEvent) => void
  onEdit: (event: CalendarEvent) => void
  onRemove: (event: CalendarEvent, onlyDay?: LocalDate) => void
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const [confirmSeries, setConfirmSeries] = useState(false)
  const { event, date } = occurrence
  const source = appleSource(event)
  const { name } = KINDS[event.kind]
  const done = (event.kind === 'deadline' || event.kind === 'block') && event.done
  const when = timeText(event)
  const room = 'room' in event ? event.room : ''

  const handleOpenChange = (next: boolean): void => {
    setOpen(next)
    if (!next) setConfirmSeries(false)
  }

  const handleRemove = (): void => {
    if (repeats(event)) {
      setConfirmSeries(true)
      return
    }
    setOpen(false)
    onRemove(event)
  }

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent
        className={`${styles.popover} ${styles[event.kind]}`}
        align="start"
        sideOffset={6}
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
      >
        <div className={styles.top}>
          <span className={styles.kind}>
            <span className={styles.dot} style={{ backgroundColor: source?.color }} aria-hidden="true" />
            {source ? 'Apple Calendar · Read only' : name}
          </span>
          <div className={styles.actions}>
            {!source && (
              <>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={`Edit “${titleOf(event)}”`}
                  onClick={() => {
                    setOpen(false)
                    onEdit(event)
                  }}
                >
                  <Pencil />
                </Button>
                <Button variant="ghost" size="icon-xs" aria-label={`Remove “${titleOf(event)}”`} onClick={handleRemove}>
                  <Trash2 />
                </Button>
              </>
            )}
            <Button variant="ghost" size="icon-xs" aria-label="Close" onClick={() => setOpen(false)}>
              <X />
            </Button>
          </div>
        </div>
        <h3 className={`${styles.title} ${done ? styles.done : ''}`}>{titleOf(event)}</h3>
        <ul className={styles.meta}>
          <li>
            <Clock size={14} aria-hidden="true" />
            <span>
              {longDate(date)}
              {when ? ` · ${when}` : ' · All day'}
            </span>
          </li>
          {room && (
            <li>
              <MapPin size={14} aria-hidden="true" />
              <span>{room}</span>
            </li>
          )}
          {repeats(event) && (
            <li>
              <Repeat size={14} aria-hidden="true" />
              <span>Every week until {shortDate(event.repeat.until)}</span>
            </li>
          )}
        </ul>
        {source && <span>{source.name} · Edit in Apple Calendar</span>}
        {space && (
          <div>
            <span className={`${styles.space} ${styles[`color-${space.color}`] ?? ''}`}>{space.name}</span>
          </div>
        )}
        {(event.kind === 'deadline' || event.kind === 'block') && (
          <label className={styles.checkRow}>
            <Checkbox checked={event.done} aria-label={`${name} done`} onCheckedChange={(checked) => onSave({ ...event, done: checked === true })} />
            <span>{event.done ? 'Completed' : 'Mark as done'}</span>
          </label>
        )}
        {confirmSeries && (
          <div className={styles.removeAsk}>
            <p>Remove from this day or the whole series?</p>
            <div className={styles.removeButtons}>
              <Button
                variant="outline"
                size="xs"
                onClick={() => {
                  setOpen(false)
                  onRemove(event, date)
                }}
              >
                Only this day
              </Button>
              <Button
                variant="destructive"
                size="xs"
                onClick={() => {
                  setOpen(false)
                  onRemove(event)
                }}
              >
                Every week
              </Button>
            </div>
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}
