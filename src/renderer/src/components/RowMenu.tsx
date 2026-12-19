import { EllipsisIcon } from 'lucide-react'
import {
  cloneElement,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  type SyntheticEvent
} from 'react'
import { useMountOnDemand } from '../hooks'
import styles from '../css/RowMenu.module.css'
import { createPortal } from 'react-dom'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './shadcn/dropdown-menu'

export type MenuItem = [label: string, action: () => void, danger?: boolean]

/**
 * A button (by default "⋯") with a small dropdown of actions: the shadcn dropdown, which keeps the menu next to the
 * button and in view (not under the sidebar, #76), opens it upwards or scrolls it when there is no room, and works
 * with the keyboard. The dropdown mounts once the button is hovered, focused or pressed.
 */
export function RowMenu({ items, label }: { items: MenuItem[]; label?: ReactNode }) {
  const onDemand = useMountOnDemand<HTMLButtonElement>()
  const { mounted, trigger } = onDemand
  // the page beside the sidebar, wherever the sidebar is
  const [page, setPage] = useState<Element | null>(null)
  const mount = (e: SyntheticEvent<HTMLElement>, replay?: Event): void => {
    setPage(e.currentTarget.closest('main'))
    onDemand.mount(e, replay)
  }
  const button = (
    <button ref={trigger} className={label ? '' : 'icon-button'} title="More" aria-haspopup="menu">
      {label ?? <EllipsisIcon size={18} />}
    </button>
  )
  if (!mounted)
    return (
      <div className="row-menu">
        {cloneElement(button, {
          'aria-expanded': false,
          onPointerEnter: mount,
          onFocus: mount,
          onPointerDown: (e: PointerEvent<HTMLElement>) => {
            if (e.button !== 0 || e.ctrlKey) return
            e.preventDefault()
            mount(e, new window.PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerType: e.pointerType }))
          },
          onKeyDown: (e: ReactKeyboardEvent<HTMLElement>) => {
            if (!['Enter', ' ', 'ArrowDown'].includes(e.key)) return
            e.preventDefault()
            mount(e, new window.KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: e.key }))
          }
        })}
      </div>
    )
  return (
    <div className="row-menu">
      <DropdownMenu>
        {/* without shadcn's data-slot: the shadcn base resets the look of such buttons, and this one keeps the app's */}
        <DropdownMenuTrigger asChild data-slot={undefined}>
          {button}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" collisionBoundary={page} collisionPadding={8}>
          {items.map(([text, action, danger]) => (
            <DropdownMenuItem key={text} variant={danger ? 'destructive' : 'default'} onSelect={action}>
              {text}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

/**
 * A right-click menu. Call `show` from an `onContextMenu` handler and render `menu` anywhere.
 * The menu opens at the pointer and closes after a pick, a click elsewhere, Escape or when the window loses focus.
 */
export function useContextMenu(): { show: (e: MouseEvent, items: MenuItem[]) => void; menu: ReactNode } {
  const [state, setState] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null)
  const open = state !== null
  useEffect(() => {
    if (!open) return
    const close = (): void => setState(null)
    window.addEventListener('blur', close)
    return () => window.removeEventListener('blur', close)
  }, [open])
  const shown = useRef(0)
  /** An item may show another menu in place of this one (e.g. "Move to…"), which must then stay open. */
  const select = (e: Event, action: () => void): void => {
    const before = shown.current
    action()
    if (shown.current !== before) e.preventDefault()
  }
  /** Where the menu opened, and what had the focus before it, which gets the focus back when it closes. */
  const place = useRef<{ x: number; y: number; back: Element | null }>({ x: 0, y: 0, back: null })
  const show = (e: MouseEvent, items: MenuItem[]): void => {
    e.preventDefault()
    e.stopPropagation()
    shown.current += 1
    const active = document.activeElement
    // a menu shown from an item of this one ("Move to…") keeps where the first one opened and what it returns to
    if (!active?.closest('[role="menu"]')) {
      // a click from the keyboard has no pointer position: open the menu below the element that was pressed
      const target = e.currentTarget instanceof Element ? e.currentTarget : null
      const box = e.clientX === 0 && e.clientY === 0 ? target?.getBoundingClientRect() : null
      place.current = { x: box ? box.left : e.clientX, y: box ? box.bottom : e.clientY, back: active }
    }
    setState({ x: place.current.x, y: place.current.y, items })
  }
  const giveBackFocus = (e: Event): void => {
    e.preventDefault()
    const back = place.current.back
    const now = document.activeElement
    // only when the focus would otherwise be lost: an item may have moved it on purpose, e.g. into a rename field
    if (now && now !== document.body && !now.closest('[role="menu"]')) return
    if (back instanceof HTMLElement && back.isConnected) back.focus()
  }
  const menu =
    state &&
    // on the body, so no scroll box or transformed section around the clicked element moves the anchor
    createPortal(
      // React passes a portal's events on to the component that rendered it; keep them from reaching e.g. a row
      // keyed by the pointer: an open menu would not follow its anchor to where the next one is shown
      <div key={`${state.x} ${state.y}`} onClick={(e) => e.stopPropagation()} onContextMenu={(e) => e.stopPropagation()}>
        <DropdownMenu open modal={false} onOpenChange={(next) => !next && setState(null)}>
          <DropdownMenuTrigger asChild>
            <span className={styles.pointer} style={{ left: state.x, top: state.y }} />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" sideOffset={0} collisionPadding={8} className={styles.contextMenu} onCloseAutoFocus={giveBackFocus}>
            {state.items.map(([text, action, danger]) => (
              <DropdownMenuItem key={text} variant={danger ? 'destructive' : 'default'} onSelect={(e) => select(e, action)}>
                {text}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>,
      document.body
    )
  return { show, menu }
}
