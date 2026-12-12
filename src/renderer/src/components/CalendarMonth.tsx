import { useState } from 'react'
import { labelDayButton, type DayButtonProps } from 'react-day-picker'
import { addDays, agenda, EVENT_KINDS, fromLocalDate, occurrences, toLocalDate, type CalendarEvent, type LocalDate } from '../../../shared/calendar'
import { describeDay } from '../calendarText'
import styles from '../css/CalendarMonth.module.css'
import { Calendar, CalendarDayButton } from './shadcn/calendar'

function MarkedDayButton({ children, ...props }: DayButtonProps) {
  const kinds = EVENT_KINDS.filter((kind) => props.modifiers[kind])
  return (
    <CalendarDayButton {...props}>
      {children}
      {kinds.length > 0 && (
        <span className={styles.markers} aria-hidden="true">
          {kinds.map((kind) => (
            <i key={kind} className={styles[kind]} />
          ))}
        </span>
      )}
    </CalendarDayButton>
  )
}

const monthStart = (date: LocalDate): Date => {
  const day = fromLocalDate(date)
  return new Date(day.getFullYear(), day.getMonth(), 1)
}

/** A month to pick a day in, with a marker for each kind of event on the days that have some. */
export function CalendarMonth({ events, selected, onSelect }: { events: CalendarEvent[]; selected: LocalDate; onSelect: (date: LocalDate) => void }) {
  const [month, setMonth] = useState(() => monthStart(selected))
  // the weeks shown reach into the months around it
  const shown = occurrences(events, addDays(toLocalDate(month), -7), addDays(toLocalDate(month), 45))
  const modifiers = Object.fromEntries(EVENT_KINDS.map((kind) => [kind, shown.filter((o) => o.event.kind === kind).map((o) => fromLocalDate(o.date))]))
  return (
    <Calendar
      mode="single"
      required
      weekStartsOn={1}
      month={month}
      onMonthChange={setMonth}
      selected={fromLocalDate(selected)}
      onSelect={(date) => onSelect(toLocalDate(date))}
      modifiers={modifiers}
      components={{ DayButton: MarkedDayButton }}
      labels={{
        labelDayButton: (date, dayModifiers, options, dateLib) =>
          labelDayButton(date, dayModifiers, options, dateLib) + describeDay(agenda(events, toLocalDate(date)))
      }}
      className={styles.month}
    />
  )
}
