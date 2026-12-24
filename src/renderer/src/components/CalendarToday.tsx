import { CalendarDays } from 'lucide-react'
import { appleSource, useAppleEvents } from '../appleCalendar'
import { Checkbox } from './shadcn/checkbox'
import { agenda, toLocalDate } from '../../../shared/calendar'
import { useCalendar, useCalendarNow } from '../calendarStore'
import { KINDS, timeText, titleOf } from '../calendarText'
import styles from '../css/CalendarToday.module.css'
import { placeTitle, useSharedSpaces } from '../sharedSpaces'
import type { Notify } from '../util'
import { CalendarNext } from './CalendarNext'
import { Button } from './shadcn/button'

/** For the start page: what is planned today in every subject, and the next exam. */
export function CalendarToday({ notify, onOpen }: { notify: Notify; onOpen: () => void }) {
  const { spaces: sharedSpaces } = useSharedSpaces()
  const { events, save } = useCalendar(notify)
  const now = useCalendarNow()
  const today = toLocalDate(now)
  const apple = useAppleEvents(today, today)
  const day = agenda([...events, ...apple.events], today)
  return (
    <div className={styles.today}>
      <CalendarNext events={events} today={today} now={now} />
      {day.length === 0 ? (
        <p className="muted small">Nothing planned today.</p>
      ) : (
        <ul className={styles.list}>
          {day.map(({ event }) => {
            const source = appleSource(event)
            const Icon = source ? CalendarDays : KINDS[event.kind].icon
            const when = timeText(event)
            return (
              <li key={event.id} className={styles[event.kind]}>
                {event.kind === 'deadline' || event.kind === 'block' ? (
                  <Checkbox checked={event.done} aria-label={`Complete ${titleOf(event)}`} onCheckedChange={(done) => save({ ...event, done: done === true })} />
                ) : (
                  <Icon size={16} style={{ color: source?.color }} aria-label={source ? 'Apple Calendar' : KINDS[event.kind].name} />
                )}
                <span className={styles.text}>
                  {when && `${when} · `}
                  {titleOf(event)}
                </span>
                {source && <small className={styles.source}>Apple · {source.name}</small>}
                {event.space && <span className="muted small">{placeTitle(sharedSpaces, event.space)}</span>}
              </li>
            )
          })}
        </ul>
      )}
      <Button variant="outline" size="sm" className={styles.open} onClick={onOpen}>
        Open the calendar
      </Button>
    </div>
  )
}
