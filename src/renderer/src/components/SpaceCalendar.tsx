import { GraduationCap, X } from 'lucide-react'
import { useState } from 'react'
import { labelDayButton } from 'react-day-picker'
import { agenda, blockEnd, fromLocalDate, nextExam, plannedMinutes, toLocalDate, type CalendarEvent, type LocalDate } from '../../../shared/calendar'
import { newId } from '../../../shared/spaces'
import styles from '../css/SpaceCalendar.module.css'
import { plural } from '../util'
import { Button } from './shadcn/button'
import { Calendar } from './shadcn/calendar'
import { Checkbox } from './shadcn/checkbox'
import { Input } from './shadcn/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './shadcn/select'
import { ToggleGroup, ToggleGroupItem } from './shadcn/toggle-group'

const DURATIONS = [25, 45, 60, 90, 120]
const BLOCK_START = '09:00'

const daysOf = (events: CalendarEvent[], kind: CalendarEvent['kind']): Date[] => events.filter((e) => e.kind === kind).map((e) => fromLocalDate(e.date))

function untilExam(daysLeft: number): string {
  if (daysLeft === 0) return 'today'
  if (daysLeft === 1) return 'tomorrow'
  return `in ${plural(daysLeft, 'day')}`
}

function Countdown({ events, today }: { events: CalendarEvent[]; today: LocalDate }) {
  const next = nextExam(events, today)
  if (!next) return <p className={styles.countdown}>No exam ahead</p>
  return (
    <p className={styles.countdown}>
      <GraduationCap size={16} />
      <span>
        <strong>{next.event.title || 'Exam'}</strong> {untilExam(next.daysLeft)}
      </span>
    </p>
  )
}

const titleOf = (event: CalendarEvent): string => event.title || (event.kind === 'exam' ? 'Exam' : 'Study')

function describeDay(events: CalendarEvent[]): string {
  const exams = events.filter((e) => e.kind === 'exam').map((e) => `, exam: ${titleOf(e)}`)
  const blocks = events.length - exams.length
  return exams.join('') + (blocks ? `, ${plural(blocks, 'study block')}` : '')
}

function minutesText(minutes: number): string {
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return [hours && `${hours} h`, rest && `${rest} min`].filter(Boolean).join(' ')
}

function AddEvent({ date, onAdd }: { date: LocalDate; onAdd: (event: CalendarEvent) => void }) {
  const [kind, setKind] = useState<CalendarEvent['kind']>('block')
  const [title, setTitle] = useState('')
  const [time, setTime] = useState(BLOCK_START)
  const switchTo = (next: CalendarEvent['kind']): void => {
    setKind(next)
    setTime(next === 'exam' ? '' : time || BLOCK_START)
  }
  const [minutes, setMinutes] = useState(45)
  const add = (): void => {
    const name = title.trim()
    if (kind === 'exam') onAdd({ id: newId(), kind, title: name, date, time: time || null })
    else if (time) onAdd({ id: newId(), kind, title: name, date, time, minutes, done: false })
    else return
    setTitle('')
  }
  return (
    <form
      className={styles.add}
      onSubmit={(e) => {
        e.preventDefault()
        add()
      }}
    >
      <ToggleGroup type="single" value={kind} onValueChange={(value) => value && switchTo(value as CalendarEvent['kind'])} aria-label="Kind of event">
        <ToggleGroupItem value="exam">Exam</ToggleGroupItem>
        <ToggleGroupItem value="block">Study block</ToggleGroupItem>
      </ToggleGroup>
      <Input value={title} placeholder={kind === 'exam' ? 'Which exam' : 'What to study'} aria-label="Title" onChange={(e) => setTitle(e.target.value)} />
      <div className={styles.when}>
        <Input type="time" value={time} aria-label="Time" required={kind === 'block'} onChange={(e) => setTime(e.target.value)} />
        {kind === 'block' && (
          <Select value={String(minutes)} onValueChange={(value) => setMinutes(Number(value))}>
            <SelectTrigger aria-label="Duration">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {DURATIONS.map((d) => (
                <SelectItem key={d} value={String(d)}>
                  {minutesText(d)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <Button type="submit">Add</Button>
      </div>
    </form>
  )
}

/** Exam dates and the study blocks before them: a month to pick a day, that day's plan, and how long until the next exam. */
export function SpaceCalendar({ events, onChange }: { events: CalendarEvent[]; onChange: (events: CalendarEvent[]) => void }) {
  const today = toLocalDate(new Date())
  const [selected, setSelected] = useState<LocalDate>(today)
  const day = agenda(events, selected)
  const planned = plannedMinutes(events, selected)
  const update = (id: string, patch: Partial<CalendarEvent>): void =>
    onChange(events.map((e) => (e.id === id ? ({ ...e, ...patch } as CalendarEvent) : e)))
  const remove = (id: string): void => onChange(events.filter((e) => e.id !== id))
  return (
    <div className={styles.calendar}>
      <Countdown events={events} today={today} />
      <Calendar
        mode="single"
        required
        selected={fromLocalDate(selected)}
        onSelect={(date) => setSelected(toLocalDate(date))}
        modifiers={{ exam: daysOf(events, 'exam'), study: daysOf(events, 'block') }}
        modifiersClassNames={{ exam: styles.examDay, study: styles.studyDay }}
        labels={{
          labelDayButton: (date, modifiers, options, dateLib) =>
            labelDayButton(date, modifiers, options, dateLib) + describeDay(agenda(events, toLocalDate(date)))
        }}
        className={styles.month}
      />
      <section className={styles.agenda} aria-label="Plan of the day">
        <h3>
          {fromLocalDate(selected).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}
          {planned > 0 && <span className={styles.planned}>{minutesText(planned)} planned</span>}
        </h3>
        {day.length === 0 && <p className="muted small">Nothing planned.</p>}
        <ul>
          {day.map((event) => (
            <li key={event.id} className={event.kind === 'exam' ? styles.exam : event.done ? styles.done : ''}>
              {event.kind === 'exam' ? (
                <span className={styles.event}>
                  <GraduationCap size={16} />
                  <span>
                    {event.time && `${event.time} · `}
                    {titleOf(event)}
                  </span>
                </span>
              ) : (
                <label className={styles.event}>
                  <Checkbox checked={event.done} onCheckedChange={(checked) => update(event.id, { done: checked === true })} />
                  <span className={styles.text}>
                    {event.time}–{blockEnd(event)} · {titleOf(event)}
                  </span>
                </label>
              )}
              <Button variant="ghost" size="icon-xs" aria-label={`Remove “${titleOf(event)}”`} onClick={() => remove(event.id)}>
                <X />
              </Button>
            </li>
          ))}
        </ul>
      </section>
      <AddEvent date={selected} onAdd={(event) => onChange([...events, event])} />
    </div>
  )
}
