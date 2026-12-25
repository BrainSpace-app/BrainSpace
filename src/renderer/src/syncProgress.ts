import type { SyncProgress } from '../../shared/spaceActivity'

const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const KB = 1024
const MB = 1024 * KB
const GB = 1024 * MB

const plain = (value: number): string => (value < 10 ? value.toFixed(1) : String(Math.round(value)))

function minutes(ms: number): string {
  const exact = ms / MINUTE
  return `${exact < 10 ? Math.max(1, Math.round(exact)) : Math.round(exact / 5) * 5} min`
}

function amount(ms: number): string {
  if (ms < MINUTE) return '1 min'
  if (ms < 57.5 * MINUTE) return minutes(ms)
  const halves = Math.max(2, Math.round((ms / HOUR) * 2))
  const hours = Math.floor(halves / 2)
  return halves % 2 ? `${hours} h 30 min` : `${hours} h`
}

export function timeLeft(ms: number): string {
  return ms < MINUTE ? 'less than a minute left' : `about ${amount(ms)} left`
}

export const shortTimeLeft = (ms: number): string => (ms < MINUTE ? '< 1 min' : amount(ms))

export function transferred({ done, total }: Pick<SyncProgress, 'done' | 'total'>): string {
  const [unit, name] = total >= GB ? [GB, 'GB'] : total >= MB ? [MB, 'MB'] : [KB, 'KB']
  const show = (bytes: number): string => (total / unit < 10 ? plain(bytes / unit) : String(Math.floor(bytes / unit)))
  return `${show(done)} of ${name === 'KB' ? Math.max(1, Math.ceil(total / KB)) : plain(total / unit)} ${name}`
}

export const movement = (progress: SyncProgress): string => `${progress.phase === 'downloading' ? 'Downloading' : 'Uploading'} ${transferred(progress)}`

export const fraction = ({ done, total }: SyncProgress): number => (total > 0 ? Math.min(1, Math.max(0, done / total)) : 0)
