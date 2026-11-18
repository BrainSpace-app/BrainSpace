import { useId } from 'react'
import styles from '../css/BrainLoader.module.css'
import { BRAIN_PARTS, BRAIN_PATHS, BRAIN_VIEW_BOX } from '../graph/brainOutline'

/** In the outline's units, in the order they light up. */
const SPARKS: readonly [number, number][] = [
  [24, 30],
  [44, 18],
  [62, 34],
  [82, 36],
  [48, 52],
  [34, 42]
]

/** `share` (0 to 1), when known, fills the brain that far from the front; `small` fits it beside a line of text. */
export function BrainLoader({ text, share, small }: { text: string; share?: number; small?: boolean }) {
  const clip = useId()
  const done = share === undefined ? 0 : Math.min(1, Math.max(0, share))
  return (
    <div className={small ? styles.small : styles.loader} role="status">
      <svg className={styles.brain} viewBox={BRAIN_VIEW_BOX} aria-hidden="true">
        <clipPath id={clip}>
          <rect x="0" y="0" width={100 * done} height="100" />
        </clipPath>
        {BRAIN_PARTS.map((part) => (
          <path key={part} className={styles.tissue} d={BRAIN_PATHS[part]} />
        ))}
        {share !== undefined && (
          <g clipPath={`url(#${clip})`}>
            {BRAIN_PARTS.map((part) => (
              <path key={part} className={styles.done} d={BRAIN_PATHS[part]} />
            ))}
          </g>
        )}
        {BRAIN_PARTS.map((part) => (
          <path key={part} className={styles.outline} d={BRAIN_PATHS[part]} pathLength={1} />
        ))}
        {SPARKS.map(([x, y], i) => (
          <circle key={i} className={styles.spark} cx={x} cy={y} r="1.7" style={{ animationDelay: `${(i * 0.27).toFixed(2)}s` }} />
        ))}
      </svg>
      <span>{text}</span>
    </div>
  )
}
