import type { Counts } from '../../../shared/api'

/** New / learning / due numbers with labels, so the colors are not a guessing game. */
export function CountChips({ counts }: { counts: Counts }) {
  return (
    <div className="counts">
      <div className="count new" title="New cards left today">
        <b>{counts.new}</b>
        <span>New</span>
      </div>
      <div className="count learning" title="Cards in learning">
        <b>{counts.learning}</b>
        <span>Learning</span>
      </div>
      <div className="count review" title="Reviews due">
        <b>{counts.review}</b>
        <span>Due</span>
      </div>
    </div>
  )
}
