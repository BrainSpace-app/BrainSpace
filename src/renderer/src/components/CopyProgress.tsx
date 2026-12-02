import { useRef, useState } from 'react'
import styles from '../css/CopyProgress.module.css'
import { Progress } from './shadcn/progress'
import { Spinner } from './shadcn/spinner'

export interface Copying {
  label: string
  done: number
  total: number
}

/** A bar redraws at most this often while files come in, so a folder of many small files does not stall the page. */
const REDRAW_MS = 100

/**
 * How far the copies into a space are. Several drops at once add up into one bar; it goes when the last one is
 * through.
 */
export function useCopyProgress() {
  const jobs = useRef<{ name: string; files: number; done: number }[]>([])
  const [shown, setShown] = useState<Copying | null>(null)
  const drawn = useRef(0)
  const show = (now = false): void => {
    if (!now && performance.now() - drawn.current < REDRAW_MS) return
    drawn.current = performance.now()
    const list = jobs.current
    setShown(
      list.length
        ? {
            label: list.length === 1 ? `“${list[0].name}”` : `${list.length} things`,
            done: list.reduce((n, j) => n + j.done, 0),
            total: list.reduce((n, j) => n + j.files, 0)
          }
        : null
    )
  }
  return {
    copying: shown,
    /** Starts showing a copy of `files` files; returns what counts them and ends it. */
    start: (name: string, files: number) => {
      const job = { name, files, done: 0 }
      jobs.current = [...jobs.current, job]
      show(true)
      return {
        step: (n: number): void => {
          job.done += n
          show()
        },
        end: (): void => {
          jobs.current = jobs.current.filter((j) => j !== job)
          show(true)
        }
      }
    }
  }
}

export function CopyProgress({ copying, into = 'the space' }: { copying: Copying; into?: string }) {
  const percent = copying.total ? Math.round((copying.done / copying.total) * 100) : 0
  return (
    <div className={styles.copy} role="status" aria-live="polite">
      <div className={styles.line}>
        <Spinner />
        <span className={styles.label}>Copying {copying.label} into {into}</span>
        <span className="muted small">{copying.total > 1 ? `${copying.done.toLocaleString()} of ${copying.total.toLocaleString()} files` : ''}</span>
      </div>
      <Progress value={percent} aria-label={`Copying ${copying.label}`} />
    </div>
  )
}
