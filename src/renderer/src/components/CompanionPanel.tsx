import { useRef, useState, type ReactNode } from 'react'

const DEFAULT_WIDTH = 420
const MIN_WIDTH = 320
const MAX_WIDTH = 760
const clamp = (width: number) => Math.round(Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, width)))

export function CompanionPanel({ label = 'Panel', children }: { label?: string; children: ReactNode }) {
  const [width, setWidth] = useState(() => {
    try { const saved = Number(localStorage.getItem('brainspace.companionWidth')); return saved ? clamp(saved) : DEFAULT_WIDTH } catch { return DEFAULT_WIDTH }
  })
  const latest = useRef(width)
  const frame = useRef(0)
  const save = (value: number) => {
    try { localStorage.setItem('brainspace.companionWidth', String(value)) } catch { /* optional preference */ }
  }
  const resize = (next: number) => {
    const value = clamp(next)
    latest.current = value
    setWidth(value)
    save(value)
  }
  // while dragging: one update per frame, saved on release
  const drag = (next: number) => {
    latest.current = clamp(next)
    frame.current ||= requestAnimationFrame(() => {
      frame.current = 0
      setWidth(latest.current)
    })
  }
  return (
    <aside className="study-companion" aria-label={label} style={{ width, flexBasis: width }}>
      <div className="companion-resizer" role="separator" tabIndex={0} aria-label={`Resize ${label}`}
        aria-orientation="vertical" aria-valuemin={MIN_WIDTH} aria-valuemax={MAX_WIDTH} aria-valuenow={width}
        title="Drag to resize · double-click to reset"
        onPointerDown={(e) => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId) }}
        onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) drag(e.currentTarget.parentElement!.getBoundingClientRect().right - e.clientX) }}
        onPointerUp={(e) => {
          if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
          e.currentTarget.releasePointerCapture(e.pointerId)
          cancelAnimationFrame(frame.current)
          frame.current = 0
          resize(latest.current)
        }}
        onDoubleClick={() => resize(DEFAULT_WIDTH)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); resize(width + (e.key === 'ArrowLeft' ? 20 : -20)) }
          if (e.key === 'Home') { e.preventDefault(); resize(DEFAULT_WIDTH) }
        }} />
      {children}
    </aside>
  )
}
