import { agenda, toLocalDate } from '../../../shared/calendar'
import { noteName } from '../../../shared/notes'
import { useCalendar } from '../calendarStore'
import { KINDS, timeText, titleOf } from '../calendarText'
import styles from '../css/CalendarToday.module.css'
import type { Notify } from '../util'
import { CalendarNext } from './CalendarNext'
import { Button } from './shadcn/button'

/** For the start page: what is planned today in every subject, and the next exam. */
export function CalendarToday({ notify, onOpen }: { notify: Notify; onOpen: () => void }) {
  const { events } = useCalendar(notify)
  const today = toLocalDate(new Date())
  const day = agenda(events, today)
  return (
    <div className={styles.today}>
      <CalendarNext events={events} today={today} />
      {day.length === 0 ? (
        <p className="muted small">Nothing planned today.</p>
      ) : (
        <ul className={styles.list}>
          {day.map(({ event }) => {
            const Icon = KINDS[event.kind].icon
            const when = timeText(event)
            return (
              <li key={event.id} className={styles[event.kind]}>
                <Icon size={16} aria-label={KINDS[event.kind].name} />
                <span className={styles.text}>
                  {when && `${when} · `}
                  {titleOf(event)}
                </span>
                {event.space && <span className="muted small">{noteName(event.space.split('/').at(-1) ?? event.space)}</span>}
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
