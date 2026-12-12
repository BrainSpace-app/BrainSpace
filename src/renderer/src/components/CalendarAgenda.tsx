import { CalendarDays, Pencil, X } from 'lucide-react'
import { repeats, type CalendarEvent, type Occurrence } from '../../../shared/calendar'
import { appleSource } from '../appleCalendar'
import { KINDS, timeText, titleOf } from '../calendarText'
import styles from '../css/CalendarAgenda.module.css'
import { Button } from './shadcn/button'
import { Checkbox } from './shadcn/checkbox'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './shadcn/dropdown-menu'

/** The space an event belongs to, as a row names it: its folder's name and the space's color. */
export interface SpaceTag {
  name: string
  color: string
}

function RemoveButton({ occurrence, onRemove }: { occurrence: Occurrence; onRemove: (event: CalendarEvent, onlyDay?: string) => void }) {
  const { event, date } = occurrence
  const label = `Remove “${titleOf(event)}”`
  if (!repeats(event))
    return (
      <Button variant="ghost" size="icon-xs" aria-label={label} onClick={() => onRemove(event)}>
        <X />
      </Button>
    )
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-xs" aria-label={label}>
          <X />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => onRemove(event, date)}>Only this day</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => onRemove(event)}>Every week</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** The events of a day, one row each: kind, time, title, room and space; deadlines and study blocks tick off. */
export function CalendarAgenda({
  day,
  spaceOf,
  onSave,
  onEdit,
  onRemove
}: {
  day: Occurrence[]
  /** The space to name on a row; null to name none, as in the space's own calendar. */
  spaceOf: (event: CalendarEvent) => SpaceTag | null
  onSave: (event: CalendarEvent) => void
  onEdit: (event: CalendarEvent) => void
  onRemove: (event: CalendarEvent, onlyDay?: string) => void
}) {
  if (day.length === 0) return <p className="muted small">Nothing planned.</p>
  return (
    <ul className={styles.agenda}>
      {day.map((occurrence) => {
        const { event } = occurrence
        const { icon: Icon, name } = KINDS[event.kind]
        const done = (event.kind === 'deadline' || event.kind === 'block') && event.done
        const source = appleSource(event)
        const space = spaceOf(event)
        const when = timeText(event)
        const room = 'room' in event && event.room
        const text = (
          <span className={styles.text}>
            {when && <span className={styles.time}>{when} · </span>}
            {titleOf(event)}
            {room && <span className={styles.room}> · {room}</span>}
          </span>
        )
        return (
          <li key={`${event.id}:${occurrence.date}`} className={`${styles[event.kind]} ${done ? styles.done : ''}`}>
            {event.kind === 'deadline' || event.kind === 'block' ? (
              <label className={styles.event}>
                <Checkbox checked={event.done} aria-label={`${name} done`} onCheckedChange={(checked) => onSave({ ...event, done: checked === true })} />
                {text}
              </label>
            ) : (
              <span className={styles.event}>
                {source ? <CalendarDays size={16} aria-label="Apple Calendar" style={{ color: source.color }} /> : <Icon size={16} aria-label={name} />}
                {text}
              </span>
            )}
            {space && (
              <span className={`${styles.space} ${styles[`color-${space.color}`] ?? ''}`} title={space.name}>
                {space.name}
              </span>
            )}
            {source ? (
              <span className={styles.space} title={`Apple Calendar · ${source.name} · Read only`}>Apple · {source.name}</span>
            ) : (
              <>
                <Button variant="ghost" size="icon-xs" aria-label={`Edit “${titleOf(event)}”`} onClick={() => onEdit(event)}>
                  <Pencil />
                </Button>
                <RemoveButton occurrence={occurrence} onRemove={onRemove} />
              </>
            )}
          </li>
        )
      })}
    </ul>
  )
}
