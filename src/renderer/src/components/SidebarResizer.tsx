import { useRef } from 'react'
import { SIDEBAR_MAX, SIDEBAR_MIN, SIDEBAR_PRESETS } from '../appearance'

/**
 * The sidebar's edge: drag it to change the width, double-click to reset it.
 * While dragging only the CSS variable changes; the width is saved on release.
 */
export function SidebarResizer({ side, onResize }: { side: 'left' | 'right'; onResize: (width: number) => void }) {
  const width = useRef<number | null>(null)
  const clamp = (w: number): number => Math.round(Math.min(Math.max(w, SIDEBAR_MIN), SIDEBAR_MAX))
  return (
    <div
      className="sidebar-resizer"
      role="separator"
      aria-orientation="vertical"
      title="Drag to resize, double-click to reset"
      onPointerDown={(e) => {
        e.preventDefault()
        e.currentTarget.setPointerCapture(e.pointerId)
        document.documentElement.classList.add('resizing')
      }}
      onPointerMove={(e) => {
        if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
        width.current = clamp(side === 'left' ? e.clientX : window.innerWidth - e.clientX)
        document.documentElement.style.setProperty('--sidebar-w', `${width.current}px`)
      }}
      onPointerUp={(e) => {
        e.currentTarget.releasePointerCapture(e.pointerId)
        document.documentElement.classList.remove('resizing')
        if (width.current !== null) onResize(width.current)
        width.current = null
      }}
      onDoubleClick={() => onResize(SIDEBAR_PRESETS.normal)}
    />
  )
}
