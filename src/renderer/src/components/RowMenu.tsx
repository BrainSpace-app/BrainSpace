import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { MoreIcon } from './Icons'

export type MenuItem = [label: string, action: () => void, danger?: boolean]

/** Closes a menu on a click outside `refs`, on Escape, and when the window loses focus. */
function useDismiss(open: boolean, ref: RefObject<HTMLElement | null>, close: () => void, also?: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    if (!open) return
    const onMouseDown = (e: Event): void => {
      const target = e.target as Node
      if (!ref.current?.contains(target) && !also?.current?.contains(target)) close()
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
  }, [open, ref, close, also])
}

interface Box {
  left: number
  top: number
  right: number
  bottom: number
}

const GAP = 4
const MARGIN = 8

/**
 * Where a dropdown goes (#76): below its button and ending at its right edge, or starting at its left edge when that
 * would reach past `bounds` on the left (e.g. into the sidebar); above the button when there is no room below; and
 * always inside the window.
 */
export function menuPosition(button: Box, menu: { width: number; height: number }, bounds: Box, window: { width: number; height: number }): { left: number; top: number } {
  const endAtRight = button.right - menu.width
  let left = endAtRight >= bounds.left ? endAtRight : button.left
  left = Math.max(MARGIN, Math.min(left, window.width - menu.width - MARGIN))
  const below = button.bottom + GAP
  const above = button.top - GAP - menu.height
  const top = below + menu.height <= window.height - MARGIN || above < MARGIN ? below : above
  return { left, top: Math.max(MARGIN, top) }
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
  const menuRef = useRef<HTMLDivElement>(null)
  const [place, setPlace] = useState<CSSProperties>({ visibility: 'hidden' })
  const close = useRef(() => setOpen(false)).current
  useDismiss(open, ref, close, menuRef)

  // on the body, placed next to the button: inside the page's sections it was clipped, and it could reach under the
  // sidebar (#76)
  useLayoutEffect(() => {
    if (!open) return setPlace({ visibility: 'hidden' })
    const button = ref.current?.getBoundingClientRect()
    const menu = menuRef.current?.getBoundingClientRect()
    if (!button || !menu) return
    const main = ref.current?.closest('main')?.getBoundingClientRect()
    const bounds = main ?? { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight }
    setPlace(menuPosition(button, menu, bounds, { width: window.innerWidth, height: window.innerHeight }))
  }, [open])

  // the page moved under it
  useEffect(() => {
    if (!open) return
    const onScroll = (e: Event): void => {
      if (!menuRef.current?.contains(e.target as Node)) close()
    }
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', close)
    return () => {
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', close)
    }
  }, [open, close])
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
      {open &&
        createPortal(
          // React passes a portal's clicks on to the component that rendered it; keep them from reaching e.g. a row
          <div ref={menuRef} className="menu context-menu" role="menu" style={place} onClick={(e) => e.stopPropagation()}>
            <MenuList items={items} onPick={close} />
          </div>,
          document.body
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
    setState({ x: Math.min(e.clientX, window.innerWidth - 220), y: Math.min(e.clientY, window.innerHeight - 40 * items.length - 16), items })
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
