import { CalendarCog, ChevronLeft, ChevronRight, Plus } from 'lucide-react'
import { useEffect, useState } from 'react'
import { EVENT_KINDS, toLocalDate, type CalendarEvent, type LocalDate, type LocalTime } from '../../../shared/calendar'
import { noteName } from '../../../shared/notes'
import type { Space } from '../../../shared/spaces'
import { isMac } from '../platform'
import { useAppleEvents } from '../appleCalendar'
import { monthGridDays, periodLabel, shiftPeriod, weekDays, type CalendarView } from '../calendarLayout'
import { useCalendar, useCalendarNow } from '../calendarStore'
import { KINDS, minutesText } from '../calendarText'
import type { SpaceTag } from '../components/CalendarAgenda'
import { CalendarEventDialog } from '../components/CalendarEventDialog'
import { CalendarMonthGrid } from '../components/CalendarMonthGrid'
import { CalendarNext } from '../components/CalendarNext'
import { CalendarTimeGrid } from '../components/CalendarTimeGrid'
import { Button } from '../components/shadcn/button'
import { ButtonGroup } from '../components/shadcn/button-group'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/shadcn/select'
import { ToggleGroup, ToggleGroupItem } from '../components/shadcn/toggle-group'
import { StudyPlanner } from '../components/StudyPlanner'
import styles from '../css/CalendarPage.module.css'
import type { Notify } from '../util'

const ALL = '*'
const nameOf = (path: string): string => noteName(path.split('/').at(-1) ?? path)

interface DialogDraft {
  event: CalendarEvent | null
  date: LocalDate
  time?: LocalTime
  minutes?: number
  studyTitle?: string
  space?: string | null
}

const isEditableTarget = (target: EventTarget | null): boolean => {
  if (!(target instanceof HTMLElement)) return false
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(target.tagName)
}

