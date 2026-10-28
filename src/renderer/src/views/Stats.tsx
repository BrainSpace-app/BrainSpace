import { useEffect, useState } from 'react'
import type { DeckInfo, Stats as StatsData } from '../../../shared/api'
import { errorMessage, type Notify } from '../util'

export function Stats({ decks, notify }: { decks: DeckInfo[]; notify: Notify }) {
  const [deckId, setDeckId] = useState<number | null>(null)
  const [stats, setStats] = useState<StatsData | null>(null)

  useEffect(() => {
    window.api
      .stats(deckId)
      .then(setStats)
      .catch((e) => notify(errorMessage(e), 'error'))
  }, [deckId, notify])

  return (
    <div className="page">
      <header className="page-header">
        <h1>Statistics</h1>
        <select value={deckId ?? ''} onChange={(e) => setDeckId(e.target.value ? Number(e.target.value) : null)}>
          <option value="">All decks</option>
          {decks.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>
      </header>

      {stats && (
        <>
          <div className="tiles">
            <Tile label="Cards" value={stats.total} />
            <Tile label="New" value={stats.newCards} tone="new" />
            <Tile label="Learning" value={stats.learning} tone="learning" />
            <Tile label="Young" value={stats.young} tone="review" />
            <Tile label="Mature" value={stats.mature} tone="review" hint="interval of 21 days or more" />
            <Tile label="Suspended" value={stats.suspended} />
            <Tile label="Reviewed today" value={stats.reviewsToday} />
            <Tile
              label="Retention (30 days)"
              value={stats.retention === null ? '–' : `${Math.round(stats.retention * 100)}%`}
              hint="review cards answered without Again"
            />
          </div>

          <section className="panel">
            <h2>Reviews, last 30 days</h2>
            <Chart
              bars={stats.history.map((d) => ({
                label: d.day,
                parts: [
                  { value: d.correct, tone: 'good' },
                  { value: d.count - d.correct, tone: 'again' }
                ]
              }))}
              legend={[
                ['good', 'Remembered'],
                ['again', 'Again']
              ]}
            />
          </section>

          <section className="panel">
            <h2>Due in the next 30 days</h2>
            <Chart
              bars={stats.forecast.map((n, i) => ({
                label: i === 0 ? 'Today (incl. overdue)' : `In ${i} day${i === 1 ? '' : 's'}`,
                parts: [{ value: n, tone: 'review' }]
              }))}
            />
          </section>
        </>
      )}
    </div>
  )
}

function Tile({
  label,
  value,
  tone,
  hint
}: {
  label: string
  value: number | string
  tone?: string
  hint?: string
}) {
  return (
    <div className="tile" title={hint}>
      <div className={`tile-value ${tone ?? ''}`}>{value}</div>
      <div className="tile-label">{label}</div>
    </div>
  )
}

interface Bar {
  label: string
  parts: { value: number; tone: string }[]
}

function Chart({ bars, legend }: { bars: Bar[]; legend?: [string, string][] }) {
  const max = Math.max(...bars.map((b) => b.parts.reduce((sum, p) => sum + p.value, 0)), 1)
  return (
    <div>
      <div className="chart" role="img">
        {bars.map((bar) => {
          const total = bar.parts.reduce((sum, p) => sum + p.value, 0)
          return (
            <div key={bar.label} className="bar" title={`${bar.label}: ${total}`}>
              <div className="bar-stack" style={{ height: `${(total / max) * 100}%` }}>
                {bar.parts.map(
                  (p, i) =>
                    p.value > 0 && <div key={i} className={`seg ${p.tone}`} style={{ flexGrow: p.value }} />
                )}
              </div>
            </div>
          )
        })}
      </div>
      <div className="chart-axis muted small">
        <span>{bars[0].label.startsWith('Today') ? 'Today' : bars[0].label}</span>
        <span>max {max}</span>
        <span>{bars[0].label.startsWith('Today') ? 'In 29 days' : 'Today'}</span>
      </div>
      {legend && (
        <div className="legend muted small">
          {legend.map(([tone, text]) => (
            <span key={tone}>
              <i className={`dot ${tone}`} /> {text}
            </span>
          ))}
        </div>
      )}
    </div>
  )
}
