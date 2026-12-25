import { CalendarIcon, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { addDays, DEADLINE_TIME, EVENT_KINDS, fromLocalDate, repeats, toLocalDate, type CalendarEvent, type EventKind, type LocalDate, type LocalTime } from '../../../shared/calendar'
import { newId } from '../../../shared/spaces'
import { KINDS, minutesText } from '../calendarText'
import styles from '../css/CalendarEventDialog.module.css'
import { Button } from './shadcn/button'
import { Calendar } from './shadcn/calendar'
import { Checkbox } from './shadcn/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './shadcn/dialog'
import { Input } from './shadcn/input'
import { Popover, PopoverContent, PopoverTrigger } from './shadcn/popover'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './shadcn/select'
import { ToggleGroup, ToggleGroupItem } from './shadcn/toggle-group'

const DURATIONS = [15, 25, 30, 45, 60, 90, 120, 180]
const DEFAULT_MINUTES: Record<EventKind, number> = { lecture: 90, exam: 60, deadline: 60, block: 45, other: 60 }
const SEMESTER_WEEKS = 14
const NO_SPACE = '-'

export interface SpaceOption {
  path: string
  name: string
}

interface Form {
  kind: EventKind
  title: string
  date: LocalDate
  time: string
  minutes: number
  room: string
  weekly: boolean
  until: LocalDate
  space: string | null
}

const STARTS: Partial<Record<EventKind, string>> = { lecture: '10:00', block: '09:00', deadline: DEADLINE_TIME }
const hasStart = (kind: EventKind): boolean => kind === 'lecture' || kind === 'block'

const HINTS: Record<EventKind, string> = {
  lecture: 'Lectures can repeat every week until the end of the semester.',
  exam: 'The calendar counts down the days to your next exam.',
  deadline: 'Tick it off once it is handed in.',
  block: 'Time set aside to study; tick it off once it is done.',
  other: 'Appointments can repeat every week, with or without a time.'
}

const formatButtonDate = (date: LocalDate): string =>
  fromLocalDate(date).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })

export function DatePickerButton({
  value,
  label,
  earliest,
  onChange
}: {
  value: LocalDate
  label: string
  earliest?: LocalDate
  onChange: (date: LocalDate) => void
}) {
  const [open, setOpen] = useState(false)
  const selected = value ? fromLocalDate(value) : undefined
  const [month, setMonth] = useState<Date>(() => selected ?? new Date())
  const nowYear = new Date().getFullYear()
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (next && selected) setMonth(selected)
      }}
    >
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" aria-label={label} className={styles.dateButton}>
          <CalendarIcon size={14} aria-hidden="true" />
          <span>{value ? formatButtonDate(value) : 'Pick a date'}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent className={styles.datePopover} align="start">
        <Calendar
          mode="single"
          weekStartsOn={1}
          captionLayout="dropdown"
          startMonth={new Date(nowYear - 3, 0)}
          endMonth={new Date(nowYear + 5, 11)}
          month={month}
          onMonthChange={setMonth}
          selected={selected}
          disabled={earliest ? { before: fromLocalDate(earliest) } : undefined}
          onSelect={(picked) => {
            if (!picked) return
            onChange(toLocalDate(picked))
            setOpen(false)
          }}
        />
      </PopoverContent>
    </Popover>
  )
}

function formOf(
  event: CalendarEvent | null,
  date: LocalDate,
  space: string | null,
  initialTime?: LocalTime | null,
  initialMinutes?: number | null,
  studyTitle?: string,
  initialKind: EventKind = studyTitle ? 'block' : 'lecture'
): Form {
  if (!event) {
    return {
      kind: initialKind,
      title: studyTitle ?? '',
      date,
      time: initialTime ?? (initialKind === 'exam' ? '' : '10:00'),
      minutes: initialMinutes ?? 90,
      room: '',
      weekly: initialTime === undefined || initialTime === null,
      until: addDays(date, SEMESTER_WEEKS * 7),
      space
    }
  }
  return {
    kind: event.kind,
    title: event.title,
    date: event.date,
    time: event.time ?? '',
    minutes: 'minutes' in event && event.minutes ? event.minutes : DEFAULT_MINUTES[event.kind],
    room: 'room' in event ? event.room : '',
    weekly: repeats(event),
    until: repeats(event) ? event.repeat.until : addDays(event.date, SEMESTER_WEEKS * 7),
    space: event.space
  }
}

