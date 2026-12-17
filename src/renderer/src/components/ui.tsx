import { LayersIcon } from 'lucide-react'
import { useState, type CSSProperties, type ReactNode } from 'react'
import type { DeckInfo } from '../../../shared/api'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from './shadcn/tooltip'

// Small building blocks shared by the pages.

/** A square button that shows only an icon; `title` is its tooltip, also on keyboard focus, and its accessible name. */
export function IconButton({
  icon,
  title,
  onClick,
  small,
  disabled,
  className = ''
}: {
  icon: ReactNode
  title: string
  onClick: () => void
  small?: boolean
  disabled?: boolean
  className?: string
}) {
  return (
    <TooltipProvider delayDuration={300}>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            className={`icon-button ${small ? 'small' : ''} ${className}`}
            aria-label={title}
            disabled={disabled}
            onClick={(e) => {
              e.stopPropagation()
              onClick()
            }}
          >
            {icon}
          </button>
        </TooltipTrigger>
        <TooltipContent sideOffset={6}>{title}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}

/** The deck's emoji, or the generic deck icon. */
export function DeckIcon({ deck, className = 'tree-icon' }: { deck: DeckInfo; className?: string }) {
  return <span className={className}>{deck.icon ?? <LayersIcon size={18} />}</span>
}

/** Pick one of a few options, like a segmented control on macOS. */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  small,
  label
}: {
  value: T
  options: [T, string][]
  onChange: (value: T) => void
  small?: boolean
  /** for screen readers, when no text beside it names the choice */
  label?: string
}) {
  return (
    <div className={small ? 'segmented small' : 'segmented'} role="radiogroup" aria-label={label}>
      {options.map(([v, label]) => (
        <button key={v} role="radio" aria-checked={value === v} className={value === v ? 'on' : ''} onClick={() => onChange(v)}>
          {label}
        </button>
      ))}
    </div>
  )
}

/** Color dots plus a custom color picker. A null color stands for "none". */
export function Swatches({
  value,
  colors,
  onChange
}: {
  value: string | null
  colors: [label: string, color: string | null][]
  onChange: (color: string | null) => void
}) {
  const custom = value !== null && !colors.some(([, c]) => c === value)
  return (
    <div className="swatches">
      {colors.map(([label, color]) => (
        <button
          key={label}
          title={label}
          aria-label={label}
          className={`swatch ${color === null ? 'plain' : ''} ${value === color ? 'on' : ''}`}
          style={color ? { background: color } : undefined}
          onClick={() => onChange(color)}
        />
      ))}
      <label className={`swatch custom ${custom ? 'on' : ''}`} title="Custom color" style={custom ? { background: value } : undefined}>
        <input type="color" value={value ?? '#888888'} onChange={(e) => onChange(e.target.value)} />
      </label>
    </div>
  )
}

/**
 * A field for naming something new. Enter submits, Escape cancels.
 * Without `submitLabel` it has no buttons and cancels when left empty.
 */
export function NameForm({
  placeholder,
  onSubmit,
  onCancel,
  submitLabel,
  className,
  style
}: {
  placeholder: string
  onSubmit: (name: string) => void
  onCancel: () => void
  submitLabel?: string
  className?: string
  style?: CSSProperties
}) {
  const [name, setName] = useState('')
  return (
    <form
      className={className}
      style={style}
      onSubmit={(e) => {
        e.preventDefault()
        if (name.trim()) onSubmit(name)
      }}
    >
      <input
        autoFocus
        placeholder={placeholder}
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => e.key === 'Escape' && onCancel()}
        onBlur={() => !submitLabel && !name.trim() && onCancel()}
      />
      {submitLabel && (
        <div className="row-actions">
          <button type="button" onClick={onCancel}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={!name.trim()}>
            {submitLabel}
          </button>
        </div>
      )}
    </form>
  )
}

/** The right-hand end of a dialog footer: Cancel and a primary button. */
export function DialogButtons({
  onCancel,
  onConfirm,
  confirmLabel = 'Save',
  disabled
}: {
  onCancel: () => void
  onConfirm: () => void
  confirmLabel?: string
  disabled?: boolean
}) {
  return (
    <>
      <span className="spacer" />
      <button onClick={onCancel}>Cancel</button>
      <button className="primary" onClick={onConfirm} disabled={disabled}>
        {confirmLabel}
      </button>
    </>
  )
}

/** A labelled row on the Settings page. */
export function SettingRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="setting-row">
      <span className="setting-label">{label}</span>
      <div className="setting-controls">{children}</div>
    </div>
  )
}
