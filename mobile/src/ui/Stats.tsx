import { useEffect, useState } from 'react'
import type { DeckInfo, Heatmap, Stats as StatsData } from '../../../src/shared/api'
import { errorMessage, plural, type Notify } from '../../../src/renderer/src/util'
import { Group, Page } from './parts'
import styles from './css/Stats.module.css'

const FORECAST_DAYS = 14

const minutes = (ms: number): string => (ms < 60_000 ? `${Math.round(ms / 1000)} s` : `${Math.round(ms / 60_000)} min`)

const dayLabel = (offset: number): string =>
  offset === 0 ? 'Today' : offset === 1 ? 'Tomorrow' : new Date(Date.now() + offset * 86_400_000).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'short' })

/** The Statistics tab: the streak, today's work, how well cards are remembered, and what comes due in the next two weeks. */
export function Stats({ decks, notify }: { decks: DeckInfo[] | null; notify: Notify }) {
  const [stats, setStats] = useState<StatsData | null>(null)
  const [heatmap, setHeatmap] = useState<Heatmap | null>(null)
  const [day, setDay] = useState(0)

  useEffect(() => {
    Promise.all([window.api.stats(null), window.api.heatmap(null)])
      .then(([s, h]) => {
        setStats(s)
        setHeatmap(h)
      })
      .catch((e: unknown) => notify(errorMessage(e), 'error'))
  }, [decks, notify])

  if (!stats || !heatmap) return <Page title="Statistics">{null}</Page>

  const stages = [
    { label: 'New', value: stats.newCards, className: styles.new },
    { label: 'Learning', value: stats.learning, className: styles.learning },
    { label: 'Young', value: stats.young, className: styles.young },
    { label: 'Mature', value: stats.mature, className: styles.mature }
  ]
  const studied = stages.reduce((n, s) => n + s.value, 0)
  const forecast = stats.forecast.slice(0, FORECAST_DAYS)
  const most = Math.max(1, ...forecast)

  return (
    <Page title="Statistics">
      <div className={styles.tiles}>
        <div className={styles.tile}>
          <span className={styles.value}>{heatmap.currentStreak}</span>
          <span className={styles.caption}>{heatmap.currentStreak === 1 ? 'day in a row' : 'days in a row'}</span>
        </div>
        <div className={styles.tile}>
          <span className={styles.value}>{heatmap.today.count}</span>
          <span className={styles.caption}>{heatmap.today.count > 0 ? `answers today · ${minutes(heatmap.today.ms)}` : 'answers today'}</span>
        </div>
        <div className={styles.tile}>
          <span className={styles.value}>{stats.retention === null ? '–' : `${Math.round(stats.retention * 100)}%`}</span>
          <span className={styles.caption}>remembered, last 30 days</span>
        </div>
        <div className={styles.tile}>
          <span className={styles.value}>{heatmap.longestStreak}</span>
          <span className={styles.caption}>longest streak</span>
        </div>
      </div>

      <Group heading="Your cards" note={`${plural(stats.total, 'card')}${stats.suspended > 0 ? `, ${stats.suspended} set aside` : ''}.`}>
        <div className={styles.panel}>
          {studied > 0 && (
            <div className={styles.stack} role="img" aria-label={stages.map((s) => `${s.value} ${s.label.toLowerCase()}`).join(', ')}>
              {stages.map((s) => s.value > 0 && <span key={s.label} className={s.className} style={{ flexGrow: s.value }} />)}
            </div>
          )}
          <ul className={styles.legend}>
            {stages.map((s) => (
              <li key={s.label}>
                <span className={`${styles.swatch} ${s.className}`} />
                <span className={styles.legendLabel}>{s.label}</span>
                <span className={styles.legendValue}>{s.value}</span>
              </li>
            ))}
          </ul>
        </div>
      </Group>

      <Group heading="Coming up" note="Reviews due each day. Tap a day to see it.">
        <div className={styles.panel}>
          <p className={styles.readout}>
            <span className={styles.readoutValue}>{plural(forecast[day] ?? 0, 'review')}</span> {day < 2 ? dayLabel(day).toLowerCase() : `on ${dayLabel(day)}`}
          </p>
          <div className={styles.bars}>
            {forecast.map((count, i) => (
              <button
                key={i}
                type="button"
                className={`${styles.barSlot} ${i === day ? styles.barSelected : ''}`}
                aria-label={`${dayLabel(i)}: ${plural(count, 'review')}`}
                aria-pressed={i === day}
                onClick={() => setDay(i)}
              >
                <span className={styles.bar} style={{ height: `${Math.max(count > 0 ? 4 : 0, (count / most) * 100)}%` }} />
              </button>
            ))}
          </div>
          <div className={styles.axis}>
            <span>Today</span>
            <span>in {FORECAST_DAYS - 1} days</span>
          </div>
        </div>
      </Group>
    </Page>
  )
}
