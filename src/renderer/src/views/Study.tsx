import { CardContent } from '../components/CardContent'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { StudySession } from '../../../shared/api'
import type { Rating } from '../../../shared/scheduler'
import { CountChips } from '../components/CountChips'
import { changeCards } from '../data'
import { errorMessage, formatIn, type Notify } from '../util'

const BUTTONS: { rating: Rating; label: string }[] = [
  { rating: 1, label: 'Again' },
  { rating: 2, label: 'Hard' },
  { rating: 3, label: 'Good' },
  { rating: 4, label: 'Easy' }
]

export function Study({
  deckId,
  deckName,
  onDone,
  onChanged,
  notify
}: {
  deckId: number
  deckName: string
  onDone: () => void
  /** Called after cards were answered so deck counts can be refreshed. */
  onChanged: () => void
  notify: Notify
}) {
  const [session, setSession] = useState<StudySession | null>(null)
  const [revealed, setRevealed] = useState(false)
  const busy = useRef(false)
  const peak = useRef(0)

  const load = useCallback(async () => {
    setSession(await window.api.study(deckId))
    setRevealed(false)
  }, [deckId])

  useEffect(() => {
    load().catch((e) => notify(errorMessage(e), 'error'))
  }, [load, notify])

  // a learning card becomes due within minutes: check again while waiting
  const waiting = session !== null && session.item === null && session.nextLearningAt !== null
  useEffect(() => {
    if (!waiting) return
    const timer = setInterval(() => load(), 5_000)
    return () => clearInterval(timer)
  }, [waiting, load])

  const act = useCallback(
    async (fn: () => Promise<void>) => {
      if (busy.current) return
      busy.current = true
      try {
        await fn()
        await load()
        onChanged()
      } catch (e) {
        notify(errorMessage(e), 'error')
      } finally {
        busy.current = false
      }
    },
    [load, notify, onChanged]
  )

  const item = session?.item ?? null
  // answer time, from showing the question to answering
  const shownAt = useRef(Date.now())
  useEffect(() => {
    shownAt.current = Date.now()
  }, [item?.card.id])
  const answer = (rating: Rating): void => {
    if (item) act(() => window.api.answer(item.card.id, rating, Date.now() - shownAt.current))
  }
  const undo = (): void => {
    act(async () => {
      if (!(await window.api.undo())) notify('Nothing to undo')
    })
  }
  const suspend = (): void => {
    if (!item) return
    act(() =>
      changeCards(() => window.api.setSuspended([item.card.id], true), 'Card suspended', notify, async () => {
        await load()
        onChanged()
      })
    )
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const tag = (e.target as HTMLElement).tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
      if (e.key === 'Escape') return onDone()
      if (e.key === 'z' || e.key === 'u') return undo()
      if (!item) return
      if (!revealed && (e.key === ' ' || e.key === 'Enter')) {
        e.preventDefault()
        setRevealed(true)
      } else if (revealed && ['1', '2', '3', '4'].includes(e.key)) answer(Number(e.key) as Rating)
      else if (revealed && (e.key === ' ' || e.key === 'Enter')) answer(3)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  if (!session) return <div className="page" />

  const { counts } = session
  const left = counts.new + counts.learning + counts.review
  peak.current = Math.max(peak.current, left)
  const progress = peak.current === 0 ? 1 : 1 - left / peak.current
  return (
    <div className="page study">
      <header className="study-header">
        <div>
          <h1>{deckName}</h1>
          <CountChips counts={counts} active={item?.queue} />
        </div>
        <div className="row-actions">
          <button onClick={undo} title="Undo last answer (Z)">Undo</button>
          {item && (
            <button onClick={suspend} title="Stop showing this card">
              Suspend
            </button>
          )}
          <button onClick={onDone} title="Stop studying and go back to the deck (Esc)">
            End
          </button>
        </div>
      </header>

      <div className="progress" role="progressbar" aria-valuenow={Math.round(progress * 100)}>
        <div style={{ width: `${progress * 100}%` }} />
      </div>

      {item ? (
        <>
          <div className="flashcard">
            {/* with "only the answer", the question goes away once the answer shows */}
            {(!revealed || session.showQuestionWithAnswer) && (
              <>
                <span className="side-label">Question</span>
                <CardContent content={item.card.front} side="front" />
              </>
            )}
            {revealed && (
              <div className="reveal">
                {session.showQuestionWithAnswer && <hr />}
                <span className="side-label">Answer</span>
                <CardContent content={item.card.back} side="back" />
              </div>
            )}
          </div>
          {revealed ? (
            <div className="answer-buttons">
              {BUTTONS.map(({ rating, label }) => (
                <button key={rating} className={`answer r${rating}`} onClick={() => answer(rating)}>
                  <small>{item.intervals[rating - 1]}</small>
                  <span>{label}</span>
                  <kbd>{rating}</kbd>
                </button>
              ))}
            </div>
          ) : (
            <div className="answer-buttons">
              <button className="primary big" onClick={() => setRevealed(true)}>
                Show answer <kbd>space</kbd>
              </button>
            </div>
          )}
        </>
      ) : (
        <div className="panel done">
          <div className="done-icon">
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              {session.nextLearningAt ? (
                <>
                  <circle cx="12" cy="12" r="9" />
                  <path d="M12 7v5l3 2" />
                </>
              ) : (
                <path d="m5 12.5 4.5 4.5L19 7.5" />
              )}
            </svg>
          </div>
          <h2>{session.nextLearningAt ? 'Waiting for the next card' : 'All done for today'}</h2>
          {session.nextLearningAt ? (
            <p className="muted">Next card is due in {formatIn(session.nextLearningAt - Date.now())}.</p>
          ) : (
            <p className="muted">Nothing left to study in this deck. Come back tomorrow.</p>
          )}
          <button className="primary" onClick={onDone}>
            Back to deck
          </button>
        </div>
      )}
    </div>
  )
}