/** The event the form describes, keeping what the form does not show (ticked off, days taken out); or what is wrong. */
export function eventOf(form: Form, before: CalendarEvent | null): CalendarEvent | string {
  const base = { id: before?.id ?? newId(), title: form.title.trim(), date: form.date, space: form.space }
  if (!form.date) return 'Choose a day.'
  const done = before && 'done' in before && before.kind === form.kind ? before.done : false
  const skipped = before && repeats(before) ? before.repeat.skipped : []
  if (form.weekly && (form.kind === 'lecture' || form.kind === 'other') && form.until < form.date) return 'The last week comes before the first.'
  const repeat = form.weekly ? { until: form.until, skipped } : null
  switch (form.kind) {
    case 'lecture':
      if (!form.time) return 'Give the lecture a start time.'
      return { ...base, kind: 'lecture', time: form.time, minutes: form.minutes, room: form.room.trim(), repeat }
    case 'exam':
      return { ...base, kind: 'exam', time: form.time || null, room: form.room.trim() }
    case 'deadline':
      return { ...base, kind: 'deadline', time: form.time || DEADLINE_TIME, done }
    case 'block':
      if (!form.time) return 'Give the study block a start time.'
      return { ...base, kind: 'block', time: form.time, minutes: form.minutes, done }
    case 'other':
      return { ...base, kind: 'other', time: form.time || null, minutes: form.time ? form.minutes : null, room: form.room.trim(), repeat }
  }
}

/** Adds an event, or changes one: its kind, title, day, time, length, room, weekly repeat and space. */
export function CalendarEventDialog({
  event,
  date,
  initialTime,
  initialMinutes,
  studyTitle,
  initialKind,
  space,
  spaces,
  onSave,
  onRemove,
  onClose
}: {
  /** The event to change; null to add one. */
  event: CalendarEvent | null
  /** The day a new event starts on. */
  date: LocalDate
  /** Optional start time when created from a time slot. */
  initialTime?: LocalTime | null
  /** Optional duration in minutes when created by dragging a time range. */
  initialMinutes?: number | null
  studyTitle?: string
  initialKind?: EventKind
  /** The space a new event belongs to. */
  space: string | null
  /** The spaces to choose from; none to keep the event's space as it is. */
  spaces: SpaceOption[]
  onSave: (event: CalendarEvent) => void
  onRemove?: (event: CalendarEvent) => void
  onClose: () => void
}) {
  const [form, setForm] = useState(() => formOf(event, date, space, initialTime, initialMinutes, studyTitle, initialKind))
  const [problem, setProblem] = useState<string | null>(null)
  const set = (patch: Partial<Form>): void =>
    setForm((now) => {
      const next = { ...now, ...patch }
      if (patch.date && next.until < patch.date) next.until = addDays(patch.date, SEMESTER_WEEKS * 7)
      return next
    })
  const switchTo = (kind: EventKind): void =>
    setForm((now) => ({
      ...now,
      kind,
      time:
        kind === 'deadline'
          ? DEADLINE_TIME
          : initialTime
            ? now.time || initialTime
            : hasStart(kind) && hasStart(now.kind)
              ? now.time
              : (STARTS[kind] ?? ''),
      minutes: initialMinutes ?? DEFAULT_MINUTES[kind],
      weekly: kind === 'lecture' && !initialTime
    }))
  const save = (): void => {
    const made = eventOf(form, event)
    if (typeof made === 'string') return setProblem(made)
    onSave(made)
    onClose()
  }
  const { kind } = form
  const timed = hasStart(kind) || (kind === 'other' && form.time !== '')
  const canRepeat = kind === 'lecture' || kind === 'other'
  const hasRoom = kind === 'lecture' || kind === 'exam' || kind === 'other'
  const durations = DURATIONS.includes(form.minutes) ? DURATIONS : [...DURATIONS, form.minutes].sort((a, b) => a - b)
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className={styles.dialog}>
        <form
          className={styles.form}
          onSubmit={(e) => {
            e.preventDefault()
            save()
          }}
        >
          <DialogHeader>
            <DialogTitle>{event ? 'Edit event' : 'New event'}</DialogTitle>
            <DialogDescription>{HINTS[kind]}</DialogDescription>
          </DialogHeader>
          <div className={styles.fields}>
            <ToggleGroup type="single" value={kind} onValueChange={(value) => value && switchTo(value as EventKind)} aria-label="Kind of event">
              {EVENT_KINDS.map((k) => (
                <ToggleGroupItem key={k} value={k}>
                  {KINDS[k].name}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            <label className={styles.field}>
              <span>Title</span>
              <Input value={form.title} autoFocus placeholder={kind === 'block' ? 'What to study' : KINDS[kind].name} onChange={(e) => set({ title: e.target.value })} />
            </label>
            <div className={styles.when}>
              <div className={styles.field}>
                <span>{canRepeat && form.weekly ? 'First day' : 'Day'}</span>
                <DatePickerButton value={form.date} label={canRepeat && form.weekly ? 'First day' : 'Day'} onChange={(picked) => set({ date: picked })} />
              </div>
              <label className={styles.field}>
                <span>{kind === 'deadline' ? 'Due' : kind === 'exam' || kind === 'other' ? 'Time (optional)' : 'Starts'}</span>
                <Input type="time" value={form.time} required={hasStart(kind)} onChange={(e) => set({ time: e.target.value })} />
              </label>
              {timed && (
                <label className={styles.field}>
                  <span>Length</span>
                  <Select value={String(form.minutes)} onValueChange={(value) => set({ minutes: Number(value) })}>
                    <SelectTrigger aria-label="Length">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {durations.map((d) => (
                        <SelectItem key={d} value={String(d)}>
                          {minutesText(d)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </label>
              )}
            </div>
            {hasRoom && (
              <label className={styles.field}>
                <span>Room (optional)</span>
                <Input value={form.room} onChange={(e) => set({ room: e.target.value })} />
              </label>
            )}
            {canRepeat && (
              <div className={styles.row}>
                <label className={styles.check}>
                  <Checkbox checked={form.weekly} onCheckedChange={(checked) => set({ weekly: checked === true })} />
                  <span>Every week</span>
                </label>
                {form.weekly && (
                  <div className={styles.field}>
                    <span>Last week</span>
                    <DatePickerButton value={form.until} label="Last week" earliest={form.date} onChange={(picked) => set({ until: picked })} />
                  </div>
                )}
              </div>
            )}
            {spaces.length > 0 && (
              <label className={styles.field}>
                <span>Subject</span>
                <Select value={form.space ?? NO_SPACE} onValueChange={(value) => set({ space: value === NO_SPACE ? null : value })}>
                  <SelectTrigger aria-label="Subject">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NO_SPACE}>No subject</SelectItem>
                    {spaces.map((s) => (
                      <SelectItem key={s.path} value={s.path}>
                        {s.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </label>
            )}
            {problem && (
              <p className={styles.problem} role="alert">
                {problem}
              </p>
            )}
          </div>
          <DialogFooter className={event && onRemove ? styles.footerSplit : undefined}>
            {event && onRemove && (
              <Button
                type="button"
                variant="destructive"
                onClick={() => {
                  onRemove(event)
                  onClose()
                }}
              >
                <Trash2 size={14} /> Delete
              </Button>
            )}
            <div className={styles.footerActions}>
              <Button type="button" variant="outline" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit">{event ? 'Save' : 'Add'}</Button>
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
