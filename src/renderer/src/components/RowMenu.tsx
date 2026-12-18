import { EllipsisIcon } from 'lucide-react'
import {
  cloneElement,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
  type SyntheticEvent
} from 'react'
import { useMountOnDemand } from '../hooks'
import { createPortal } from 'react-dom'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './shadcn/dropdown-menu'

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

const WINDOW_MARGIN = 8

const insideWindow = (pointer: number, size: number, windowSize: number): number =>
  Math.max(WINDOW_MARGIN, Math.min(pointer, windowSize - size - WINDOW_MARGIN))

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
    setState({ x: e.clientX, y: e.clientY, items })
  }
  useLayoutEffect(() => {
    const el = ref.current
    if (!state || !el) return
    el.style.left = `${insideWindow(state.x, el.offsetWidth, window.innerWidth)}px`
    el.style.top = `${insideWindow(state.y, el.offsetHeight, window.innerHeight)}px`
  }, [state])
  // on the body, so no scroll box or section around the clicked element covers or clips it
  const menu =
    state &&
    createPortal(
      // React passes a portal's clicks on to the component that rendered it; keep them from reaching e.g. a row
      <div ref={ref} className="menu context-menu" role="menu" onClick={(e) => e.stopPropagation()}>
        <MenuList items={state.items} onPick={close} />
      </div>,
      document.body
    )
  return { show, menu }
}
