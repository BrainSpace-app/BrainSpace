import { CalendarCheck, CalendarPlus, CalendarSearch, Check, GraduationCap, Pencil, SlidersHorizontal, TriangleAlert } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import type { DeckInfo, FolderOptions } from '../../../shared/api'
import { fromLocalDate, toLocalDate, type LocalDate } from '../../../shared/calendar'
import { examCountdown, examsToChoose, foldersAround, limitShortfall, ownExam, shownExam, type ExamDeck, type ExamEvent, type ExamModule, type LimitShortfall } from '../../../shared/exam'
import { cappedCounts } from '../../../shared/folderLimits'
import { useCalendar, useCalendarNow } from '../calendarStore'
import { timeText, titleOf } from '../calendarText'
import styles from '../css/SpaceExam.module.css'
import { useFolderRooms } from '../folderRooms'
import { plural, type Notify } from '../util'
import { CalendarEventDialog, DatePickerButton } from './CalendarEventDialog'
import { DeckOptionsModal } from './DeckDialogs'
import { FolderLimitsDialog } from './FolderLimitsDialog'
import { MenuButton } from './SharedMenu'
import { Alert, AlertDescription } from './shadcn/alert'
import { Button } from './shadcn/button'
import { DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator } from './shadcn/dropdown-menu'
import { Input } from './shadcn/input'

type ExamPatch = Partial<Pick<ExamModule, 'title' | 'eventId'>>
type DeckLimits = Record<number, { newPerDay: number; reviewsPerDay: number }>
type Limits = { decks: DeckLimits; folders: Record<string, FolderOptions> }

const SHOWN_DECKS = 3
const NO_DECKS: readonly DeckInfo[] = []

function useDailyLimits(decks: readonly DeckInfo[], version: number): Limits | null {
  const [limits, setLimits] = useState<Limits | null>(null)
  const key = JSON.stringify(decks.map((d) => [d.id, d.folderPath ?? null]))
  useEffect(() => {
    let current = true
    const placed = JSON.parse(key) as [number, string | null][]
    void Promise.all([
      Promise.all(placed.map(async ([id]) => [id, await window.api.getDeckOptions(id)] as const)),
      Promise.all(foldersAround(placed.map(([, folder]) => folder)).map(async (path) => [path, await window.api.getFolderOptions(path)] as const))
    ]).then(
      ([own, folders]) => current && setLimits({ decks: Object.fromEntries(own), folders: Object.fromEntries(folders) }),
      () => current && setLimits(null)
    )
    return () => {
      current = false
    }
  }, [key, version])
  return limits
}

function ExamForm({ module, today, onTitle, onDate }: { module: ExamModule; today: LocalDate; onTitle: (title: string) => void; onDate: (date: LocalDate) => void }) {
  return (
    <div className={styles.form}>
      <label className={styles.field}>
        <span>Exam</span>
        <Input
          key={module.title}
          defaultValue={module.title}
          placeholder="Name of the exam"
          onBlur={(e) => {
            const title = e.currentTarget.value.trim()
            if (title !== module.title) onTitle(title)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.blur()
          }}
        />
      </label>
      <div className={styles.field}>
        <span>Date</span>
        <DatePickerButton value="" label="Date of the exam" earliest={today} onChange={onDate} />
      </div>
    </div>
  )
}

function ExamMenu({ exams, current, onChoose, onNew }: { exams: readonly ExamEvent[]; current: ExamEvent; onChoose: (exam: ExamEvent) => void; onNew: () => void }) {
  return (
    <MenuButton
      align="end"
      trigger={
        <Button size="icon-sm" variant="ghost" aria-label="Choose another exam" title="Choose another exam">
          <CalendarSearch />
        </Button>
      }
    >
      {exams.length > 0 && <DropdownMenuLabel>Exams in the calendar</DropdownMenuLabel>}
      {exams.map((exam) => (
        <DropdownMenuItem key={exam.id} onSelect={() => onChoose(exam)}>
          {exam.id === current.id ? <Check /> : <GraduationCap />} {titleOf(exam)}, {shortDate(exam.date)}
        </DropdownMenuItem>
      ))}
      {exams.length > 0 && <DropdownMenuSeparator />}
      <DropdownMenuItem onSelect={onNew}>
        <CalendarPlus /> New exam…
      </DropdownMenuItem>
    </MenuButton>
  )
}

