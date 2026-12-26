import { Slot } from 'radix-ui'
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactElement,
  type ReactNode
} from 'react'
import styles from '../css/SharedMenu.module.css'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from './shadcn/dropdown-menu'

type Align = 'start' | 'center' | 'end'

interface Opening {
  trigger: HTMLElement
  content: ReactNode
  align: Align
  onCloseAutoFocus?: (event: Event) => void
}

interface Menus {
  open: (opening: Opening) => void
  subscribe: (trigger: HTMLElement, listener: () => void) => () => void
  owner: () => HTMLElement | null
}

const SharedMenus = createContext<Menus | null>(null)

/**
 * One dropdown menu for all `MenuButton`s inside, opened next to the button that asked for it. Long lists (tree
 * rows, widgets) then hold plain buttons instead of a menu each.
 */
export function SharedMenuProvider({ children }: { children: ReactNode }) {
  const [opening, setOpening] = useState<(Opening & { box: DOMRect }) | null>(null)
  const [open, setOpen] = useState(false)
  const owner = useRef<HTMLElement | null>(null)
  const listeners = useRef(new Map<HTMLElement, () => void>())
  const setOwner = (trigger: HTMLElement | null): void => {
    const previous = owner.current
    if (previous === trigger) return
    owner.current = trigger
    if (previous) listeners.current.get(previous)?.()
    if (trigger) listeners.current.get(trigger)?.()
  }
  const menus = useMemo<Menus>(
    () => ({
      open: (next) => {
        setOpening({ ...next, box: next.trigger.getBoundingClientRect() })
        setOpen(true)
        setOwner(next.trigger)
      },
      subscribe: (trigger, listener) => {
        listeners.current.set(trigger, listener)
        return () => listeners.current.delete(trigger)
      },
      owner: () => owner.current
    }),
    []
  )
  return (
    <SharedMenus.Provider value={menus}>
      {children}
      {opening && (
        <DropdownMenu
          open={open}
          onOpenChange={(next) => {
            setOpen(next)
            if (!next) setOwner(null)
          }}
        >
          <DropdownMenuTrigger asChild>
            <span aria-hidden className={styles.anchor} style={{ left: opening.box.left, top: opening.box.top, width: opening.box.width, height: opening.box.height }} />
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align={opening.align}
            onCloseAutoFocus={(event) => {
              opening.onCloseAutoFocus?.(event)
              if (event.defaultPrevented) return
              event.preventDefault()
              if (opening.trigger.isConnected) opening.trigger.focus()
            }}
          >
            {opening.content}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </SharedMenus.Provider>
  )
}

/**
 * A button that opens a dropdown menu of `children`: the one of the `SharedMenuProvider` around it, else one of its
 * own. `trigger` is the button, as with the dropdown's `asChild`.
 */
export function MenuButton({
  trigger,
  align = 'start',
  onCloseAutoFocus,
  children
}: {
  trigger: ReactElement
  align?: Align
  onCloseAutoFocus?: (event: Event) => void
  children: ReactNode
}) {
  const menus = useContext(SharedMenus)
  const ref = useRef<HTMLElement>(null)
  const subscribe = useCallback((listener: () => void) => {
    if (menus && ref.current) return menus.subscribe(ref.current, listener)
    return () => {}
  }, [menus])
  const open = useSyncExternalStore(subscribe, () => !!menus && menus.owner() === ref.current && ref.current !== null)
  if (!menus)
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
        <DropdownMenuContent align={align} onCloseAutoFocus={onCloseAutoFocus}>
          {children}
        </DropdownMenuContent>
      </DropdownMenu>
    )
  const show = (target: HTMLElement): void => menus.open({ trigger: target, content: children, align, onCloseAutoFocus })
  // as the dropdown's own trigger does: a press of the main button or Enter, Space or the down arrow opens it
  return (
    <Slot.Root
      ref={ref}
      aria-haspopup="menu"
      aria-expanded={open}
      data-state={open ? 'open' : 'closed'}
      onPointerDown={(e: PointerEvent<HTMLElement>) => {
        if (e.button !== 0 || e.ctrlKey || e.defaultPrevented) return
        e.preventDefault()
        show(e.currentTarget)
      }}
      onKeyDown={(e: KeyboardEvent<HTMLElement>) => {
        if (e.defaultPrevented || !['Enter', ' ', 'ArrowDown'].includes(e.key)) return
        e.preventDefault()
        show(e.currentTarget)
      }}
      onClick={(e: MouseEvent<HTMLElement>) => {
        if (e.detail !== 0 || e.defaultPrevented) return
        show(e.currentTarget)
      }}
    >
      {trigger}
    </Slot.Root>
  )
}
