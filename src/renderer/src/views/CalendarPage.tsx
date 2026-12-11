import { CalendarDays, Plus } from 'lucide-react'
import { useState } from 'react'
import { agenda, fromLocalDate, plannedMinutes, toLocalDate, type CalendarEvent, type LocalDate } from '../../../shared/calendar'
import { noteName } from '../../../shared/notes'
import type { Space } from '../../../shared/spaces'
import { useCalendar } from '../calendarStore'
import { minutesText } from '../calendarText'
import { CalendarAgenda, type SpaceTag } from '../components/CalendarAgenda'
import { CalendarEventDialog } from '../components/CalendarEventDialog'
import { CalendarMonth } from '../components/CalendarMonth'
import { CalendarNext } from '../components/CalendarNext'
import { Button } from '../components/shadcn/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/shadcn/select'
import styles from '../css/CalendarPage.module.css'
import type { Notify } from '../util'

const ALL = '*'
const nameOf = (path: string): string => noteName(path.split('/').at(-1) ?? path)

/** The whole calendar: lectures, exams, deadlines, study blocks and appointments of every subject, or of one. */
export function CalendarPage({ spaces, notify }: { spaces: Record<string, Space>; notify: Notify }) {
  const { events: all, save, remove } = useCalendar(notify)
  const today = toLocalDate(new Date())
  const [selected, setSelected] = useState<LocalDate>(today)
  const [filter, setFilter] = useState(ALL)
  const [editing, setEditing] = useState<CalendarEvent | 'new' | null>(null)
  const options = Object.keys(spaces)
    .sort((a, b) => nameOf(a).localeCompare(nameOf(b), undefined, { numeric: true, sensitivity: 'base' }))
    .map((path) => ({ path, name: nameOf(path) }))
  const events = filter === ALL ? all : all.filter((e) => e.space === filter)
  const spaceOf = (event: CalendarEvent): SpaceTag | null =>
    event.space && filter === ALL ? { name: nameOf(event.space), color: spaces[event.space]?.color ?? 'plain' } : null
  const planned = plannedMinutes(events, selected)
  return (
    <div className="page wide">
      <header className="dash-header">
        <div className="dash-title">
          <h1>
            <CalendarDays size={28} /> Calendar
          </h1>
          <CalendarNext events={events} today={today} />
        </div>
        <div className={styles.actions}>
          {options.length > 0 && (
            <Select value={filter} onValueChange={setFilter}>
              <SelectTrigger aria-label="Show">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All subjects</SelectItem>
                {options.map((o) => (
                  <SelectItem key={o.path} value={o.path}>
                    {o.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <Button onClick={() => setEditing('new')}>
            <Plus /> Add
          </Button>
        </div>
      </header>
      <div className={styles.layout}>
        <section className={styles.panel}>
          <CalendarMonth events={events} selected={selected} onSelect={setSelected} />
        </section>
        <section className={styles.panel} aria-label="Plan of the day">
          <h2>
            {fromLocalDate(selected).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}
            {planned > 0 && <span className={styles.planned}>{minutesText(planned)} planned</span>}
          </h2>
          <CalendarAgenda day={agenda(events, selected)} spaceOf={spaceOf} onSave={save} onEdit={setEditing} onRemove={remove} />
        </section>
      </div>
      {editing && (
        <CalendarEventDialog
          event={editing === 'new' ? null : editing}
          date={selected}
          space={filter === ALL ? null : filter}
          spaces={options}
          onSave={save}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  )
}
