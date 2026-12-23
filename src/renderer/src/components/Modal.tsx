import { XIcon } from 'lucide-react'
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import styles from '../css/Modal.module.css'
import { isMobile } from '../platform'
import { Alert, AlertDescription } from './shadcn/alert'
import { Button } from './shadcn/button'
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
  const ref = useRef<HTMLDivElement>(null)
  const dialog = useRef<HTMLDivElement>(null)
  // read while rendering: an autoFocus child takes the focus before the effects run, and a dialog this one
  // replaces is still there
  const [returnTo] = useState(() => {
    const opener = focusedElement()
    const around = opener?.closest('[role="dialog"]')
    return [opener, around ? (openers.get(around) ?? null) : null]
  })
  const layerInFront = useRef(false)
  const onKey = (e: KeyboardEvent): void => {
    // with a modal opened from a modal, the keys go only to the top one
    const top = [...document.querySelectorAll('.backdrop')].at(-1)
    // an input method takes the key; WebKit ends the composition first and leaves only the code 229
    if (ref.current !== top || e.isComposing || e.keyCode === 229) return
    if (e.key !== 'Escape') return onKeyDown?.(e)
    if (layerInFront.current) return
    e.preventDefault()
    if (!e.repeat) onClose()
  }
  const latestOnKey = useRef(onKey)
  latestOnKey.current = onKey
  useEffect(() => {
    // asked before the UI kit sees the key: a menu, tooltip or picture over this dialog closes on Escape and may be
    // gone when the key gets here. `defaultPrevented` does not tell, as the settings behind a modal set it too
    const beforeLayers = (e: KeyboardEvent): void => {
      const around = e.target instanceof Element ? e.target.closest('[role="dialog"]') : null
      layerInFront.current =
        (around !== null && around !== dialog.current) || document.querySelector('[data-radix-popper-content-wrapper]') !== null
    }
    // keys pressed while nothing in the dialog has the focus
    const onWindowKey = (e: KeyboardEvent): void => latestOnKey.current(e)
    window.addEventListener('keydown', beforeLayers, true)
    window.addEventListener('keydown', onWindowKey)
    // opened over a dialog of the UI kit (the settings), whose focus trap would pull the focus back from this modal:
    // its focus events do not reach the document, where the trap listens, nor does the focus leaving for this modal.
    // That one is stopped on the body, after React, for the onBlur of what loses the focus
    const stopFocus = (e: Event): void => e.stopPropagation()
    const element = ref.current
    const stopFocusLeaving = (e: FocusEvent): void => {
      if (element?.contains(e.relatedTarget as Node | null)) e.stopPropagation()
    }
    element?.addEventListener('focusin', stopFocus)
    document.body.addEventListener('focusout', stopFocusLeaving)
    return () => {
      window.removeEventListener('keydown', beforeLayers, true)
      window.removeEventListener('keydown', onWindowKey)
      element?.removeEventListener('focusin', stopFocus)
      document.body.removeEventListener('focusout', stopFocusLeaving)
    }
  }, [])
  // after the effect above, so the first focus inside the dialog does not reach the document either
  useEffect(() => {
    const element = dialog.current
    if (element) openers.set(element, returnTo[0])
    if (!element?.contains(document.activeElement)) (focusables(element)[0] ?? element)?.focus()
    return () => returnTo.find((el) => el?.isConnected)?.focus()
  }, [returnTo])

  return createPortal(
    // React events bubble out of portals: keep keys (e.g. ⌘ + Enter) from reaching a form behind the modal
    <div
      ref={ref}
      className="backdrop"
      onKeyDown={(e) => {
        e.stopPropagation()
        trapTab(e, dialog.current)
        // not from a menu or picture that is a portal of something in the dialog
        if (e.currentTarget.contains(e.target as Node)) onKey(e.nativeEvent)
      }}
      onMouseDown={(e) => e.target === e.currentTarget && !keepOpen && onClose()}
    >
      <div ref={dialog} className={`modal ${wide ? 'wide' : ''} ${className}`} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1}>
        <div className="modal-head">
          <h2>{title}</h2>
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
      </div>
    </div>,
    document.body
  )
}

const FOCUSABLE = 'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"]), [contenteditable="true"]'

function focusables(root: HTMLElement | null): HTMLElement[] {
  return root ? [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => !el.closest('[hidden], [inert]')) : []
}

/** Keeps Tab and Shift+Tab inside the dialog, as a modal dialog must. */
function trapTab(e: ReactKeyboardEvent, root: HTMLElement | null): void {
  if (e.key !== 'Tab') return
  const all = focusables(root)
  if (all.length === 0) return
  const first = all[0]
  const last = all[all.length - 1]
  if (e.shiftKey && document.activeElement === first) {
    e.preventDefault()
    last.focus()
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault()
    first.focus()
  }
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
