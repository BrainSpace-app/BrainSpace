import { Timer } from 'lucide-react'
import { useEffect, useState } from 'react'
import styles from '../css/StudyTimer.module.css'

export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = String(total % 60).padStart(2, '0')
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}` : `${minutes}:${seconds}`
}

/** The time studied, from `startedAt`; it stands still at `stoppedAt`, while the session's summary shows. */
export function StudyTimer({ startedAt, stoppedAt }: { startedAt: number; stoppedAt: number | null }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (stoppedAt !== null) return
    const tick = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(tick)
  }, [stoppedAt])
  const label = 'Time studied in this session'
  return (
    <span className={styles.timer} role="timer" title={label} aria-label={label}>
      <Timer size={14} aria-hidden="true" />
      {formatElapsed((stoppedAt ?? now) - startedAt)}
    </span>
  )
}
