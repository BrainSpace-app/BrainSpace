import { useState } from 'react'
import { addDays, DEADLINE_TIME, EVENT_KINDS, repeats, type CalendarEvent, type EventKind, type LocalDate } from '../../../shared/calendar'
import { newId } from '../../../shared/spaces'
import { KINDS, minutesText } from '../calendarText'
import styles from '../css/CalendarEventDialog.module.css'
import { Button } from './shadcn/button'
import { Checkbox } from './shadcn/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './shadcn/dialog'
import { Input } from './shadcn/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './shadcn/select'
import { ToggleGroup, ToggleGroupItem } from './shadcn/toggle-group'

const DURATIONS = [25, 45, 60, 90, 120, 180]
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

function formOf(event: CalendarEvent | null, date: LocalDate, space: string | null): Form {
  if (!event) return { kind: 'lecture', title: '', date, time: '10:00', minutes: 90, room: '', weekly: true, until: addDays(date, SEMESTER_WEEKS * 7), space }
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
  space,
  spaces,
  onSave,
  onClose
}: {
  /** The event to change; null to add one. */
  event: CalendarEvent | null
  /** The day a new event starts on. */
  date: LocalDate
  /** The space a new event belongs to. */
  space: string | null
  /** The spaces to choose from; none to keep the event's space as it is. */
  spaces: SpaceOption[]
  onSave: (event: CalendarEvent) => void
  onClose: () => void
}) {
  const [form, setForm] = useState(() => formOf(event, date, space))
  const [problem, setProblem] = useState<string | null>(null)
  const set = (patch: Partial<Form>): void => setForm((now) => ({ ...now, ...patch }))
  const switchTo = (kind: EventKind): void =>
    setForm((now) => ({
      ...now,
      kind,
      time: hasStart(kind) && hasStart(now.kind) ? now.time : (STARTS[kind] ?? ''),
      minutes: DEFAULT_MINUTES[kind],
      weekly: kind === 'lecture'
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
            <DialogTitle>{event ? 'Change the event' : 'Add to the calendar'}</DialogTitle>
            <DialogDescription>Lectures and other appointments can repeat every week until the end of the semester.</DialogDescription>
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
            <div className={styles.row}>
              <label className={styles.field}>
                <span>{canRepeat && form.weekly ? 'First day' : 'Day'}</span>
                <Input type="date" value={form.date} required onChange={(e) => set({ date: e.target.value })} />
              </label>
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
                      {DURATIONS.map((d) => (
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
                  <label className={styles.field}>
                    <span>Last week</span>
                    <Input type="date" value={form.until} required onChange={(e) => set({ until: e.target.value })} />
                  </label>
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
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit">{event ? 'Save' : 'Add'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
