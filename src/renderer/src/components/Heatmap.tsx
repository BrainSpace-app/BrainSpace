import { ChevronLeftIcon, ChevronRightIcon } from 'lucide-react'
import { useState } from 'react'
import type { GraphScope } from '../../../shared/api'
import { useLoad } from '../hooks'
import { plural, type Notify } from '../util'
import { IconButton } from './ui'

const DAY = 86_400_000
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

// one formatter for all cells: toLocaleDateString builds a new one per call, which made the grid slow to draw in WebKit
const dayLabel = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })

const pad = (n: number): string => String(n).padStart(2, '0')
const key = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

const showLatestWeeks = (grid: HTMLDivElement | null): void => {
  if (grid) grid.scrollLeft = grid.scrollWidth
}

function formatTime(ms: number): string {
  const s = Math.round(ms / 1000)
  if (s < 60) return `${s} s`
  if (s < 3600) return `${Math.round(s / 60)} min`
  return `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min`
}

/** A year of study days as a calendar grid (weeks are columns, Monday on top), like Anki's Review Heatmap. */
export function Heatmap({ deckId, version, notify }: { deckId: GraphScope; version: number; notify: Notify }) {
  // a list of decks is the same scope while it lists the same decks
  const scope = JSON.stringify(deckId)
  const data = useLoad(() => window.api.heatmap(JSON.parse(scope) as GraphScope), [scope, version], notify)
  const thisYear = new Date().getFullYear()
  const [year, setYear] = useState(thisYear)

  if (!data) return null

  const counts = new Map(data.days.map((d) => [d.day, d.count]))
  const firstYear = data.days.length ? Number(data.days[0].day.slice(0, 4)) : thisYear
  const today = key(new Date())
  // shade relative to the usual amount, so a light day still shows up
  const level = (n: number): number => {
    if (n === 0) return 0
    const avg = Math.max(data.dailyAverage, 1)
    return n < avg * 0.5 ? 1 : n < avg ? 2 : n < avg * 1.5 ? 3 : 4
  }

  // from the Monday on or before Jan 1 to the Sunday on or after Dec 31
  const start = new Date(year, 0, 1)
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7))
  const end = new Date(year, 11, 31)
  end.setDate(end.getDate() + ((7 - end.getDay()) % 7))
  const weeks: Date[][] = []
  for (let d = new Date(start); d <= end; d = new Date(d.getTime() + DAY + 3_600_000)) {
    d.setHours(0, 0, 0, 0) // stay on midnight across daylight saving changes
    if (weeks.length === 0 || weeks[weeks.length - 1].length === 7) weeks.push([])
    weeks[weeks.length - 1].push(d)
  }

  const { today: t } = data
  return (
    <div className="heatmap">
      <div className="heatmap-top">
        <p className="heatmap-today">
          Today: <b>{plural(t.count, 'card')}</b> in <b>{formatTime(t.ms)}</b>
          {t.count > 0 && <span className="muted"> ({Math.round(t.ms / t.count / 1000)} s per card)</span>}
        </p>
        <div className="heatmap-nav">
          <IconButton small icon={<ChevronLeftIcon size={18} />} title="Previous year" disabled={year <= firstYear} onClick={() => setYear(year - 1)} />
          <button className="year" title="Back to this year" onClick={() => setYear(thisYear)}>
            {year}
          </button>
          <IconButton small icon={<ChevronRightIcon size={18} />} title="Next year" disabled={year >= thisYear} onClick={() => setYear(year + 1)} />
        </div>
      </div>

      <div
        key={year}
        ref={year === thisYear ? showLatestWeeks : undefined}
        className="heatmap-grid"
        style={{ gridTemplateColumns: `auto repeat(${weeks.length}, minmax(0.6rem, 1fr))` }}
      >
        <span className="heatmap-weekday" />
        {weeks.map((week, i) => {
          const first = week.find((d) => d.getDate() === 1 && d.getFullYear() === year)
          return (
            <span key={i} className="heatmap-month">
              {first ? MONTHS[first.getMonth()] : ''}
            </span>
          )
        })}
        {[0, 1, 2, 3, 4, 5, 6].map((row) => (
          <Row key={row} row={row} weeks={weeks} year={year} today={today} counts={counts} level={level} />
        ))}
      </div>

      <div className="heatmap-stats">
        <span>
          Daily average <b>{plural(data.dailyAverage, 'card')}</b>
        </span>
        <span>
          Days learned <b>{Math.round(data.daysLearned * 100)}%</b>
        </span>
        <span>
          Longest streak <b>{plural(data.longestStreak, 'day')}</b>
        </span>
        <span>
          Current streak <b>{plural(data.currentStreak, 'day')}</b>
        </span>
      </div>
    </div>
  )
}

function Row({
  row,
  weeks,
  year,
  today,
  counts,
  level
}: {
  row: number
  weeks: Date[][]
  year: number
  today: string
  counts: Map<string, number>
  level: (n: number) => number
}) {
  return (
    <>
      <span className="heatmap-weekday">{row === 0 ? 'Mon' : row === 2 ? 'Wed' : row === 4 ? 'Fri' : ''}</span>
      {weeks.map((week, i) => {
        const day = week[row]
        if (!day || day.getFullYear() !== year) return <span key={i} />
        const k = key(day)
        const n = counts.get(k) ?? 0
        const label = dayLabel.format(day)
        return (
          <span
            key={i}
            className={`heatmap-cell l${level(n)} ${k === today ? 'today' : ''} ${k > today ? 'future' : ''}`}
            title={`${label}: ${plural(n, 'card')}`}
          />
        )
      })}
    </>
  )
}
