import { Slot } from 'radix-ui'
import {
  createContext,
  useContext,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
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
  subscribe: (listener: () => void) => () => void
  owner: () => HTMLElement | null
}

const SharedMenus = createContext<Menus | null>(null)

/**
 * One dropdown menu for all `MenuButton`s inside, opened next to the button that asked for it. Long lists (tree
 * rows, widgets) then hold plain buttons instead of a menu each.
 */
export function SharedMenuProvider({ children }: { children: ReactNode }) {
  const [opening, setOpening] = useState<Opening | null>(null)
  const [open, setOpen] = useState(false)
  const owner = useRef<HTMLElement | null>(null)
  const listeners = useRef(new Set<() => void>())
  const setOwner = (trigger: HTMLElement | null): void => {
    owner.current = trigger
    for (const listener of listeners.current) listener()
  }
  const menus = useMemo<Menus>(
    () => ({
      open: (next) => {
        setOpening(next)
        setOpen(true)
        setOwner(next.trigger)
      },
      subscribe: (listener) => {
        listeners.current.add(listener)
        return () => listeners.current.delete(listener)
      },
      owner: () => owner.current
    }),
    []
  )
  const box = opening?.trigger.getBoundingClientRect()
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
            <span aria-hidden className={styles.anchor} style={{ left: box?.left, top: box?.top, width: box?.width, height: box?.height }} />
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

const noSubscription = (): (() => void) => () => {}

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
  const open = useSyncExternalStore(menus?.subscribe ?? noSubscription, () => !!menus && menus.owner() === ref.current && ref.current !== null)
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
    >
      {trigger}
    </Slot.Root>
  )
}
