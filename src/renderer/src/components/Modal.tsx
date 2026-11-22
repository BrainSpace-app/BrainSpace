import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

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
    return () => window.removeEventListener('keydown', onKey)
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
          {actions && <div className="modal-actions">{actions}</div>}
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
 * (e.g. leaving the editor without closing the dialog). Escape while it asks goes back to editing.
 */
export function useDiscardQuestion(
  dirty: boolean,
  onClose: () => void,
  what = 'your changes'
): { close: (then?: () => void) => void; question: ReactNode } {
  const [pending, setPending] = useState<(() => void) | null>(null)
  const close = (then: () => void = onClose): void => {
    if (!dirty) then()
    else setPending((now) => (now ? null : then))
  }
  const discard = (): void => {
    const then = pending
    setPending(null)
    then?.()
  }
  const question =
    pending && dirty ? (
      <div className="modal-question" role="alert">
        <span>Discard {what}?</span>
        <span className="spacer" />
        <button type="button" autoFocus onClick={() => setPending(null)}>
          Keep editing
        </button>
        <button type="button" className="danger" onClick={discard}>
          Discard
        </button>
      </div>
    ) : null
  return { close, question }
}
