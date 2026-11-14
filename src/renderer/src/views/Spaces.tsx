import { useEffect, useState } from 'react'
import type { DeckInfo, SpaceInfo } from '../../../shared/api'
import { allNotes, type NoteEntry } from '../../../shared/notes'
import { busiestDeck, busiestSpace, dueCount, learnedShare, outsideSpaces, studyMinutes } from '../../../shared/spaces'
import { ChevronIcon, NoteIcon, PlusIcon } from '../components/Icons'
import { SpaceBadge } from '../components/SpaceBadge'
import { Button } from '../components/shadcn/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '../components/shadcn/collapsible'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '../components/shadcn/dropdown-menu'
import { Input } from '../components/shadcn/input'
import { Progress } from '../components/shadcn/progress'
import { DeckIcon } from '../components/ui'
import { useRun } from '../hooks'
import { examText, plural, type Notify } from '../util'
import styles from '../css/Spaces.module.css'

/** The start screen: every space as a tile, where to continue, and what is in no space. */
export function Spaces({
  spaces,
  decks,
  notes,
  onOpenSpace,
  onOpenDeck,
  onOpenNote,
  onStudy,
  reload,
  notify,
  newSpaceRequest
}: {
  spaces: SpaceInfo[]
  decks: DeckInfo[]
  notes: NoteEntry[]
  onOpenSpace: (id: number) => void
  onOpenDeck: (id: number) => void
  onOpenNote: (path: string) => void
  onStudy: (deckId: number) => void
  reload: () => Promise<void>
  notify: Notify
  /** Bumped by the menu's New… (⌘N). */
  newSpaceRequest: number
}) {
  const [adding, setAdding] = useState(false)
  const run = useRun(notify)
  useEffect(() => {
    if (newSpaceRequest) setAdding(true)
  }, [newSpaceRequest])

  const create = (name: string): void =>
    void run(async () => {
      const space = await window.api.createSpace(name)
      setAdding(false)
      await reload()
      onOpenSpace(space.id)
    })

  const next = busiestSpace(spaces)
  const nextDeck = next && busiestDeck(next, decks)
  const outside = outsideSpaces(spaces, decks, notes)
  const looseNotes = [...outside.notes.filter((e) => e.kind === 'note'), ...allNotes(outside.notes.filter((e) => e.kind === 'folder'))]

  return (
    <div className={styles.page}>
      <div>
        <h1 className={styles.title}>Your spaces</h1>
        <p className={styles.lead}>Each space holds everything for one subject: its flashcards and its notes.</p>
      </div>

      {next && nextDeck && (
        <section aria-label="Continue" className={styles.continue}>
          <SpaceBadge space={next} size="lg" />
          <div className={styles.continueText}>
            <div className={styles.eyebrow}>Continue where you stopped</div>
            <div className={styles.continueTitle}>
              {next.name} · {plural(dueCount(next.counts), 'card')} to review
            </div>
            <div className={styles.muted}>
              About {plural(studyMinutes(dueCount(next.counts)), 'minute')}.
              {next.examDate !== null && ` ${examText(next.examDate)}`}
            </div>
          </div>
          <Button size="lg" onClick={() => onStudy(nextDeck.id)}>
            Start studying
          </Button>
        </section>
      )}

      <section aria-label="All spaces" className={styles.grid}>
        {spaces.map((s) => {
          const due = dueCount(s.counts)
          const learned = Math.round(learnedShare(s.progress) * 100)
          return (
            <button key={s.id} className={styles.tile} onClick={() => onOpenSpace(s.id)}>
              <span className={styles.tileHead}>
                <SpaceBadge space={s} />
                <span className={styles.tileName}>
                  <span>{s.name}</span>
                  {s.examDate !== null && <span className={styles.small}>{examText(s.examDate)}</span>}
                </span>
              </span>
              <span className={styles.tileCounts}>
                {plural(s.total, 'card')} · {plural(s.deckIds.length, 'deck')} · {plural(s.noteCount, 'note')}
              </span>
              <span className={styles.learned}>
                <span className={styles.learnedRow}>
                  <span>Learned</span>
                  <span>{learned}%</span>
                </span>
                <Progress value={learned} color={s.color} aria-label={`${s.name}: ${learned}% learned`} />
              </span>
              <span className={due ? styles.due : styles.done}>{due ? `${plural(due, 'card')} to review` : 'All done for today'}</span>
            </button>
          )
        })}

        {adding ? (
          <form
            className={`${styles.tile} ${styles.newForm}`}
            onSubmit={(e) => {
              e.preventDefault()
              const name = new FormData(e.currentTarget).get('name')
              if (typeof name === 'string' && name.trim()) create(name)
            }}
          >
            <label className={styles.eyebrow} htmlFor="new-space-name">
              Name of the new space
            </label>
            <Input id="new-space-name" name="name" autoFocus placeholder="e.g. Organic Chemistry" onKeyDown={(e) => e.key === 'Escape' && setAdding(false)} />
            <span className={styles.formButtons}>
              <Button type="button" variant="outline" size="lg" onClick={() => setAdding(false)}>
                Cancel
              </Button>
              <Button type="submit" size="lg">
                Create space
              </Button>
            </span>
          </form>
        ) : (
          <button className={styles.newTile} onClick={() => setAdding(true)}>
            <span className={styles.plus}>
              <PlusIcon />
            </span>
            New space
          </button>
        )}
      </section>

      {(outside.decks.length > 0 || looseNotes.length > 0) && (
        <Collapsible className={styles.outside}>
          <CollapsibleTrigger className={styles.outsideTrigger}>
            <ChevronIcon />
            Not in a space
            <span className={styles.small}>
              {plural(outside.decks.length, 'deck')} · {plural(looseNotes.length, 'note')}
            </span>
          </CollapsibleTrigger>
          <CollapsibleContent className={styles.outsideList}>
            {outside.decks.map((d) => (
              <div key={d.id} className={styles.outsideRow}>
                <button className={styles.outsideOpen} onClick={() => onOpenDeck(d.id)}>
                  <DeckIcon deck={d} className={styles.deckIcon} />
                  <span>{d.name}</span>
                  <span className={styles.small}>{plural(d.total, 'card')}</span>
                </button>
                {spaces.length > 0 && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="outline">Move to a space</Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      {spaces.map((s) => (
                        <DropdownMenuItem
                          key={s.id}
                          onSelect={() =>
                            void run(async () => {
                              await window.api.moveDeckToSpace(d.id, s.id)
                              await reload()
                              notify(`Moved “${d.name}” to “${s.name}”`)
                            })
                          }
                        >
                          {s.name}
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </div>
            ))}
            {looseNotes.map((n) => (
              <div key={n.path} className={styles.outsideRow}>
                <button className={styles.outsideOpen} title={n.path} onClick={() => onOpenNote(n.path)}>
                  <span className={styles.noteIcon}>
                    <NoteIcon />
                  </span>
                  <span>{n.name}</span>
                </button>
              </div>
            ))}
          </CollapsibleContent>
        </Collapsible>
      )}
    </div>
  )
}
