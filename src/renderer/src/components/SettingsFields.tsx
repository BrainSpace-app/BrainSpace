import { createContext, useContext, useId, type ReactNode } from 'react'
import { Check, ChevronDown, Plus } from 'lucide-react'
import { Button } from './shadcn/button'
import { Card, CardContent, CardHeader, CardTitle } from './shadcn/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './shadcn/select'
import { ToggleGroup, ToggleGroupItem } from './shadcn/toggle-group'
import { Switch } from './shadcn/switch'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './shadcn/collapsible'
import styles from '../css/SettingsFields.module.css'

const FieldLabel = createContext<string | undefined>(undefined)

export function SettingsSection({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <Card className={styles.section}>
      <CardHeader className={styles.sectionHeader}>
        <CardTitle><h2 className={styles.sectionTitle}>{title}</h2></CardTitle>
        {actions}
      </CardHeader>
      <CardContent className={styles.sectionContent}>{children}</CardContent>
    </Card>
  )
}

export function SettingRow({ label, description, wide = false, children }: { label: string; description?: string; wide?: boolean; children: ReactNode }) {
  const id = useId()
  return (
    <FieldLabel.Provider value={id}>
      <div className={wide ? `${styles.row} ${styles.wide}` : styles.row} role="group" aria-labelledby={id}>
        <div className={styles.label}>
          <span id={id}>{label}</span>
          {description && <p className={styles.description}>{description}</p>}
        </div>
        <div className={styles.controls}>{children}</div>
      </div>
    </FieldLabel.Provider>
  )
}

export function SettingsChoices<T extends string>({ value, options, onChange, label }: {
  value: T; options: readonly (readonly [T, string])[]; onChange: (value: T) => void; label?: string
}) {
  const labelledBy = useContext(FieldLabel)
  return (
    <ToggleGroup type="single" value={value} aria-label={label} aria-labelledby={label ? undefined : labelledBy}
      onValueChange={(next) => { if (next) onChange(next as T) }}>
      {options.map(([id, title]) => <ToggleGroupItem key={id} value={id}>{title}</ToggleGroupItem>)}
    </ToggleGroup>
  )
}

// Radix reserves the empty value for its placeholder; map the optional/default choice internally.
const DEFAULT_OPTION = '__settings_default__'
export function SettingsSelect<T extends string>({ value, options, onChange, placeholder = 'Custom', label }: {
  value: T; options: readonly (readonly [T, string])[]; onChange: (value: T) => void; placeholder?: string; label?: string
}) {
  const labelledBy = useContext(FieldLabel)
  const known = options.some(([id]) => id === value)
  return (
    <Select value={known ? value || DEFAULT_OPTION : ''} onValueChange={(next) => onChange((next === DEFAULT_OPTION ? '' : next) as T)}>
      <SelectTrigger className={styles.select} aria-label={label} aria-labelledby={label ? undefined : labelledBy}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent position="popper">
        {options.map(([id, title]) => <SelectItem key={id} value={id || DEFAULT_OPTION}>{title}</SelectItem>)}
      </SelectContent>
    </Select>
  )
}

export function SettingsSwitch({ checked, onCheckedChange }: { checked: boolean; onCheckedChange: (checked: boolean) => void }) {
  const labelledBy = useContext(FieldLabel)
  return <Switch checked={checked} onCheckedChange={onCheckedChange} aria-labelledby={labelledBy} />
}

export function SettingsSwatches({ value, colors, onChange }: {
  value: string | null; colors: [string, string | null][]; onChange: (color: string | null) => void
}) {
  const id = useId()
  const custom = value !== null && !colors.some(([, color]) => color === value)
  return (
    <div className={styles.swatches}>
      {colors.map(([label, color]) => (
        <Button key={label} variant="outline" size="icon-sm" className={styles.swatch}
          style={{ background: color ?? 'var(--surface-2)' }} aria-label={label} title={label}
          aria-pressed={value === color} onClick={() => onChange(color)}>
          {value === color && <Check size={14} className={styles.swatchCheck} />}
        </Button>
      ))}
      <label htmlFor={id} className={styles.customColor} title="Custom color" data-selected={custom}>
        <Plus size={14} aria-hidden="true" />
        <input id={id} type="color" aria-label="Custom color" value={value ?? '#888888'} onChange={(event) => onChange(event.target.value)} />
      </label>
    </div>
  )
}

export function SettingsDetails({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Collapsible className={styles.details}>
      <CollapsibleTrigger asChild>
        <Button variant="ghost" size="sm" className={styles.detailsTrigger}>{title}<ChevronDown size={14} /></Button>
      </CollapsibleTrigger>
      <CollapsibleContent className={styles.detailsContent}>{children}</CollapsibleContent>
    </Collapsible>
  )
}
