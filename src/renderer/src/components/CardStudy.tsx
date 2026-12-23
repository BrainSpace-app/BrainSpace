import { useEffect, useRef, useState, type MouseEvent } from 'react'
import type { CardRecord } from '../../../shared/api'
import type { Rating } from '../../../shared/scheduler'
import styles from '../css/CardStudy.module.css'
import { topDialog } from '../dialogLayers'
import { useLoad } from '../hooks'
import { errorMessage, plural, type Notify } from '../util'
import { CardContent } from './CardContent'
import { Modal } from './Modal'

/** Explore: look at cards without recording anything. Practice: answer them, which schedules them as studying does. */
export type StudyMode = 'explore' | 'practice'

const BUTTONS: { rating: Rating; label: string }[] = [
  { rating: 1, label: 'Again' },
  { rating: 2, label: 'Hard' },
  { rating: 3, label: 'Good' },
  { rating: 4, label: 'Easy' }
]

/**
 * Goes through cards from the card graph like a study session: the question first, the answer on request, then the
 * next card of the same topic. In explore mode nothing is recorded; in practice mode each card is answered with
 * Again, Hard, Good or Easy, which schedules it as studying does, also when it was not due yet.
 */
export function CardStudy({
  ids,
  mode,
  onEdit,
  onAnswered,
  onClose,
  notify
}: {
  /** The cards to go through, the chosen one first. */
  ids: readonly number[]
  mode: StudyMode
  onEdit: (card: CardRecord) => void
  /** After a card was answered in practice mode, e.g. to update the due counts. */
  onAnswered: () => void
  onClose: () => void
  notify: Notify
}) {
  const [at, setAt] = useState(0)
  const [revealed, setRevealed] = useState(false)
  const [answered, setAnswered] = useState(0)
  const [busy, setBusy] = useState(false)
  const practice = mode === 'practice'
  const loaded = useLoad(
    async () => ({ card: await window.api.getCard(ids[at]), intervals: practice ? await window.api.cardIntervals(ids[at]) : null }),
    [ids, at, practice],
    notify
  )
  // until the next card has arrived, show none rather than the previous one
  const current = loaded?.card.id === ids[at] ? loaded : null
  const card = current?.card ?? null
  const shownAt = useRef(Date.now())
  const foot = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (card) shownAt.current = Date.now()
  }, [card])

  const go = (step: number): void => {
    setAt((a) => (a + step + ids.length) % ids.length)
    setRevealed(false)
  }

  const answer = async (rating: Rating): Promise<void> => {
    if (!card || busy) return
    setBusy(true)
    try {
      const { leech, suspended } = await window.api.answer(card.id, rating, Date.now() - shownAt.current)
      if (leech) notify(suspended ? 'This card is a leech and was suspended' : 'This card is a leech', 'error')
      onAnswered()
      const done = answered + 1
      setAnswered(done)
      // once every card of the topic was answered, the round is over
      if (done >= ids.length) {
        notify(`Practised ${plural(done, 'card')}`)
        onClose()
      } else go(1)
    } catch (e) {
      notify(errorMessage(e), 'error')
    } finally {
      setBusy(false)
    }
  }

  // read keys before anything else does: the modal keeps key presses inside it from reaching the window
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.target instanceof HTMLElement && e.target.closest('input, textarea, [contenteditable="true"]')) return
      if (!topDialog()?.contains(foot.current)) return
      if ((e.key === ' ' || e.key === 'Enter') && e.target instanceof Element && e.target.closest('button, a[href]')) return
      if (practice && revealed && ['1', '2', '3', '4'].includes(e.key)) {
        e.preventDefault()
        void answer(Number(e.key) as Rating)
      } else if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault()
        if (!revealed) setRevealed(true)
        else if (practice) void answer(3)
        else if (ids.length > 1) go(1)
      } else if (!practice && e.key === 'ArrowRight' && ids.length > 1) go(1)
      else if (!practice && e.key === 'ArrowLeft' && ids.length > 1) go(-1)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  })

  /** Runs a button's action and gives up its focus, so that space and Escape act on the card view, not the button. */
  const press = (action: () => void) => (e: MouseEvent<HTMLButtonElement>): void => {
    e.currentTarget.blur()
    action()
  }

  const position = ids.length > 1 ? `${at + 1} of ${ids.length} in this topic` : 'Like no other card'
  return (
    <Modal
      title={card?.deckName ?? 'Card'}
      onClose={onClose}
      wide
      actions={card && <button onClick={press(() => onEdit(card))}>Edit</button>}
      footer={
        <div ref={foot} className={styles.foot}>
          <span className={styles.position}>{position}</span>
          {practice && revealed && current?.intervals ? (
            <div className="answer-buttons">
              {BUTTONS.map(({ rating, label }) => (
                <button key={rating} className={`answer r${rating}`} disabled={busy} onClick={press(() => void answer(rating))}>
                  <small>{current.intervals![rating - 1]}</small>
                  <span>{label}</span>
                  <kbd>{rating}</kbd>
                </button>
              ))}
            </div>
          ) : (
            <div className={styles.buttons}>
              {!practice && ids.length > 1 && <button onClick={press(() => go(-1))}>Previous</button>}
              {revealed ? (
                !practice &&
                ids.length > 1 && (
                  <button className="primary" onClick={press(() => go(1))}>
                    Next <kbd>space</kbd>
                  </button>
                )
              ) : (
                <button className="primary" autoFocus onClick={press(() => setRevealed(true))}>
                  Show answer <kbd>space</kbd>
                </button>
              )}
            </div>
          )}
        </div>
      }
    >
      {card && (
        <div className={`flashcard ${styles.card}`}>
          <CardContent content={card.front} side="front" cardId={card.id} />
          {revealed && (
            <div className="reveal">
              <hr />
              <CardContent content={card.back} side="back" cardId={card.id} />
            </div>
          )}
        </div>
      )}
      <p className={styles.note}>
        {practice
          ? 'Practice: your answers count and set when each card is due next, even if it was not due yet.'
          : 'Explore: nothing is recorded, so the cards stay due as they were.'}
      </p>
    </Modal>
  )
}
