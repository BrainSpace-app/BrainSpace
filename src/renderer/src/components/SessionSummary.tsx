import { CheckIcon, ClockIcon, PartyPopper } from 'lucide-react'
import type { Rating } from '../../../shared/scheduler'
import styles from '../css/SessionSummary.module.css'
import { formatIn, plural } from '../util'
import { Button } from './shadcn/button'
import { formatElapsed } from './StudyTimer'

const RATINGS: { rating: Rating; label: string; className: string }[] = [
  { rating: 1, label: 'Again', className: styles.again },
  { rating: 2, label: 'Hard', className: styles.hard },
  { rating: 3, label: 'Good', className: styles.good },
  { rating: 4, label: 'Easy', className: styles.easy }
]

export function rememberedShare(ratings: readonly Rating[]): number {
  if (ratings.length === 0) return 0
  return ratings.filter((r) => r !== 1).length / ratings.length
}

function cheer(share: number): string {
  if (share >= 0.9) return 'Brilliant memory today.'
  if (share >= 0.75) return 'Solid session. Keep it going tomorrow.'
  return 'Tough cards today. They come back sooner, and that is how they stick.'
}

/** What a study session ends on: what was done, or why there is nothing to do. */
export function SessionSummary({
  ratings,
  elapsedMs,
  nextLearningAt,
  cardsLeft = 0,
  scope,
  onDone
}: {
  ratings: readonly Rating[]
  elapsedMs: number
  nextLearningAt: number | null
  cardsLeft?: number
  /** what was studied, as the learner calls it: "this deck", "these decks" */
  scope: string
  onDone: () => void
}) {
  const answered = ratings.length
  const share = rememberedShare(ratings)
  const waiting = nextLearningAt !== null
  const endedEarly = cardsLeft > 0
  const complete = answered > 0 && !waiting && !endedEarly
  const title = waiting ? 'Short break' : endedEarly ? 'Session ended' : complete ? 'Session complete!' : 'Nothing to study right now'
  const Icon = waiting ? ClockIcon : complete ? PartyPopper : CheckIcon
  return (
    <section className={styles.summary} aria-live="polite">
      <div className={`${styles.icon} ${complete ? styles.celebrate : ''}`}>
        <Icon size={30} aria-hidden="true" />
      </div>
      <h2 className={styles.title}>{title}</h2>
      <p className={styles.lead}>
        {waiting
          ? `The next card in ${scope} is due in ${formatIn(nextLearningAt - Date.now())}.`
          : endedEarly
            ? `${plural(cardsLeft, 'card')} left to study in ${scope}.`
            : complete
              ? cheer(share)
              : `No cards in ${scope} are available to study right now.`}
      </p>
      {answered > 0 && (
        <>
          <dl className={styles.stats}>
            <div>
              <dt>Answers</dt>
              <dd>{answered}</dd>
            </div>
            <div>
              <dt>Time</dt>
              <dd>{formatElapsed(elapsedMs)}</dd>
            </div>
            <div>
              <dt>Remembered</dt>
              <dd>{Math.round(share * 100)} %</dd>
            </div>
          </dl>
          <div className={styles.breakdown} role="img" aria-label={RATINGS.map(({ rating, label }) => `${label} ${ratings.filter((r) => r === rating).length}`).join(', ')}>
            {RATINGS.map(({ rating, className }) => {
              const count = ratings.filter((r) => r === rating).length
              return count > 0 ? <span key={rating} className={className} style={{ flexGrow: count }} /> : null
            })}
          </div>
          <ul className={styles.legend} aria-hidden="true">
            {RATINGS.map(({ rating, label, className }) => (
              <li key={rating}>
                <i className={className} />
                {label} {ratings.filter((r) => r === rating).length}
              </li>
            ))}
          </ul>
        </>
      )}
      <Button className={styles.done} onClick={onDone}>
        {waiting ? 'Finish for now' : 'Done'}
      </Button>
    </section>
  )
}
