import type { CardProgress } from '../../../shared/api'

export function Tile({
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

export function Chart({ bars, legend }: { bars: Bar[]; legend?: [string, string][] }) {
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

/** One bar split into new / learning / young / mature cards. */
export function ProgressBar({ progress, legend }: { progress: CardProgress; legend?: boolean }) {
  const parts: [keyof CardProgress, string][] = [
    ['mature', 'Well known'],
    ['young', 'Familiar'],
    ['learning', 'Learning'],
    ['new', 'New']
  ]
  const total = parts.reduce((sum, [key]) => sum + progress[key], 0)
  return (
    <div className="progress-block">
      <div className="progress-stack" role="img" aria-label={`${knownShare(progress)}% known`}>
        {total > 0 &&
          parts.map(
            ([key, label]) =>
              progress[key] > 0 && (
                <div key={key} className={`seg ${key}`} style={{ flexGrow: progress[key] }} title={`${label}: ${progress[key]}`} />
              )
          )}
      </div>
      {legend && (
        <div className="legend muted small">
          {parts.map(([key, label]) => (
            <span key={key}>
              <i className={`dot ${key}`} /> {label} {progress[key]}
            </span>
          ))}
        </div>
      )}
    </div>
  )
}

/** Share of active cards that have been learned (young or mature), in percent. */
export function knownShare(p: CardProgress): number {
  const active = p.new + p.learning + p.young + p.mature
  return active === 0 ? 0 : Math.round(((p.young + p.mature) / active) * 100)
}
