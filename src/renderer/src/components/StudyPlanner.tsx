import { ArrowRight, Timer } from 'lucide-react'
import { useState } from 'react'
import { addDays, endTime, fromLocalDate, toLocalDate, type CalendarEvent, type EventOf } from '../../../shared/calendar'
import { useAppleEvents } from '../appleCalendar'
import { timeToMinutes } from '../calendarLayout'
import { titleOf } from '../calendarText'
import styles from '../css/StudyPlanner.module.css'
import { studySlots } from '../studySlots'
import { Button } from './shadcn/button'
import { Popover, PopoverContent, PopoverTrigger } from './shadcn/popover'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './shadcn/select'
import { ToggleGroup, ToggleGroupItem } from './shadcn/toggle-group'

type StudyDraft = Pick<EventOf<'block'>, 'title' | 'space' | 'date' | 'time' | 'minutes'>

const dayLabel = (date: string): string =>
  fromLocalDate(date).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })

interface Props {
  events: CalendarEvent[]
  visible: CalendarEvent[]
  now: Date
  onPlan: (draft: StudyDraft) => void
}

export function StudyPlanner({ events, visible, now, onPlan }: Props) {
  const [open, setOpen] = useState(false)
  const [examId, setExamId] = useState('')
  const [minutes, setMinutes] = useState(45)
  const today = toLocalDate(now)
  const minute = now.getHours() * 60 + now.getMinutes()
  const exams = visible
    .filter((e): e is EventOf<'exam'> =>
      e.kind === 'exam' && (e.date > today || (e.date === today && e.time !== null && timeToMinutes(e.time) > minute))
    )
    .sort((a, b) => a.date.localeCompare(b.date) || (a.time ?? '').localeCompare(b.time ?? ''))
  const exam = exams.find((e) => e.id === examId) ?? exams[0]
  const horizon = addDays(today, 90)
  const until = exam && exam.date < horizon ? exam.date : horizon
  const apple = useAppleEvents(today, until, open && !!exam)
  if (!exam) return null
  const ready = open && !apple.loading && !apple.error
  const slots = ready ? studySlots([...events, ...apple.events], exam, new Date(), minutes, until) : []

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button size="sm" variant="outline"><Timer />Plan study</Button>
      </PopoverTrigger>
      <PopoverContent className={styles.panel} aria-label="Plan study">
        <strong>Study before an exam</strong>
        <Select value={exam.id} onValueChange={setExamId}>
          <SelectTrigger aria-label="Exam"><SelectValue /></SelectTrigger>
          <SelectContent>
            {exams.map((e) => (
              <SelectItem key={e.id} value={e.id}>{titleOf(e)} · {dayLabel(e.date)}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <ToggleGroup type="single" aria-label="Study duration" value={String(minutes)} onValueChange={(v) => v && setMinutes(Number(v))}>
          {[25, 45, 60, 90].map((n) => <ToggleGroupItem key={n} value={String(n)}>{n} min</ToggleGroupItem>)}
        </ToggleGroup>
        <div className={styles.times} aria-live="polite">
          {apple.loading && <p>Checking Apple Calendar…</p>}
          {apple.error && <p>Couldn’t check your schedule. Check Apple Calendar in Settings.</p>}
          {ready && slots.length === 0 && <p>No free slot of this length {until < exam.date ? 'in the next 90 days' : 'before the exam'}.</p>}
          {slots.map(({ date, time }) => (
            <Button key={date} variant="outline" className={styles.slot} onClick={() => {
              setOpen(false)
              onPlan({ date, time, minutes, title: `Study for ${titleOf(exam)}`, space: exam.space })
            }}>
              <span>{date === today ? 'Today' : dayLabel(date)}</span>
              {time}–{endTime(time, minutes)} <ArrowRight />
            </Button>
          ))}
        </div>
        <small>First opening each day from 08:00 to 20:00 across all subjects. Pick a time to review it.</small>
      </PopoverContent>
    </Popover>
  )
}
