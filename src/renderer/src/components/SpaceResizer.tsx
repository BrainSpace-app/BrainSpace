import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { COLUMNS } from '../../../shared/spaces'
import { readShownWidths, savedWidth, shownWidth, widthAt, widthForKey, type ResizeFrame } from '../../../shared/spaceWidths'
import styles from '../css/SpaceResizer.module.css'

interface Drag {
  pointer: number
  module: HTMLElement
  frame: ResizeFrame
  grabbedAt: number
  shown: readonly number[]
  width: number
  stop: () => void
}

const percent = (w: number): number => (w * 100) / COLUMNS

const shownWidths = (module: HTMLElement): readonly number[] => readShownWidths(getComputedStyle(module).getPropertyValue('--shown-widths'))

function measure(module: HTMLElement, grid: HTMLElement): ResizeFrame {
  const box = grid.getBoundingClientRect()
  return {
    gridLeft: box.left,
    gridRight: box.right,
    gap: parseFloat(getComputedStyle(grid).columnGap) || 0,
    moduleLeft: module.getBoundingClientRect().left,
    windowRight: window.innerWidth
  }
}

export function SpaceResizer({ title, width, onResize }: { title: string; width: number; onResize: (width: number) => void }) {
  const drag = useRef<Drag | null>(null)
  const [preview, setPreview] = useState<number | null>(null)

  const finish = (): Drag | null => {
    const ended = drag.current
    drag.current = null
    ended?.stop()
    setPreview(null)
    return ended
  }
  useEffect(
    () => () => {
      drag.current?.stop()
      drag.current = null
    },
    []
  )

  const start = (e: PointerEvent<HTMLDivElement>): void => {
    const module = e.currentTarget.parentElement
    const grid = module?.parentElement
    if (e.button !== 0 || drag.current || !module || !grid) return
    e.preventDefault()
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    const cancelOnEscape = (key: globalThis.KeyboardEvent): void => {
      if (key.key !== 'Escape') return
      key.preventDefault()
      key.stopPropagation()
      finish()
    }
    window.addEventListener('keydown', cancelOnEscape, true)
    const shown = shownWidths(module)
    drag.current = {
      pointer: e.pointerId,
      module,
      frame: measure(module, grid),
      grabbedAt: e.clientX - module.getBoundingClientRect().right,
      shown,
      width: shownWidth(width, shown),
      stop: () => {
        window.removeEventListener('keydown', cancelOnEscape, true)
        module.style.gridColumn = ''
      }
    }
    setPreview(width)
  }

  const move = (e: PointerEvent<HTMLDivElement>): void => {
    const now = drag.current
    if (!now || now.pointer !== e.pointerId) return
    const next = widthAt(e.clientX - now.grabbedAt, now.frame, now.shown)
    if (next === now.width) return
    now.width = next
    now.module.style.gridColumn = `span ${next}`
    setPreview(savedWidth(width, next, now.shown))
  }

  const end = (e: PointerEvent<HTMLDivElement>, save: boolean): void => {
    if (drag.current?.pointer !== e.pointerId) return
    const { width: chosen, shown } = finish()!
    const next = savedWidth(width, chosen, shown)
    if (save && next !== width) onResize(next)
  }

  const step = (e: KeyboardEvent<HTMLDivElement>): void => {
    const handle = e.currentTarget
    const module = handle.parentElement
    if (!module || drag.current || e.metaKey || e.ctrlKey || e.altKey) return
    const next = widthForKey(e.key, width, shownWidths(module))
    if (next === null) return
    e.preventDefault()
    e.stopPropagation()
    if (next === width) return
    onResize(next)
    requestAnimationFrame(() => {
      if (!handle.isConnected) module.querySelector<HTMLElement>('.block-controls button, .block-options button')?.focus()
    })
  }

  const now = percent(preview ?? width)
  return (
    <div
      className={styles.handle}
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-label={`Width of ${title}`}
      aria-valuemin={percent(1)}
      aria-valuemax={100}
      aria-valuenow={now}
      aria-valuetext={`${now}%`}
      title="Drag to change the width"
      data-resizing={preview !== null || undefined}
      draggable
      onDragStart={(e) => {
        e.preventDefault()
        e.stopPropagation()
      }}
      onMouseDown={(e) => e.preventDefault()}
      onPointerDown={start}
      onPointerMove={move}
      onPointerUp={(e) => end(e, true)}
      onPointerCancel={(e) => end(e, false)}
      onLostPointerCapture={(e) => end(e, false)}
      onKeyDown={step}
    />
  )
}
