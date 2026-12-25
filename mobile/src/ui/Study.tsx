import { Undo2, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { StudySession } from '../../../src/shared/api'
import type { Rating } from '../../../src/shared/scheduler/fsrs'
import { CardContent } from '../../../src/renderer/src/components/CardContent'
import { Button } from '../../../src/renderer/src/components/shadcn/button'
import { errorMessage, plural, type Notify } from '../../../src/renderer/src/util'
import { CountsLine } from './Learn'
import styles from './css/Study.module.css'

/** What is studied: a deck, or the top-level decks together. */
export interface StudyTarget {
  ids: number | number[]
  title: string
}

const RATINGS: { rating: Rating; label: string; className: string }[] = [
  { rating: 1, label: 'Again', className: styles.again },
  { rating: 2, label: 'Hard', className: styles.hard },
  { rating: 3, label: 'Good', className: styles.good },
  { rating: 4, label: 'Easy', className: styles.easy }
]

/**
 * A study session over the whole screen: the question, a tap to show the answer, then four ratings under the thumb.
 * Cards are asked as themselves (front, then back), or reversed; the other card types are for the desktop.
 */
export function Study({ target, onClose, notify }: { target: StudyTarget; onClose: () => void; notify: Notify }) {
  const [session, setSession] = useState<StudySession | null>(null)
  const [revealed, setRevealed] = useState(false)
  const [answered, setAnswered] = useState(0)
  const [busy, setBusy] = useState(false)
  const shownAt = useRef(Date.now())
  const scroller = useRef<HTMLDivElement>(null)

  const next = useCallback(async () => {
    setSession(await window.api.study(target.ids))
    setRevealed(false)
    shownAt.current = Date.now()
    scroller.current?.scrollTo(0, 0)
  }, [target.ids])

  useEffect(() => {
    next().catch((e: unknown) => notify(errorMessage(e), 'error'))
  }, [next, notify])

  const run = (action: () => Promise<void>): void => {
    if (busy) return
    setBusy(true)
    action()
      .catch((e: unknown) => notify(errorMessage(e), 'error'))
      .finally(() => setBusy(false))
  }

  const rate = (rating: Rating): void =>
    run(async () => {
      const { suspended } = await window.api.answer(item!.card.id, rating, Date.now() - shownAt.current)
      if (suspended) notify('This card keeps slipping, so it was set aside (suspended)')
      setAnswered((n) => n + 1)
      await next()
    })

  const undo = (): void =>
    run(async () => {
      if (!(await window.api.undo())) return
      setAnswered((n) => Math.max(0, n - 1))
      await next()
    })

  const item = session?.item ?? null
  const reversed = item?.presentation.type === 'reversed'
  const question = item && (reversed ? item.card.back : item.card.front)
  const answer = item && (reversed ? item.card.front : item.card.back)

  return (
    <div className={styles.screen}>
      <header className={styles.bar}>
        <Button variant="ghost" size="icon" className={styles.barButton} aria-label="End session" onClick={onClose}>
          <X size={24} />
        </Button>
        <div className={styles.barMiddle}>
          <span className={styles.barTitle}>{target.title}</span>
          {session && item && <CountsLine counts={session.counts} />}
        </div>
        <Button variant="ghost" size="icon" className={styles.barButton} aria-label="Undo the last answer" disabled={answered === 0 || busy} onClick={undo}>
          <Undo2 size={22} />
        </Button>
      </header>

      {session && !item ? (
        <div className={styles.done}>
          <span className={styles.doneMark}>✓</span>
          <h2 className={styles.doneTitle}>{answered > 0 ? 'Well done' : 'Nothing due'}</h2>
          <p className={styles.doneText}>
            {answered > 0 ? `You studied ${plural(answered, 'card')}.` : 'There are no cards to study in this deck today.'}
            {session.nextLearningAt && ` More come back at ${new Date(session.nextLearningAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.`}
          </p>
          <Button className={styles.wide} onClick={onClose}>
            Done
          </Button>
        </div>
      ) : (
        session &&
        item && (
          <>
            <div ref={scroller} className={styles.cardArea} onClick={() => !revealed && setRevealed(true)}>
              <article className={`card-face ${styles.card}`}>
                {(!revealed || session.showQuestionWithAnswer) && <CardContent key={`q${item.card.id}`} content={question!} side="front" cardId={item.card.id} />}
                {revealed && (
                  <>
                    {session.showQuestionWithAnswer && <hr className={styles.divider} />}
                    <CardContent key={`a${item.card.id}`} content={answer!} side="back" cardId={item.card.id} />
                  </>
                )}
              </article>
            </div>
            <footer className={styles.actions}>
              {revealed ? (
                <div className={styles.ratings}>
                  {RATINGS.map(({ rating, label, className }, i) => (
                    <button key={rating} type="button" className={`${styles.rating} ${className}`} disabled={busy} onClick={() => rate(rating)}>
                      <span className={styles.ratingLabel}>{label}</span>
                      <span className={styles.ratingInterval}>{item.intervals[i]}</span>
                    </button>
                  ))}
                </div>
              ) : (
                <Button className={styles.wide} onClick={() => setRevealed(true)}>
                  Show answer
                </Button>
              )}
            </footer>
          </>
        )
      )}
    </div>
  )
}
