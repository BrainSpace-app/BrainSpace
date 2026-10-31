import type { DeckInfo } from '../../../shared/api'
import { displayPath } from '../decks'

const INDENT = '    '

/**
 * A deck dropdown that shows subdecks indented below their parent.
 * With `noneLabel`, the first option stands for "no deck" (e.g. "All decks") and selects null.
 */
export function DeckSelect({
  decks,
  value,
  onChange,
  noneLabel,
  exclude
}: {
  decks: DeckInfo[]
  value: number | null
  onChange: (id: number | null) => void
  noneLabel?: string
  /** Decks that cannot be chosen, e.g. a deck's own subdecks when moving it. */
  exclude?: Set<number>
}) {
  return (
    <select value={value ?? ''} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}>
      {noneLabel !== undefined && <option value="">{noneLabel}</option>}
      {decks.map((d) => (
        <option key={d.id} value={d.id} disabled={exclude?.has(d.id)} title={displayPath(d.path)}>
          {INDENT.repeat(d.depth) + d.name}
        </option>
      ))}
    </select>
  )
}
