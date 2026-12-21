import { Plus, Search, X } from 'lucide-react'
import { useState, type ComponentProps } from 'react'
import { fromLocalDate, occurrences, type CalendarEvent, type LocalDate, type Occurrence } from '../../../shared/calendar'
import { appleSource } from '../appleCalendar'
import { monthGridDays } from '../calendarLayout'
import { KINDS, titleOf } from '../calendarText'
import styles from '../css/CalendarList.module.css'
import { CalendarAgenda } from './CalendarAgenda'
import { Button } from './shadcn/button'
import { Input } from './shadcn/input'

type Props = Omit<ComponentProps<typeof CalendarAgenda>, 'day'> & {
  events: CalendarEvent[]
  today: LocalDate
  anchor: LocalDate
  onOpenDay: (date: LocalDate) => void
  onCreate: (date: LocalDate) => void
}

export function CalendarList({ anchor, today, events, onOpenDay, onCreate, ...actions }: Props) {
  const [query, setQuery] = useState('')
  const month = anchor.slice(0, 7)
  const days = monthGridDays(anchor).filter((d) => d.startsWith(month))
  const term = query.trim().toLocaleLowerCase()
  const matching = term ? events.filter((event) => {
    const room = 'room' in event ? event.room : ''
    return [titleOf(event), KINDS[event.kind].name, room, event.space, appleSource(event)?.name]
      .some((value) => value?.toLocaleLowerCase().includes(term))
  }) : events
  const grouped = new Map<LocalDate, Occurrence[]>()
  for (const item of occurrences(matching, days[0], days[days.length - 1])) {
    const group = grouped.get(item.date)
    if (group) group.push(item)
    else grouped.set(item.date, [item])
  }

  return (
    <section className={styles.list} aria-label="Monthly agenda">
      <div className={styles.search}>
        <Search size={16} aria-hidden="true" />
        <Input aria-label="Search this month" placeholder="Search this month by event, room or subject" value={query} onChange={(e) => setQuery(e.target.value)} />
        {query && <Button variant="ghost" size="icon-sm" aria-label="Clear search" onClick={() => setQuery('')}><X /></Button>}
      </div>
      <div className={styles.days} key={month}>
        {grouped.size === 0 && (
          <div className={styles.empty}>
            <p>{term ? 'No matching events this month.' : 'Nothing planned this month.'}</p>
            {term ? (
              <Button variant="outline" onClick={() => setQuery('')}>Show all events</Button>
            ) : (
              <Button variant="outline" onClick={() => onCreate(anchor)}><Plus /> Add event</Button>
            )}
          </div>
        )}
        {[...grouped].map(([date, day]) => {
          const label = fromLocalDate(date).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })
          return (
            <section key={date} className={styles.day} aria-label={label}>
              <header>
                <Button variant="ghost" size="sm" aria-current={date === today ? 'date' : undefined} onClick={() => onOpenDay(date)}>
                  {date === today && 'Today · '}{label}
                </Button>
                <Button variant="ghost" size="icon-xs" aria-label={`Add on ${label}`} onClick={() => onCreate(date)}><Plus /></Button>
              </header>
              <CalendarAgenda day={day} {...actions} />
            </section>
          )
        })}
      </div>
    </section>
  )
}
