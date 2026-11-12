import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { isMobile } from '../platform'
import { CloseIcon } from './Icons'
import { IconButton } from './ui'

export function Modal({
  title,
  onClose,
  children,
  footer,
  wide,
  actions,
  className = ''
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
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className={`modal ${wide ? 'wide' : ''} ${className}`} role="dialog" aria-label={title}>
        <div className="modal-head">
          <h2>{title}</h2>
          {(actions || isMobile) && (
            <div className="modal-actions">
              {actions}
              {/* a phone has no Escape key, and a full-screen dialog nothing beside it to tap */}
              {isMobile && <IconButton small icon={<CloseIcon />} title="Close" onClick={onClose} />}
            </div>
          )}
        </div>
        <div className="modal-body">{children}</div>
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
