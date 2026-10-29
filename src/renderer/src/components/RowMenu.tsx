import { useEffect, useRef, useState, type ReactNode } from 'react'
import { MoreIcon } from './Icons'

export type MenuItem = [label: string, action: () => void, danger?: boolean]

/** A button (by default "⋯") with a small dropdown of actions. */
export function RowMenu({ items, label }: { items: MenuItem[]; label?: ReactNode }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: Event): void => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)) setOpen(false)
    }
    window.addEventListener('mousedown', close)
    window.addEventListener('keydown', close)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('keydown', close)
    }
  }, [open])
  return (
    <div className="row-menu" ref={ref}>
      <button
        className={label ? '' : 'icon-button'}
        title="More"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {label ?? <MoreIcon />}
      </button>
      {open && (
        <div className="menu" role="menu">
          {items.map(([text, action, danger]) => (
            <button
              key={text}
              role="menuitem"
              className={danger ? 'danger-item' : ''}
              onClick={() => {
                setOpen(false)
                action()
              }}
            >
              {text}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