function LimitWarning({
  shortfall,
  newCards,
  decks,
  onFolder,
  onDeck
}: {
  shortfall: LimitShortfall
  newCards: number
  decks: readonly DeckInfo[]
  onFolder: (path: string) => void
  onDeck: (deck: DeckInfo) => void
}) {
  return (
    <Alert role="status">
      <TriangleAlert />
      <AlertDescription>
        <p>
          Your daily limits are too low: they let you start only {shortfall.startable} of the {plural(newCards, 'new card')} before the exam
          {shortfall.perDay > 0 && `, about ${shortfall.perDay} a day`}.
        </p>
        <div className={styles.actions}>
          {shortfall.folders.map((path) => (
            <Button key={path} size="xs" variant="outline" title={path} onClick={() => onFolder(path)}>
              <SlidersHorizontal /> Daily limits of {folderName(path)}
            </Button>
          ))}
          {decks
            .filter((d) => shortfall.decks.includes(d.id))
            .slice(0, SHOWN_DECKS)
            .map((d) => (
              <Button key={d.id} size="xs" variant="outline" onClick={() => onDeck(d)}>
                <SlidersHorizontal /> Options of {d.name}
              </Button>
            ))}
        </div>
      </AlertDescription>
    </Alert>
  )
}

const folderName = (path: string): string => path.split('/').at(-1) ?? path
const shortDate = (date: LocalDate): string => fromLocalDate(date).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
const longDate = (date: LocalDate): string => fromLocalDate(date).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })

