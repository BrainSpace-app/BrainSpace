import { ChevronLeft, ChevronRight, Plus } from 'lucide-react'
import { useState } from 'react'
import { addDays, agenda, fromLocalDate, inSpace, occurrences, plannedMinutes, toLocalDate, type CalendarEvent, type LocalDate } from '../../../shared/calendar'
import { useCalendar, useCalendarNow } from '../calendarStore'
import { KINDS, minutesText, timeText, titleOf } from '../calendarText'
import styles from '../css/SpaceCalendar.module.css'
import type { Notify } from '../util'
import { CalendarAgenda } from './CalendarAgenda'
import { CalendarEventDialog } from './CalendarEventDialog'
import { CalendarMonth } from './CalendarMonth'
import { CalendarNext } from './CalendarNext'
import { Button } from './shadcn/button'
import { ButtonGroup } from './shadcn/button-group'
import { StudyPlanner } from './StudyPlanner'

type Draft = { event: CalendarEvent | null; date: LocalDate; studyTitle?: string; time?: string; minutes?: number }

function Upcoming({ events, selected, onSelect }: { events: CalendarEvent[]; selected: LocalDate; onSelect: (date: LocalDate) => void }) {
  const upcoming = occurrences(events, addDays(selected, 1), addDays(selected, 90)).slice(0, 3)
  if (!upcoming.length) return null
  return (
    <section className={styles.upcoming} aria-label="Coming up">
      <h4>Coming up</h4>
      {upcoming.map(({ event, date }) => {
        const { icon: Icon, name } = KINDS[event.kind]
        const when = timeText(event)
        return (
          <Button key={`${event.id}:${date}`} size="sm" variant="ghost" className={styles.jump} onClick={() => onSelect(date)}>
            <Icon aria-label={name} />
            <span>
              {titleOf(event)}
              <small>
                {fromLocalDate(date).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}
                {when && ` · ${when}`}
              </small>
            </span>
            <ChevronRight />
          </Button>
        )
      })}
    </section>
  )
}

export function SpaceCalendar({ space, notify }: { space: string; notify: Notify }) {
  const { events: all, save, remove } = useCalendar(notify)
  const events = inSpace(all, space)
  const now = useCalendarNow()
  const today = toLocalDate(now)
  const [selected, setSelected] = useState<LocalDate>(today)
  const [draft, setDraft] = useState<Draft | null>(null)
  const day = agenda(events, selected)
  const planned = plannedMinutes(events, selected)
  return (
    <div className={styles.calendar}>
      <div className={styles.summary}>
        <CalendarNext events={events} today={today} now={now} onOpenDay={setSelected} />
        <StudyPlanner events={all} visible={events} now={now} onPlan={({ title, ...slot }) => setDraft({ event: null, studyTitle: title, ...slot })} />
      </div>
      <div className={styles.plan}>
        <CalendarMonth events={events} selected={selected} onSelect={setSelected} />
        <section className={styles.agenda} aria-label="Plan of the day">
          <div className={styles.nav}>
            <ButtonGroup>
              <Button variant="outline" size="icon-xs" aria-label="Previous day" onClick={() => setSelected(addDays(selected, -1))}>
                <ChevronLeft />
              </Button>
              <Button variant="outline" size="xs" onClick={() => setSelected(today)}>Today</Button>
              <Button variant="outline" size="icon-xs" aria-label="Next day" onClick={() => setSelected(addDays(selected, 1))}>
                <ChevronRight />
              </Button>
            </ButtonGroup>
            <Button variant="outline" size="xs" onClick={() => setDraft({ event: null, date: selected })}>
              <Plus /> Add to this day
            </Button>
          </div>
          <h3 aria-live="polite">
            {fromLocalDate(selected).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}
            {planned > 0 && <span className={styles.planned}>{minutesText(planned)} planned</span>}
          </h3>
          <CalendarAgenda
            day={day}
            spaceOf={() => null}
            onSave={save}
            onEdit={(event) => setDraft({ event, date: selected })}
            onRemove={remove}
          />
          {!day.length && <Upcoming events={events} selected={selected} onSelect={setSelected} />}
        </section>
      </div>
      {draft && (
        <CalendarEventDialog
          event={draft.event}
          date={draft.date}
          initialTime={draft.time}
          initialMinutes={draft.minutes}
          studyTitle={draft.studyTitle}
          space={space}
          spaces={[]}
          onSave={(event) => {
            save(event)
            if (event.date !== draft.event?.date) setSelected(event.date)
          }}
          onClose={() => setDraft(null)}
        />
      )}
    </div>
  )
}
