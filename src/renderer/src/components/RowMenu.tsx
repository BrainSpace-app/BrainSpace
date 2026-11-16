import { useEffect, useRef, useState, type MouseEvent, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { MoreIcon } from './Icons'

export type MenuItem = [label: string, action: () => void, danger?: boolean]

/** Closes a menu on a click outside `ref`, on Escape, and when the window loses focus. */
function useDismiss(open: boolean, ref: RefObject<HTMLElement | null>, close: () => void): void {
  useEffect(() => {
    if (!open) return
    const onMouseDown = (e: Event): void => {
      if (!ref.current?.contains(e.target as Node)) close()
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('mousedown', onMouseDown)
    window.addEventListener('keydown', onKey)
    window.addEventListener('blur', close)
    return () => {
      window.removeEventListener('mousedown', onMouseDown)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('blur', close)
    }
  }, [open, ref, close])
}

function MenuList({ items, onPick }: { items: MenuItem[]; onPick: () => void }) {
  return (
    <>
      {items.map(([text, action, danger]) => (
        <button
          key={text}
          role="menuitem"
          className={danger ? 'danger-item' : ''}
          onClick={() => {
            onPick()
            action()
          }}
        >
          {text}
        </button>
      ))}
    </>
  )
}

/** A button (by default "⋯") with a small dropdown of actions. */
export function RowMenu({ items, label }: { items: MenuItem[]; label?: ReactNode }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const close = useRef(() => setOpen(false)).current
  useDismiss(open, ref, close)
  return (
    <div className="row-menu" ref={ref}>
      <button
        className={label ? '' : 'icon-button'}
        title="More"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {label ?? <MoreIcon />}
      </button>
      {open && (
        <div className="menu" role="menu">
          <MenuList items={items} onPick={close} />
        </div>
      )}
    </div>
  )
}

/**
 * A right-click menu. Call `show` from an `onContextMenu` handler and render `menu` anywhere.
 * The menu opens at the pointer and closes after a pick, a click elsewhere or Escape.
 */
export function useContextMenu(): { show: (e: MouseEvent, items: MenuItem[]) => void; menu: ReactNode } {
  const [state, setState] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  const close = useRef(() => setState(null)).current
  useDismiss(state !== null, ref, close)
  const show = (e: MouseEvent, items: MenuItem[]): void => {
    e.preventDefault()
    e.stopPropagation()
    // keep the menu inside the window
    setState({ x: Math.min(e.clientX, window.innerWidth - 220), y: Math.max(8, Math.min(e.clientY, window.innerHeight - 40 * items.length - 16)), items })
  }
  // on the body, so no scroll box or section around the clicked element covers or clips it
  const menu =
    state &&
    createPortal(
      // React passes a portal's clicks on to the component that rendered it; keep them from reaching e.g. a row
      <div ref={ref} className="menu context-menu" role="menu" style={{ left: state.x, top: state.y }} onClick={(e) => e.stopPropagation()}>
        <MenuList items={state.items} onPick={close} />
      </div>,
      document.body
    )
  return { show, menu }
}
