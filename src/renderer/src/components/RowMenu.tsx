import { useEffect, useRef, useState, type MouseEvent, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { hasNativeUi } from '../platform'
import { MoreIcon } from './Icons'

export type MenuItem = [label: string, action: () => void, danger?: boolean]

/** The system menu that is open, or was last: the main process names the picked item by the menu's number. */
let shown: { menu: number; items: MenuItem[] } | null = null
let listening = false

/**
 * Opens the items as a menu of the system at the pointer (macOS and Windows), which looks and works like every
 * other menu there, keyboard and screen reader included. A pick runs the item's action; closing the menu reports
 * nothing, and the next menu replaces it.
 */
function showSystemMenu(items: MenuItem[]): void {
  if (!listening) {
    listening = true
    window.api.onContextMenuPicked(({ menu, item }) => {
      if (shown?.menu !== menu) return
      const action = shown.items[item]?.[1]
      shown = null
      action?.()
    })
  }
  shown = { menu: (shown?.menu ?? 0) + 1, items }
  window.api.showContextMenu(shown.menu, items.map(([label]) => label)).catch((e) => console.error('showing the menu', e))
}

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

/**
 * A button (by default "⋯") with a small dropdown of actions. A click opens the system's menu where there is one;
 * pressed with the keyboard, the pointer may be anywhere, so the dropdown opens under the button.
 */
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
        onClick={(e) => (hasNativeUi && e.detail > 0 ? showSystemMenu(items) : setOpen(!open))}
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
 * The menu opens at the pointer and closes after a pick, a click elsewhere or Escape. It is the system's menu on
 * macOS and Windows, and drawn by the window on Linux, where Electrobun shows no context menus.
 */
export function useContextMenu(): { show: (e: MouseEvent, items: MenuItem[]) => void; menu: ReactNode } {
  const [state, setState] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  const close = useRef(() => setState(null)).current
  useDismiss(state !== null, ref, close)
  const show = (e: MouseEvent, items: MenuItem[]): void => {
    e.preventDefault()
    e.stopPropagation()
    if (hasNativeUi) return showSystemMenu(items)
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
