import { XIcon } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import styles from '../css/Modal.module.css'
import { isMobile } from '../platform'
import { Alert, AlertDescription } from './shadcn/alert'
import { Button } from './shadcn/button'
import { Dialog, DialogContent, DialogTitle } from './shadcn/dialog'
import { IconButton } from './ui'

/** What opened each open dialog: a dialog that replaces it (Delete in the deck options) gives the focus back there. */
const openers = new WeakMap<Element, HTMLElement | null>()

function focusedElement(): HTMLElement | null {
  return document.activeElement instanceof HTMLElement ? document.activeElement : null
}

export function Modal({
  title,
  onClose,
  children,
  footer,
  wide,
  actions,
  className = '',
  keepOpen = false,
  notice,
  onKeyDown
}: {
  title: string
  className?: string
  /** Buttons at the right end of the title row. */
  actions?: ReactNode
  /** For forms with editors, e.g. adding cards. */
  wide?: boolean
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
  /** Unsaved input: a click next to the dialog does not close it (Escape still calls `onClose`, which can ask). */
  keepOpen?: boolean
  /** Shown above the footer, e.g. the question from `useDiscardQuestion`. */
  notice?: ReactNode
  /** Shortcuts of the dialog. Its keys never reach the window, so a listener there would miss them. */
  onKeyDown?: (e: KeyboardEvent) => void
}) {
  const dialog = useRef<HTMLDivElement>(null)
  const autoFocused = useRef<EventTarget | null>(null)
  const ownEscape = useRef<KeyboardEvent | null>(null)
  const [returnTo] = useState(() => {
    const opener = focusedElement()
    const around = opener?.closest('[role="dialog"]')
    return [opener, around ? (openers.get(around) ?? null) : null]
  })
  const setDialog = useCallback(
    (element: HTMLDivElement | null) => {
      dialog.current = element
      if (element) openers.set(element, returnTo[0])
    },
    [returnTo]
  )
  const onKey = (e: KeyboardEvent): void => {
    const top = [...document.querySelectorAll('[role="dialog"]')].at(-1)
    if (dialog.current !== top || e.isComposing || e.keyCode === 229) return
    if (e.key !== 'Escape') return onKeyDown?.(e)
    if (ownEscape.current === e && !e.repeat) onClose()
  }
  const latestOnKey = useRef(onKey)
  latestOnKey.current = onKey
  useEffect(() => {
    const onWindowKey = (e: KeyboardEvent): void => latestOnKey.current(e)
    window.addEventListener('keydown', onWindowKey)
    return () => window.removeEventListener('keydown', onWindowKey)
  }, [])
  useLayoutEffect(() => {
    const rememberFirstFocus = (e: FocusEvent): void => {
      autoFocused.current ??= e.type === 'focusout' ? e.relatedTarget : e.target
    }
    document.addEventListener('focusin', rememberFirstFocus, true)
    document.addEventListener('focusout', rememberFirstFocus, true)
    return () => {
      document.removeEventListener('focusin', rememberFirstFocus, true)
      document.removeEventListener('focusout', rememberFirstFocus, true)
    }
  }, [])
  const focusAutoFocused = (e: Event): void => {
    const target = autoFocused.current
    if (!(target instanceof HTMLElement) || !dialog.current?.contains(target)) return
    e.preventDefault()
    target.focus()
  }
  useEffect(() => () => returnTo.find((el) => el?.isConnected)?.focus(), [returnTo])

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        ref={setDialog}
        overlayClassName="backdrop"
        className={`modal ${wide ? 'wide' : ''} ${className}`}
        aria-modal="true"
        aria-describedby={undefined}
        onOpenAutoFocus={focusAutoFocused}
        onCloseAutoFocus={(e) => e.preventDefault()}
        onEscapeKeyDown={(e) => {
          ownEscape.current = e
          e.preventDefault()
        }}
        onInteractOutside={(e) => {
          if (keepOpen || (e.target instanceof Element && e.target.closest('.toast-region'))) e.preventDefault()
        }}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (e.currentTarget.contains(e.target as Node)) onKey(e.nativeEvent)
        }}
      >
        <div className="modal-head">
          <DialogTitle>{title}</DialogTitle>
          {(actions || isMobile) && (
            <div className="modal-actions">
              {actions}
              {/* a phone has no Escape key, and a full-screen dialog nothing beside it to tap */}
              {isMobile && <IconButton small icon={<XIcon />} title="Close" onClick={onClose} />}
            </div>
          )}
        </div>
        <div className="modal-body">{children}</div>
        {notice}
        {footer && <div className="modal-footer">{footer}</div>}
      </DialogContent>
    </Dialog>
  )
}

/** A destructive button that asks for a second click. */
export function DangerButton({ label, onConfirm }: { label: string; onConfirm: () => void }) {
  const [armed, setArmed] = useState(false)
  useEffect(() => {
    if (!armed) return
    const timer = setTimeout(() => setArmed(false), 3000)
    return () => clearTimeout(timer)
  }, [armed])
  return (
    <button type="button" className="danger" onClick={() => (armed ? onConfirm() : setArmed(true))}>
      {armed ? 'Click again to confirm' : label}
    </button>
  )
}

/**
 * Closing a form with unsaved input asks first (#90): `close` shows the question instead of closing, and closes at
 * once when nothing is unsaved; `question` goes into the modal's `notice`. `close(then)` asks the same before `then`
 * (e.g. leaving the editor without closing the dialog). The same trigger again (Escape twice) goes back to editing.
 */
export function useDiscardQuestion(
  dirty: boolean,
  onClose: () => void,
  what = 'your changes'
): { close: (then?: () => void) => void; question: ReactNode } {
  const [pending, setPending] = useState<(() => void) | null>(null)
  /** Where the focus was when the question came; its own button takes the focus, and goes with it. */
  const askedFrom = useRef<HTMLElement | null>(null)
  // the card editor gives up the focus on Escape before the dialog hears of the key
  const focusAtKey = useRef<HTMLElement | null>(null)
  useEffect(() => {
    const remember = (): void => {
      focusAtKey.current = focusedElement()
    }
    window.addEventListener('keydown', remember, true)
    return () => window.removeEventListener('keydown', remember, true)
  }, [])
  const asking = pending !== null && dirty
  useEffect(() => {
    if (asking) return
    const from = askedFrom.current
    askedFrom.current = null
    if (from?.isConnected && (document.activeElement === null || document.activeElement === document.body)) from.focus()
  }, [asking])
  // the input was undone meanwhile: nothing is asked any more, and a later close asks anew
  useEffect(() => {
    if (!dirty) setPending(null)
  }, [dirty])
  const close = (then: () => void = onClose): void => {
    if (!dirty) return then()
    const focused = focusedElement()
    if (!asking) askedFrom.current = focused === document.body ? focusAtKey.current : focused
    setPending((now) => (now === then ? null : then))
  }
  const discard = (): void => {
    const then = pending
    setPending(null)
    then?.()
  }
  const question = asking && (
    <Alert variant="destructive" className={styles.question}>
      <AlertDescription className={styles.questionBody}>
        <span className={styles.questionText}>Discard {what}?</span>
        <Button type="button" variant="outline" size="sm" autoFocus onClick={() => setPending(null)}>
          Keep editing
        </Button>
        <Button type="button" variant="destructive" size="sm" onClick={discard}>
          Discard
        </Button>
      </AlertDescription>
    </Alert>
  )
  return { close, question: question || null }
}
