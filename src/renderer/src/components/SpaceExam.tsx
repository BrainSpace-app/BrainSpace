import { CalendarCheck, CalendarPlus, Check, Pencil, SlidersHorizontal, TriangleAlert } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import type { DeckInfo, FolderOptions } from '../../../shared/api'
import { fromLocalDate, inSpace, toLocalDate, type LocalDate } from '../../../shared/calendar'
import { examCountdown, foldersAround, limitShortfall, type ExamDeck, type LimitShortfall } from '../../../shared/exam'
import { cappedCounts } from '../../../shared/folderLimits'
import type { SpaceModule } from '../../../shared/spaces'
import { useCalendar, useCalendarNow } from '../calendarStore'
import styles from '../css/SpaceExam.module.css'
import { useFolderRooms } from '../folderRooms'
import { placePath, placeTitle, useSharedSpaces } from '../sharedSpaces'
import { plural, type Notify } from '../util'
import { DatePickerButton } from './CalendarEventDialog'
import { DeckOptionsModal } from './DeckDialogs'
import { FolderLimitsDialog } from './FolderLimitsDialog'
import { Alert, AlertDescription } from './shadcn/alert'
import { Button } from './shadcn/button'
import { Input } from './shadcn/input'

type ExamModule = Extract<SpaceModule, { kind: 'exam' }>
type ExamPatch = Partial<Pick<ExamModule, 'title' | 'date'>>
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

function ExamForm({ module, today, onChange, onDone }: { module: ExamModule; today: LocalDate; onChange: (patch: ExamPatch) => void; onDone: () => void }) {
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
            if (title !== module.title) onChange({ title })
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.blur()
          }}
        />
      </label>
      <div className={styles.field}>
        <span>Date</span>
        <DatePickerButton value={module.date ?? ''} label="Date of the exam" earliest={today} onChange={(date) => onChange({ date })} />
      </div>
      {module.date && (
        <Button size="sm" onClick={onDone}>
          <Check /> Done
        </Button>
      )}
    </div>
  )
}

function CalendarLink({ module, date, space, notify }: { module: ExamModule; date: LocalDate; space: string; notify: Notify }) {
  const { events, save } = useCalendar(notify)
  const id = `exam-${module.id}`
  const linked = events.find((e) => e.id === id)
  if (inSpace(events, space).some((e) => e.kind === 'exam' && e.date === date))
    return (
      <span className={styles.inCalendar}>
        <CalendarCheck size={14} /> In the calendar
      </span>
    )
  const base = linked?.kind === 'exam' ? linked : { id, kind: 'exam' as const, time: null, room: '' }
  return (
    <Button size="xs" variant="outline" onClick={() => save({ ...base, title: module.title || 'Exam', date, space })}>
      <CalendarPlus /> {linked ? 'Update calendar' : 'Add to calendar'}
    </Button>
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
  const { spaces: sharedSpaces } = useSharedSpaces()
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
            <Button key={path} size="xs" variant="outline" title={placePath(sharedSpaces, path)} onClick={() => onFolder(path)}>
              <SlidersHorizontal /> Daily limits of {placeTitle(sharedSpaces, path)}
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
  const { spaces: sharedSpaces } = useSharedSpaces()
  const today = toLocalDate(useCalendarNow())
  const rooms = useFolderRooms()
  const [editing, setEditing] = useState(module.date === null)
  const [folderLimits, setFolderLimits] = useState<string | null>(null)
  const [deckOptions, setDeckOptions] = useState<DeckInfo | null>(null)

  const { date } = module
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
      {(date === null || editing) && <ExamForm module={module} today={today} onChange={onChange} onDone={() => setEditing(false)} />}
      {date === null && <p className={styles.muted}>Enter the date of your exam to see the days left and the new cards you need each day.</p>}
      {countdown && date !== null && (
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
              <p className={styles.muted}>{longDate(date)}</p>
            </div>
            {!editing && (
              <Button size="icon-sm" variant="ghost" aria-label="Change the exam" title="Change the name or date" onClick={() => setEditing(true)}>
                <Pencil />
              </Button>
            )}
          </div>
          {countdown.state === 'today' && <p>Good luck!</p>}
          {countdown.state === 'past' && !editing && (
            <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
              Set a new date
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
          {countdown.state !== 'past' && (
            <div>
              <CalendarLink module={module} date={date} space={space} notify={notify} />
            </div>
          )}
        </>
      )}
      {folderLimits !== null && (
        <FolderLimitsDialog path={folderLimits} name={placeTitle(sharedSpaces, folderLimits)} notify={notify} onClose={() => setFolderLimits(null)} onSaved={onLimitsChanged} />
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
