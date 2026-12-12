import { FileClock, GraduationCap } from 'lucide-react'
import { useState } from 'react'
import { fromLocalDate, nextDeadline, nextExam, type CalendarEvent, type EventOf, type LocalDate } from '../../../shared/calendar'
import { timeToMinutes } from '../calendarLayout'
import { titleOf, untilText } from '../calendarText'
import { Button } from './shadcn/button'
import { Popover, PopoverContent, PopoverTrigger } from './shadcn/popover'
import styles from '../css/CalendarNext.module.css'

interface CalendarNextProps {
  events: CalendarEvent[]
  today: LocalDate
  now?: Date
  onOpenDay?: (date: LocalDate) => void
}

export function CalendarNext({ events, today, now, onOpenDay }: CalendarNextProps) {
  const [open, setOpen] = useState(false)
  const exam = nextExam(events, today)
  const minute = now ? now.getHours() * 60 + now.getMinutes() : 0
  const deadlines = events.filter((event): event is EventOf<'deadline'> => event.kind === 'deadline' && !event.done)
  const isPast = (event: EventOf<'deadline'>): boolean =>
    event.date < today || (event.date === today && timeToMinutes(event.time) < minute)
  const overdue = deadlines.filter(isPast).sort((a, b) => b.date.localeCompare(a.date) || b.time.localeCompare(a.time))
  const deadline = nextDeadline(deadlines.filter((event) => !isPast(event)), today)
  return (
    <div className={styles.next}>
      {exam ? (
        <p className={styles.exam}>
          <GraduationCap size={16} />
          <span>
            <strong>{titleOf(exam.event)}</strong> {untilText(exam.daysLeft)}
          </span>
        </p>
      ) : (
        <p>No exam ahead</p>
      )}
      {deadline && (
        <p className={styles.deadline}>
          <FileClock size={16} />
          <span>
            <strong>{titleOf(deadline.event)}</strong> due {untilText(deadline.daysLeft)}
          </span>
        </p>
      )}
      {overdue.length > 0 && (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <Button variant="ghost" size="xs" className={styles.overdue}>{overdue.length} overdue</Button>
          </PopoverTrigger>
          <PopoverContent align="start" aria-label="Overdue deadlines" className={styles.list}>
            <strong>Overdue deadlines</strong>
            {overdue.map((event) => {
              const summary = (
                <>
                  <span>{titleOf(event)}</span>
                  <small>{fromLocalDate(event.date).toLocaleDateString()} · {event.time}</small>
                </>
              )
              return onOpenDay ? (
                <Button
                  key={event.id}
                  className={styles.entry}
                  variant="ghost"
                  onClick={() => {
                    setOpen(false)
                    onOpenDay(event.date)
                  }}
                >
                  {summary}
                </Button>
              ) : (
                <div key={event.id} className={styles.entry}>{summary}</div>
              )
            })}
          </PopoverContent>
        </Popover>
      )}
    </div>
  )
}