export function SpaceExam({
  module,
  space,
  decks,
  allDecks,
  version,
  notify,
  onChange,
  onLimitsChanged,
  onDeleteDeck
}: {
  module: ExamModule
  space: string
  decks: DeckInfo[]
  allDecks: DeckInfo[]
  version: number
  notify: Notify
  onChange: (patch: ExamPatch) => void
  onLimitsChanged: () => void
  onDeleteDeck: (deck: DeckInfo) => void
}) {
  const today = toLocalDate(useCalendarNow())
  const rooms = useFolderRooms()
  const { events, save, remove } = useCalendar(notify)
  const [dialog, setDialog] = useState<'edit' | 'new' | null>(null)
  const [folderLimits, setFolderLimits] = useState<string | null>(null)
  const [deckOptions, setDeckOptions] = useState<DeckInfo | null>(null)

  const shown = shownExam(module, space, events, today)
  const exam = shown?.event ?? null
  const date = exam?.date ?? null
  const details = exam ? [longDate(exam.date), timeText(exam), exam.room].filter(Boolean).join(' · ') : ''
  const newCards = decks.reduce((sum, d) => sum + d.progress.new, 0)
  const cards = decks.reduce((sum, d) => sum + d.total, 0)
  const due = useMemo(() => cappedCounts(decks, rooms), [decks, rooms])
  const countdown = date === null ? null : examCountdown(today, date, newCards)
  const daysLeft = countdown?.state === 'ahead' ? countdown.daysLeft : 0
  const limits = useDailyLimits(daysLeft > 0 && newCards > 0 ? decks : NO_DECKS, version)
  const shortfall = useMemo(() => {
    if (!limits) return null
    const known = decks.flatMap((d): ExamDeck[] =>
      limits.decks[d.id] ? [{ id: d.id, folder: d.folderPath ?? null, newCards: d.progress.new, counts: d.counts, ...limits.decks[d.id] }] : []
    )
    return limitShortfall(known, limits.folders, rooms, daysLeft)
  }, [decks, limits, rooms, daysLeft])

  const studyText = (): string => {
    if (!decks.length) return 'This space has no decks yet. Add one to see how many cards a day you need.'
    if (!cards) return 'The decks of this space have no cards yet.'
    return 'No new cards left to start. Keep up with your reviews.'
  }

  return (
    <div className={styles.exam}>
      {!exam && (
        <>
          <ExamForm module={module} today={today} onTitle={(title) => onChange({ title })} onDate={(picked) => save(ownExam(module, picked, space))} />
          <p className={styles.muted}>Enter the date of your exam to see the days left and the new cards you need each day. It goes into the calendar too.</p>
        </>
      )}
      {countdown && shown && exam && (
        <>
          <div className={styles.head}>
            <div>
              <p className={styles.days}>
                {countdown.state === 'ahead' ? (
                  <>
                    <strong>{countdown.daysLeft}</strong> {countdown.daysLeft === 1 ? 'day left' : 'days left'}
                  </>
                ) : countdown.state === 'today' ? (
                  <strong>Exam today</strong>
                ) : (
                  <>The exam was {countdown.daysAgo === 1 ? 'yesterday' : `${countdown.daysAgo} days ago`}</>
                )}
              </p>
              <p className={styles.muted}>{details}</p>
            </div>
            <div className={styles.tools}>
              <ExamMenu exams={examsToChoose(space, events, today)} current={exam} onChoose={(chosen) => onChange({ eventId: chosen.id })} onNew={() => setDialog('new')} />
              <Button size="icon-sm" variant="ghost" aria-label="Change the exam" title="Change the name, date, time or room" onClick={() => setDialog('edit')}>
                <Pencil />
              </Button>
            </div>
          </div>
          {countdown.state === 'today' && <p>Good luck!</p>}
          {countdown.state === 'past' && (
            <Button size="sm" variant="outline" onClick={() => setDialog('new')}>
              <CalendarPlus /> New exam…
            </Button>
          )}
          {countdown.state === 'ahead' &&
            (newCards === 0 ? (
              <p>{studyText()}</p>
            ) : (
              <div>
                <p className={styles.need}>
                  <strong>{countdown.newPerDay}</strong> new {countdown.newPerDay === 1 ? 'card' : 'cards'} a day
                </p>
                <p className={styles.muted}>to have started {newCards === 1 ? 'the last new card' : `all ${newCards} new cards`} before the exam. Today counts, the exam day does not.</p>
              </div>
            ))}
          {countdown.state !== 'past' && cards > 0 && (
            <p className={styles.muted}>
              Due today: {plural(due.review, 'review')}
              {due.learning > 0 && ` and ${plural(due.learning, 'learning card')}`}.{countdown.state === 'ahead' && ' Later reviews come on top.'}
            </p>
          )}
          {shortfall && <LimitWarning shortfall={shortfall} newCards={newCards} decks={decks} onFolder={setFolderLimits} onDeck={setDeckOptions} />}
          <div>
            {shown.inCalendar ? (
              <span className={styles.inCalendar}>
                <CalendarCheck size={14} /> In the calendar
              </span>
            ) : (
              <Button size="xs" variant="outline" onClick={() => save(exam)}>
                <CalendarPlus /> Add to calendar
              </Button>
            )}
          </div>
        </>
      )}
      {dialog && (
        <CalendarEventDialog
          event={dialog === 'edit' ? exam : null}
          date={today}
          initialKind="exam"
          space={space}
          spaces={[]}
          onSave={(event) => {
            save(event)
            if (dialog === 'new') onChange({ eventId: event.id })
          }}
          onRemove={shown?.inCalendar ? remove : undefined}
          onClose={() => setDialog(null)}
        />
      )}
      {folderLimits !== null && (
        <FolderLimitsDialog path={folderLimits} name={folderName(folderLimits)} notify={notify} onClose={() => setFolderLimits(null)} onSaved={onLimitsChanged} />
      )}
      {deckOptions && (
        <DeckOptionsModal
          deck={deckOptions}
          decks={allDecks}
          notify={notify}
          onClose={() => setDeckOptions(null)}
          onSaved={() => {
            setDeckOptions(null)
            onLimitsChanged()
            return Promise.resolve()
          }}
          onDelete={() => {
            setDeckOptions(null)
            onDeleteDeck(deckOptions)
          }}
        />
      )}
    </div>
  )
}
