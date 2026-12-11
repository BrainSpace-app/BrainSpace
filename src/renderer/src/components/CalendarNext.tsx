import { FileClock, GraduationCap } from 'lucide-react'
import { nextDeadline, nextExam, type CalendarEvent, type LocalDate } from '../../../shared/calendar'
import { titleOf, untilText } from '../calendarText'
import styles from '../css/CalendarNext.module.css'

/** The countdown to the next exam, and the next deadline that is not ticked off. */
export function CalendarNext({ events, today }: { events: CalendarEvent[]; today: LocalDate }) {
  const exam = nextExam(events, today)
  const deadline = nextDeadline(events, today)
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
    </div>
  )
}
