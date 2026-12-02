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

export function StudyTimer() {
  const [startedAt] = useState(Date.now)
  const [now, setNow] = useState(startedAt)
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(tick)
  }, [])
  const label = 'Time studied in this session'
  return (
    <span className={styles.timer} role="timer" title={label} aria-label={label}>
      <Timer size={14} aria-hidden="true" />
      {formatElapsed(now - startedAt)}
    </span>
  )
}
