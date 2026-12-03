import { FileText } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button } from '@/components/shadcn/button'
import type { DeckInfo, Heatmap } from '../../../src/shared/api'
import type { PluginHost, PluginUiApi } from '../../../src/shared/pluginUi'
import { duration, totalMs, type Days } from './log'
import styles from './StudyTime.module.css'

const RECENT = 14

const dayKey = (date: Date): string =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`

/** The last `count` days up to today, oldest first. */
export function lastDays(count: number, today = new Date()): string[] {
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - (count - 1 - i))
    return dayKey(d)
  })
}

export function labelOf(decks: readonly DeckInfo[], deckIds: readonly number[] | null): string {
  if (!deckIds) return 'All decks'
  const folders = new Set(decks.filter((d) => deckIds.includes(d.id)).map((d) => d.folderPath?.split('/')[0] ?? ''))
  const [only] = folders
  return folders.size === 1 && only ? only : `${deckIds.length} decks`
}

export function StudyTime({
  api,
  host,
  deckIds,
  heatmap
}: {
  api: PluginUiApi
  host: PluginHost
  deckIds: readonly number[] | null
  heatmap: Readonly<Heatmap> | null
}) {
  const [saved, setSaved] = useState<{ days: Days } | null>(null)
  const scope = deckIds ? `decks:${[...deckIds].sort((a, b) => a - b).join(',')}` : 'all'
  const label = labelOf(host.decks, deckIds)

  useEffect(() => {
    if (!heatmap) return
    const days = heatmap.days.map((d) => ({ day: d.day, count: d.count, ms: d.ms ?? 0 }))
    void api.call<{ days: Days }>('save', scope, label, days).then(setSaved, () => setSaved(null))
  }, [api, heatmap, scope, label])

  const days = saved?.days ?? {}
  const recent = lastDays(RECENT).map((day) => ({ day, ms: days[day]?.[1] ?? 0 }))
  const week = recent.slice(-7).reduce((sum, d) => sum + d.ms, 0)
  const longest = Math.max(1, ...recent.map((d) => d.ms))

  const saveNote = (): void =>
    void api.call<string>('saveNote').then(
      (path) => host.notify(`Saved the times in the note ${path}`),
      () => host.notify('The times could not be saved as a note', 'error')
    )

  if (!saved) return <p className="muted small">Loading the times…</p>
  return (
    <div className={styles.block}>
      <dl className={styles.numbers}>
        <div>
          <dt>Today</dt>
          <dd>{duration(recent[recent.length - 1].ms)}</dd>
        </div>
        <div>
          <dt>Last 7 days</dt>
          <dd>{duration(week)}</dd>
        </div>
        <div>
          <dt>Saved in total</dt>
          <dd>{duration(totalMs(days))}</dd>
        </div>
      </dl>
      <div className={styles.bars} role="img" aria-label={`Time answering cards on each of the last ${RECENT} days`}>
        {recent.map(({ day, ms }) => (
          <span key={day} className={styles.bar} title={`${day}: ${duration(ms)}`} style={{ height: `${Math.max(ms > 0 ? 6 : 2, (ms / longest) * 100)}%` }} />
        ))}
      </div>
      <Button variant="outline" size="sm" onClick={saveNote} title="Writes the saved times of every space into the note “Study time”">
        <FileText /> Save as note
      </Button>
    </div>
  )
}
