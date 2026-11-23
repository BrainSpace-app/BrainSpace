import { useState } from 'react'
import type { DeckInfo, SpaceInfo } from '../../../shared/api'
import { allNotes, parentPath, type NoteEntry, type NoteFile } from '../../../shared/notes'
import { busiestDeck, daysUntil, dueCount, findFolder, learnedShare, studyMinutes } from '../../../shared/spaces'
import { SpaceBadge } from '../components/SpaceBadge'
import { NoteIcon } from '../components/Icons'
import { Button } from '../components/shadcn/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '../components/shadcn/card'
import { Input } from '../components/shadcn/input'
import { Progress } from '../components/shadcn/progress'
import { Separator } from '../components/shadcn/separator'
import { DeckIcon } from '../components/ui'
import { useRun } from '../hooks'
import { plural, timeAgo, type Notify } from '../util'
import styles from '../css/SpaceOverview.module.css'

const RECENT_NOTES = 5

/** A space's dashboard: what to study today, the exam, the note to go on with, its topics and its latest notes. */
export function SpaceOverview({
  space,
  decks,
  notes,
  lastNote,
  onStudy,
  onOpenDeck,
  onOpenNote,
  reload,
  notify
}: {
  space: SpaceInfo
  decks: DeckInfo[]
  notes: NoteEntry[]
  /** The note opened last in this space, if any. */
  lastNote: string | null
  onStudy: (deckId: number) => void
  onOpenDeck: (id: number) => void
  onOpenNote: (path: string) => void
  reload: () => Promise<void>
  notify: Notify
}) {
  const [settingExam, setSettingExam] = useState(false)
  const run = useRun(notify)

  const topics = decks.filter((d) => space.deckIds.includes(d.id))
  const spaceNotes = allNotes(findFolder(notes, space.notesFolder)?.children ?? [])
  const recent = [...spaceNotes].sort((a, b) => (b.modified ?? 0) - (a.modified ?? 0)).slice(0, RECENT_NOTES)
  const reading = spaceNotes.find((n) => n.path === lastNote) ?? recent[0]
  const due = dueCount(space.counts)
  const next = busiestDeck(space, decks)
  const learned = Math.round(learnedShare(space.progress) * 100)
  const where = (note: NoteFile): string => {
    const folder = parentPath(note.path).slice(space.notesFolder.length + 1)
    return folder ? folder.split('/').join(' / ') : space.name
  }

  const setExam = (examDate: string | null): void =>
    void run(async () => {
      await window.api.updateSpace(space.id, { examDate })
      setSettingExam(false)
      await reload()
    })

  return (
    <div className={styles.page}>
      <div className={styles.head}>
        <SpaceBadge space={space} size="lg" />
        <div>
          <span className={styles.eyebrow}>Space overview</span>
          <h1 className={styles.title}>{space.name}</h1>
          <p className={styles.lead}>
            {space.examDate !== null && `Exam on ${formatDate(space.examDate)} · `}
            {plural(topics.length, 'deck')} · {plural(space.total, 'card')} · {plural(spaceNotes.length, 'note')}
          </p>
        </div>
      </div>

      <Card aria-label="Decks in this space" className={styles.list}>
        <CardHeader>
          <CardTitle>Decks in this space</CardTitle>
          <CardDescription>Open a deck for its cards, study tools and activity.</CardDescription>
        </CardHeader>
        <Separator />
        {topics.length === 0 && <p className={`${styles.muted} ${styles.listEmpty}`}>No decks yet. Use “+ Add” in the sidebar to make one.</p>}
        {topics.map((t, i) => {
          const share = Math.round(learnedShare(t.progress) * 100)
          const todo = dueCount(t.counts)
          return (
            <div key={t.id}>
              {i > 0 && <Separator />}
              <div className={styles.topic}>
                <button className={styles.topicName} onClick={() => onOpenDeck(t.id)}>
                  <DeckIcon deck={t} className={styles.deckIcon} />
                  <span>
                    <span className={styles.name}>{t.name}</span>
                    <span className={styles.muted}>
                      {plural(t.total, 'card')} · {t.progress.new} new
                    </span>
                  </span>
                </button>
                <div className={styles.mastery}>
                  <Progress value={share} color="var(--good)" aria-label={`${t.name}: ${share}% learned`} />
                  <span className={styles.percent}>{share}%</span>
                </div>
                <span className={todo ? styles.due : styles.done}>{todo ? `${todo} due` : 'Done'}</span>
                <Button variant="outline" size="lg" disabled={!todo} onClick={() => onStudy(t.id)} aria-label={`Study ${t.name}`}>
                  Study
                </Button>
              </div>
            </div>
          )
        })}
      </Card>

      <Card aria-label="Recently changed notes" className={styles.list}>
        <CardHeader>
          <CardTitle>Recently changed notes</CardTitle>
        </CardHeader>
        <Separator />
        {recent.length === 0 && <p className={`${styles.muted} ${styles.listEmpty}`}>No notes yet.</p>}
        {recent.map((n, i) => (
          <div key={n.path}>
            {i > 0 && <Separator />}
            <button className={styles.noteRow} onClick={() => onOpenNote(n.path)}>
              <span className={styles.noteIcon}>
                <NoteIcon />
              </span>
              <span className={styles.name}>{n.name}</span>
              <span className={styles.muted}>
                {where(n)} · {timeAgo(n.modified ?? 0)}
              </span>
            </button>
          </div>
        ))}
      </Card>

      <div className={styles.cards}>
        <Card className={styles.today} aria-label="Today">
          <CardHeader>
            <CardDescription className={styles.eyebrow}>Today</CardDescription>
            <CardTitle className={styles.big}>{due ? `${plural(due, 'card')} to review` : topics.length ? 'All done for today' : 'Create your first deck'}</CardTitle>
          </CardHeader>
          <CardContent className={styles.stack}>
            <p className={styles.text}>
              {due
                ? `About ${plural(studyMinutes(due), 'minute')}. ${topics
                    .filter((t) => dueCount(t.counts) > 0)
                    .map((t) => `${dueCount(t.counts)} from ${t.name}`)
                    .join(', ')}.`
                : topics.length
                  ? 'Nothing is due. Come back tomorrow, or read your notes.'
                  : 'Add a deck to this space to start studying.'}
            </p>
            <div className={styles.buttons}>
              {next && (
                <Button size="lg" onClick={() => onStudy(next.id)}>
                  Study {next.name}
                </Button>
              )}
              {space.examDate === null && !settingExam && (
                <Button variant="outline" size="lg" onClick={() => setSettingExam(true)}>
                  Set an exam date
                </Button>
              )}
            </div>
            {space.examDate === null && settingExam && <ExamForm value="" onSave={setExam} onCancel={() => setSettingExam(false)} />}
          </CardContent>
        </Card>

        {space.examDate !== null && (
          <Card aria-label="Exam countdown">
            <CardHeader>
              <CardDescription className={styles.eyebrow}>Exam countdown</CardDescription>
              <CardAction>
                {!settingExam && (
                  <Button variant="ghost" size="sm" onClick={() => setSettingExam(true)}>
                    Change date
                  </Button>
                )}
              </CardAction>
            </CardHeader>
            <CardContent className={styles.stack}>
              {settingExam ? (
                <ExamForm value={space.examDate} onSave={setExam} onCancel={() => setSettingExam(false)} />
              ) : (
                <>
                  <div className={styles.countdown}>
                    <span className={styles.days}>{Math.max(daysUntil(space.examDate, new Date()), 0)}</span>
                    <span className={styles.text}>days left</span>
                  </div>
                  <p className={styles.text}>You know {learned}% of the cards.</p>
                  <Progress value={learned} color={space.color} aria-label={`${learned}% of the cards learned`} />
                </>
              )}
            </CardContent>
          </Card>
        )}

        {reading && (
          <Card aria-label="Continue reading">
            <CardHeader>
              <CardDescription className={styles.eyebrow}>Continue reading</CardDescription>
              <CardTitle className={styles.noteTitle}>
                <span className={styles.noteIcon}>
                  <NoteIcon />
                </span>
                {reading.name}
              </CardTitle>
            </CardHeader>
            <CardContent className={styles.stack}>
              <p className={styles.muted}>
                Note in {where(reading)}. Edited {timeAgo(reading.modified ?? 0)}.
              </p>
              <Button variant="outline" size="lg" className={styles.start} onClick={() => onOpenNote(reading.path)}>
                Open note
              </Button>
            </CardContent>
          </Card>
        )}
      </div>



    </div>
  )
}

function ExamForm({ value, onSave, onCancel }: { value: string; onSave: (date: string | null) => void; onCancel: () => void }) {
  const [date, setDate] = useState(value)
  return (
    <form
      className={styles.examForm}
      onSubmit={(e) => {
        e.preventDefault()
        if (date) onSave(date)
      }}
    >
      <label className={styles.eyebrow} htmlFor="exam-date">
        Exam date
      </label>
      <Input id="exam-date" type="date" autoFocus value={date} onChange={(e) => setDate(e.target.value)} />
      <div className={styles.buttons}>
        <Button type="submit" size="lg" disabled={!date}>
          Save date
        </Button>
        {value && (
          <Button type="button" variant="outline" size="lg" onClick={() => onSave(null)}>
            Remove date
          </Button>
        )}
        <Button type="button" variant="ghost" size="lg" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  )
}

const formatDate = (date: string): string =>
  new Date(`${date}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })
