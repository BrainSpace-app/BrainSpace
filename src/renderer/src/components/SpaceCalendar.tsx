import { Plus } from 'lucide-react'
import { useState } from 'react'
import { agenda, fromLocalDate, inSpace, plannedMinutes, toLocalDate, type CalendarEvent, type LocalDate } from '../../../shared/calendar'
import { useCalendar } from '../calendarStore'
import { minutesText } from '../calendarText'
import styles from '../css/SpaceCalendar.module.css'
import type { Notify } from '../util'
import { CalendarAgenda } from './CalendarAgenda'
import { CalendarEventDialog } from './CalendarEventDialog'
import { CalendarMonth } from './CalendarMonth'
import { CalendarNext } from './CalendarNext'
import { Button } from './shadcn/button'

/** The part of the app's calendar that belongs to a space: its month, the plan of a day, and its next exam. */
export function SpaceCalendar({ space, notify }: { space: string; notify: Notify }) {
  const { events: all, save, remove } = useCalendar(notify)
  const events = inSpace(all, space)
  const today = toLocalDate(new Date())
  const [selected, setSelected] = useState<LocalDate>(today)
  const [editing, setEditing] = useState<CalendarEvent | 'new' | null>(null)
  const planned = plannedMinutes(events, selected)
  return (
    <div className={styles.calendar}>
      <CalendarNext events={events} today={today} />
      <CalendarMonth events={events} selected={selected} onSelect={setSelected} />
      <section className={styles.agenda} aria-label="Plan of the day">
        <h3>
          {fromLocalDate(selected).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}
          {planned > 0 && <span className={styles.planned}>{minutesText(planned)} planned</span>}
        </h3>
        <CalendarAgenda day={agenda(events, selected)} spaceOf={() => null} onSave={save} onEdit={setEditing} onRemove={remove} />
      </section>
      <Button variant="outline" size="sm" className={styles.add} onClick={() => setEditing('new')}>
        <Plus /> Add to this day
      </Button>
      {editing && (
        <CalendarEventDialog
          event={editing === 'new' ? null : editing}
          date={selected}
          space={space}
          spaces={[]}
          onSave={save}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  )
}
