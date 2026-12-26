import type { SyncProgress } from '../../shared/spaceActivity'
import { formatSize } from './components/DeckFileDialogs'
import { formatIn } from './util'

const MINUTE = 60_000

export const timeLeft = (ms: number): string => (ms < MINUTE ? 'less than a minute left' : `about ${formatIn(ms)} left`)

export const shortTimeLeft = (ms: number): string => (ms < MINUTE ? '< 1 min' : formatIn(ms))

export const transferred = ({ done, total }: Pick<SyncProgress, 'done' | 'total'>): string => `${formatSize(done)} of ${formatSize(total)}`

export const movement = (progress: SyncProgress): string => `${progress.phase === 'downloading' ? 'Downloading' : 'Uploading'} ${transferred(progress)}`

export const progressText = (progress: SyncProgress): string => [transferred(progress), progress.remainingMs !== null && timeLeft(progress.remainingMs)].filter(Boolean).join(', ')

export const fraction = ({ done, total }: SyncProgress): number => (total > 0 ? Math.min(1, Math.max(0, done / total)) : 0)
