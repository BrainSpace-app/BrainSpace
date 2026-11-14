import { useState } from 'react'
import { TYPE_LABELS, VARIANT_TYPES, parseVariant, variantSummary, type Variant, type VariantType } from '../../../shared/cardTypes'
import { errorMessage, type Notify } from '../util'
import styles from '../css/CardTypes.module.css'
import { useCardTypeSettings } from './CardTypeSettings'

/** A new variant of a type, to fill in. */
function blank(type: VariantType): Variant {
  switch (type) {
    case 'choice':
      return { type, question: '', options: [{ text: '', correct: true }, { text: '', correct: false }, { text: '', correct: false }] }
    case 'trueFalse':
      return { type, statement: '', correct: true }
    case 'matching':
      return { type, prompt: '', pairs: [{ left: '', right: '' }, { left: '', right: '' }, { left: '', right: '' }] }
    case 'cloze':
      return { type, text: '' }
    case 'ordering':
      return { type, prompt: '', steps: ['', '', ''] }
    case 'typed':
      return { type, question: '', answer: '' }
  }
}

/**
 * A card's variants: other ways to ask it while studying (shared/cardTypes.ts). Each is added and edited by hand, or
 * suggested by Claude from the card's front and back, and kept or discarded before the card is saved.
 */
export function VariantsEditor({
  front,
  back,
  variants,
  onChange,
  notify
}: {
  front: string
  back: string
  variants: Variant[]
  onChange: (variants: Variant[]) => void
  notify: Notify
}) {
  const [settings] = useCardTypeSettings()
  /** The variant being edited: its index, or `variants.length` for a new one. */
  const [editing, setEditing] = useState<{ index: number; draft: Variant; error: string | null } | null>(null)
  const [suggested, setSuggested] = useState<Variant[]>([])
  const [suggesting, setSuggesting] = useState(false)

  const save = (): void => {
    if (!editing) return
    try {
      const variant = parseVariant(editing.draft)
      const next = [...variants]
      next[editing.index] = variant
      onChange(next)
      setEditing(null)
    } catch (e) {
      setEditing({ ...editing, error: errorMessage(e) })
    }
  }

  const suggest = (): void => {
    setSuggesting(true)
    // the types the learner studies with, or all when none is chosen
    const types = settings.enabled.length ? settings.enabled : [...VARIANT_TYPES]
    window.api
      .suggestVariants(front, back, types)
      .then(setSuggested, (e) => notify(errorMessage(e), 'error'))
      .finally(() => setSuggesting(false))
  }

  const keep = (variant: Variant): void => {
    onChange([...variants, variant])
    setSuggested((s) => s.filter((v) => v !== variant))
  }

  return (
    <div className={styles.editor}>
      <div className={styles.editorHead}>
        <span>
          Variants <em className="hint">optional · other ways to ask this card while studying</em>
        </span>
        <div className={styles.headActions}>
          <select
            aria-label="Add a variant"
            value=""
            onChange={(e) => {
              const type = e.target.value as VariantType
              if (type) setEditing({ index: variants.length, draft: blank(type), error: null })
            }}
          >
            <option value="">Add…</option>
            {VARIANT_TYPES.map((type) => (
              <option key={type} value={type}>
                {TYPE_LABELS[type]}
              </option>
            ))}
          </select>
          <button type="button" disabled={suggesting || !front.trim() || !back.trim()} onClick={suggest} title="Claude suggests variants from the front and back">
            {suggesting ? 'Asking Claude…' : 'Suggest with Claude'}
          </button>
        </div>
      </div>

      {variants.length > 0 && (
        <ul className={styles.variantList}>
          {variants.map((variant, index) => (
            <li key={index} className={styles.variantRow}>
              <span className={styles.typeTag}>{TYPE_LABELS[variant.type]}</span>
              <span className={styles.summary}>{variantSummary(variant)}</span>
              <button type="button" onClick={() => setEditing({ index, draft: variant, error: null })}>
                Edit
              </button>
              <button type="button" onClick={() => onChange(variants.filter((_, i) => i !== index))}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}

      {suggested.length > 0 && (
        <div className={styles.suggested}>
          <div className={styles.editorHead}>
            <span>Suggested by Claude</span>
            <div className="row-actions">
              <button type="button" onClick={() => setSuggested([])}>
                Discard all
              </button>
              <button
                type="button"
                className="primary"
                onClick={() => {
                  onChange([...variants, ...suggested])
                  setSuggested([])
                }}
              >
                Keep all
              </button>
            </div>
          </div>
          <ul className={styles.variantList}>
            {suggested.map((variant, i) => (
              <li key={i} className={styles.variantRow}>
                <span className={styles.typeTag}>{TYPE_LABELS[variant.type]}</span>
                <span className={styles.summary}>{variantSummary(variant)}</span>
                <button type="button" onClick={() => setSuggested((s) => s.filter((v) => v !== variant))}>
                  Discard
                </button>
                <button type="button" onClick={() => keep(variant)}>
                  Keep
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {editing && (
        <div
          className={styles.variantForm}
          // Enter in a field saves the variant, instead of submitting the card's form around it
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey && (e.target as HTMLElement).tagName === 'INPUT') {
              e.preventDefault()
              save()
            }
          }}
        >
          <strong>{TYPE_LABELS[editing.draft.type]}</strong>
          <VariantFields draft={editing.draft} onChange={(draft) => setEditing({ ...editing, draft, error: null })} />
          {editing.error && <p className={styles.error}>{editing.error}</p>}
          <div className="row-actions">
            <button type="button" onClick={() => setEditing(null)}>
              Cancel
            </button>
            <button type="button" className="primary" onClick={save}>
              {editing.index < variants.length ? 'Update variant' : 'Add variant'}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

/** A list of text items that can grow and shrink. */
function ItemList<T>({
  items,
  min,
  onChange,
  make,
  render,
  addLabel
}: {
  items: T[]
  min: number
  onChange: (items: T[]) => void
  make: () => T
  render: (item: T, set: (item: T) => void, index: number) => React.ReactNode
  addLabel: string
}) {
  return (
    <div className={styles.items}>
      {items.map((item, i) => (
        <div key={i} className={styles.item}>
          {render(item, (next) => onChange(items.map((old, j) => (j === i ? next : old))), i)}
          <button type="button" className="icon-button" title="Remove" disabled={items.length <= min} onClick={() => onChange(items.filter((_, j) => j !== i))}>
            ×
          </button>
        </div>
      ))}
      {items.length < 12 && (
        <button type="button" className={styles.addItem} onClick={() => onChange([...items, make()])}>
          {addLabel}
        </button>
      )}
    </div>
  )
}

function VariantFields({ draft, onChange }: { draft: Variant; onChange: (draft: Variant) => void }) {
  switch (draft.type) {
    case 'choice':
      return (
        <>
          <input placeholder="Question (empty: the card's front)" value={draft.question} onChange={(e) => onChange({ ...draft, question: e.target.value })} />
          <span className="muted small">Tick the right options; one or several may be right.</span>
          <ItemList
            items={draft.options}
            min={2}
            addLabel="Add option"
            make={() => ({ text: '', correct: false })}
            onChange={(options) => onChange({ ...draft, options })}
            render={(option, set, i) => (
              <>
                <input type="checkbox" aria-label={`Option ${i + 1} is right`} checked={option.correct} onChange={(e) => set({ ...option, correct: e.target.checked })} />
                <input placeholder={`Option ${i + 1}`} value={option.text} onChange={(e) => set({ ...option, text: e.target.value })} />
              </>
            )}
          />
        </>
      )
    case 'trueFalse':
      return (
        <>
          <input placeholder="Statement" value={draft.statement} onChange={(e) => onChange({ ...draft, statement: e.target.value })} />
          <div className="row-actions">
            {[true, false].map((value) => (
              <label key={String(value)} className={styles.inline}>
                <input type="radio" checked={draft.correct === value} onChange={() => onChange({ ...draft, correct: value })} />
                {value ? 'True' : 'False'}
              </label>
            ))}
          </div>
        </>
      )
    case 'matching':
      return (
        <>
          <input placeholder="Task (optional), e.g. Match each enzyme with its step" value={draft.prompt} onChange={(e) => onChange({ ...draft, prompt: e.target.value })} />
          <ItemList
            items={draft.pairs}
            min={2}
            addLabel="Add pair"
            make={() => ({ left: '', right: '' })}
            onChange={(pairs) => onChange({ ...draft, pairs })}
            render={(pair, set, i) => (
              <>
                <input placeholder={`Item ${i + 1}`} value={pair.left} onChange={(e) => set({ ...pair, left: e.target.value })} />
                <span aria-hidden>↔</span>
                <input placeholder="belongs to" value={pair.right} onChange={(e) => set({ ...pair, right: e.target.value })} />
              </>
            )}
          />
        </>
      )
    case 'cloze':
      return (
        <>
          <textarea rows={3} placeholder="The {{mitochondrion}} makes {{ATP}}." value={draft.text} onChange={(e) => onChange({ ...draft, text: e.target.value })} />
          <span className="muted small">Put each gap in double braces: {'{{answer}}'}.</span>
        </>
      )
    case 'ordering':
      return (
        <>
          <input placeholder="Task (optional), e.g. Put the phases of mitosis in order" value={draft.prompt} onChange={(e) => onChange({ ...draft, prompt: e.target.value })} />
          <span className="muted small">Write the steps in the right order; they are shuffled while studying.</span>
          <ItemList
            items={draft.steps}
            min={3}
            addLabel="Add step"
            make={() => ''}
            onChange={(steps) => onChange({ ...draft, steps })}
            render={(step, set, i) => <input placeholder={`Step ${i + 1}`} value={step} onChange={(e) => set(e.target.value)} />}
          />
        </>
      )
    case 'typed':
      return (
        <>
          <input placeholder="Question (empty: the card's front)" value={draft.question} onChange={(e) => onChange({ ...draft, question: e.target.value })} />
          <input placeholder="Expected answer, short" value={draft.answer} onChange={(e) => onChange({ ...draft, answer: e.target.value })} />
        </>
      )
  }
}
