import { XIcon } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import styles from '../css/Modal.module.css'
import { isMobile } from '../platform'
import { Alert, AlertDescription } from './shadcn/alert'
import { Button } from './shadcn/button'
import { IconButton } from './ui'

export function Modal({
  title,
  onClose,
  children,
  footer,
  wide,
  actions,
  className = '',
  keepOpen = false,
  notice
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
}) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      // with a modal opened from a modal, Escape closes only the top one
      const top = [...document.querySelectorAll('.backdrop')].at(-1)
      if (e.key === 'Escape' && ref.current === top) onClose()
    }
    window.addEventListener('keydown', onKey)
    // opened over a dialog of the UI kit (the settings), whose focus trap would pull the focus back from this modal:
    // its focus events do not reach the document, where the trap listens
    const stopFocus = (e: Event): void => e.stopPropagation()
    const element = ref.current
    element?.addEventListener('focusin', stopFocus)
    return () => {
      window.removeEventListener('keydown', onKey)
      element?.removeEventListener('focusin', stopFocus)
    }
  }, [onClose])

  return createPortal(
    // React events bubble out of portals: keep keys (e.g. ⌘ + Enter) from reaching a form behind the modal
    <div
      ref={ref}
      className="backdrop"
      onKeyDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.target === e.currentTarget && !keepOpen && onClose()}
    >
      <div className={`modal ${wide ? 'wide' : ''} ${className}`} role="dialog" aria-label={title}>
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
  // the input was undone meanwhile: nothing is asked any more, and a later close asks anew
  useEffect(() => {
    if (!dirty) setPending(null)
  }, [dirty])
  const close = (then: () => void = onClose): void => {
    if (!dirty) then()
    else setPending((now) => (now === then ? null : then))
  }
  const discard = (): void => {
    const then = pending
    setPending(null)
    then?.()
  }
  const question = pending && dirty && (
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
