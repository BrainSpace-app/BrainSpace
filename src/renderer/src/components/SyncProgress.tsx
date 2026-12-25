import { useState } from 'react'
import type { SyncProgress } from '../../../shared/spaceActivity'
import styles from '../css/SyncProgress.module.css'
import { fraction, movement, shortTimeLeft, timeLeft } from '../syncProgress'

export function SyncRing({ progress }: { progress: SyncProgress }) {
  const now = fraction(progress)
  const [furthest, setFurthest] = useState(now)
  if (now > furthest) setFurthest(now)
  return <span className={styles.ring} aria-hidden="true" data-progress={Math.round(Math.max(now, furthest) * 100)} style={{ backgroundImage: `conic-gradient(currentColor ${Math.max(now, furthest) * 100}%, transparent 0)` }} />
}

export function SyncTimeLeft({ progress }: { progress: SyncProgress }) {
  const { remainingMs } = progress
  return (
    <>
      {remainingMs === null ? (
        <span aria-hidden="true">…</span>
      ) : (
        <>
          <span className={styles.long}> · {timeLeft(remainingMs)}</span>
          <span className={styles.short} aria-hidden="true">
            {shortTimeLeft(remainingMs)}
          </span>
        </>
      )}
      <span className={styles.spoken}>, {movement(progress)}</span>
    </>
  )
}

export function SyncDetails({ progress }: { progress: SyncProgress }) {
  const { remainingMs } = progress
  return (
    <span className={styles.details}>
      <SyncRing progress={progress} />
      <span className={styles.lines}>
        <span>{remainingMs === null ? 'Syncing…' : `Syncing · ${timeLeft(remainingMs)}`}</span>
        <span className={styles.amount}>{movement(progress)}</span>
      </span>
    </span>
  )
}

export function SyncMovement({ progress }: { progress: SyncProgress }) {
  return movement(progress)
}