/** Full-page calendar with Month, Week and Day views, subject filter, countdown bar and direct event interactions. */
export function CalendarPage({ spaces, notify, onSettings }: { spaces: Record<string, Space>; notify: Notify; onSettings?: () => void }) {
  const { events: all, save, remove } = useCalendar(notify)
  const now = useCalendarNow()
  const today = toLocalDate(now)
  const [view, setView] = useState<CalendarView>('month')
  const [anchor, setAnchor] = useState<LocalDate>(today)
  const [filter, setFilter] = useState(ALL)
  const [draft, setDraft] = useState<DialogDraft | null>(null)

  const options = Object.keys(spaces)
    .sort((a, b) => nameOf(a).localeCompare(nameOf(b), undefined, { numeric: true, sensitivity: 'base' }))
    .map((path) => ({ path, name: nameOf(path) }))
  const days = view === 'month' ? monthGridDays(anchor) : view === 'week' ? weekDays(anchor) : [anchor]
  const apple = useAppleEvents(days[0], days[days.length - 1], filter === ALL)
  const events = filter === ALL ? [...all, ...apple.events] : all.filter((e) => e.space === filter)
  const spaceOf = (event: CalendarEvent): SpaceTag | null =>
    event.space && filter === ALL ? { name: nameOf(event.space), color: spaces[event.space]?.color ?? 'plain' } : null

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (draft || e.metaKey || e.ctrlKey || e.altKey || isEditableTarget(e.target)) return
      if (document.querySelector('[role="dialog"]')) return
      const key = e.key.toLowerCase()
      if (key === 't') setAnchor(today)
      else if (key === 'm') setView('month')
      else if (key === 'w') setView('week')
      else if (key === 'd') setView('day')
      else if (key === 'n' || key === 'c') {
        e.preventDefault()
        setDraft({ event: null, date: anchor })
      } else if (e.key === '[' || e.key === 'ArrowLeft') setAnchor((now) => shiftPeriod(now, view, -1))
      else if (e.key === ']' || e.key === 'ArrowRight') setAnchor((now) => shiftPeriod(now, view, 1))
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [anchor, draft, today, view])

  const openDay = (date: LocalDate): void => {
    setAnchor(date)
    setView('day')
  }

  const createAt = (date: LocalDate, time?: LocalTime, minutes?: number): void => {
    setAnchor(date)
    setDraft({ event: null, date, time, minutes })
  }

  let planned = 0
  let completed = 0
  for (const event of events) {
    if (event.kind !== 'block' || !days.includes(event.date)) continue
    planned += event.minutes
    if (event.done) completed += event.minutes
  }

  const prevLabel = `Previous ${view}`
  const nextLabel = `Next ${view}`

  return (
    <div className={styles.page}>
      <header className={styles.toolbar}>
        <div className={styles.navGroup}>
          <Button variant="outline" size="sm" onClick={() => setAnchor(today)}>
            Today
          </Button>
          <ButtonGroup>
            <Button variant="outline" size="icon-sm" aria-label={prevLabel} onClick={() => setAnchor((now) => shiftPeriod(now, view, -1))}>
              <ChevronLeft />
            </Button>
            <Button variant="outline" size="icon-sm" aria-label={nextLabel} onClick={() => setAnchor((now) => shiftPeriod(now, view, 1))}>
              <ChevronRight />
            </Button>
          </ButtonGroup>
          <h1 className={styles.title}>{periodLabel(anchor, view)}</h1>
        </div>

        <div className={styles.controls}>
          <ToggleGroup type="single" value={view} onValueChange={(v) => v && setView(v as CalendarView)} aria-label="Calendar view">
            <ToggleGroupItem value="month">Month</ToggleGroupItem>
            <ToggleGroupItem value="week">Week</ToggleGroupItem>
            <ToggleGroupItem value="day">Day</ToggleGroupItem>
          </ToggleGroup>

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

          {isMac && onSettings && (
            <Button variant="outline" size="icon-sm" aria-label="Apple Calendar settings" title="Apple Calendar settings" onClick={onSettings}>
              <CalendarCog />
            </Button>
          )}
          <Button size="sm" onClick={() => setDraft({ event: null, date: anchor })}>
            <Plus /> Add
          </Button>
        </div>
      </header>

      <div className={styles.statusBar}>
        <div className={styles.summary}>
          {apple.error && <Button variant="outline" size="xs" title={apple.error} onClick={onSettings}>Check Apple Calendar</Button>}
          <CalendarNext events={events} today={today} now={now} onOpenDay={openDay} />
          <StudyPlanner events={all} visible={events} now={now} onPlan={({ title, ...slot }) => setDraft({ event: null, studyTitle: title, ...slot })} />
        </div>
        {view === 'week' && planned > 0 ? (
          <span className={styles.progress}>
            Study this week · <strong>{minutesText(completed) || '0 min'}</strong> of {minutesText(planned)} done
          </span>
        ) : (
          <div className={styles.legend} aria-hidden="true">
            {EVENT_KINDS.map((kind) => (
              <span key={kind} className={styles.legendItem}>
                <span className={`${styles.swatch} ${styles[kind]}`} />
                {KINDS[kind].name}
              </span>
            ))}
          </div>
        )}
      </div>

      {view === 'month' ? (
        <CalendarMonthGrid
          anchor={anchor}
          today={today}
          events={events}
          spaceOf={spaceOf}
          onSave={save}
          onEdit={(event) => setDraft({ event, date: event.date })}
          onRemove={remove}
          onCreate={(date) => createAt(date)}
          onOpenDay={openDay}
        />
      ) : (
        <CalendarTimeGrid
          days={days}
          today={today}
          events={events}
          spaceOf={spaceOf}
          onSave={save}
          onEdit={(event) => setDraft({ event, date: event.date })}
          onRemove={remove}
          onCreate={createAt}
          onOpenDay={view === 'week' ? openDay : undefined}
        />
      )}

      {draft && (
        <CalendarEventDialog
          event={draft.event}
          date={draft.date}
          initialTime={draft.time}
          initialMinutes={draft.minutes}
          studyTitle={draft.studyTitle}
          space={draft.space ?? (filter === ALL ? null : filter)}
          spaces={options}
          onSave={(event) => {
            save(event)
            if (draft.studyTitle) setAnchor(event.date)
          }}
          onRemove={(event) => remove(event)}
          onClose={() => setDraft(null)}
        />
      )}
    </div>
  )
}
