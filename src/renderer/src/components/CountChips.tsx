import type { Counts } from '../../../shared/api'
import { HelpLink } from './HelpLink'

const QUEUES: { key: keyof Counts; label: string; title: string }[] = [
  { key: 'new', label: 'New', title: 'New cards left today' },
  {
    key: 'learning',
    label: 'Learning',
    title: 'Cards in learning, due within 20 minutes. A card counts once until it passes its last learning step.'
  },
  { key: 'review', label: 'Reviews', title: 'Reviews left today' }
]

/**
 * New / learning / reviews numbers with labels, so the colors are not a guessing game.
 * `active` underlines the queue the current card comes from, as Anki does while studying.
 */
export function CountChips({ counts, active }: { counts: Counts; active?: keyof Counts }) {
  return (
    <div className="counts">
      {QUEUES.map(({ key, label, title }) => (
        <div key={key} className={`count ${key} ${active === key ? 'active' : ''}`} title={title}>
          <b>{counts[key]}</b>
          <span>{label}</span>
        </div>
      ))}
      <HelpLink to="studying#the-study-counts" label="What the counts mean" />
    </div>
  )
}

/** The same three numbers, small and without labels, for lists such as the deck tree. Zeros are greyed out. */
export function QueueCounts({ counts }: { counts: Counts }) {
  return (
    <span className="queue-counts">
      {QUEUES.map(({ key, title }) => (
        <span key={key} className={counts[key] ? key : 'zero'} title={title}>
          {counts[key]}
        </span>
      ))}
    </span>
  )
}

/** Column labels to put above a list of `QueueCounts`. */
export function QueueCountsHeader() {
  return (
    <span className="queue-counts head">
      {QUEUES.map(({ key, label, title }) => (
        <span key={key} className={key} title={title}>
          {label === 'Learning' ? 'Learn' : label}
        </span>
      ))}
    </span>
  )
}
