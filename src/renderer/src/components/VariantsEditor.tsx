import { CheckIcon, LoaderCircleIcon, PencilIcon, PlusIcon, SparklesIcon, Trash2Icon, XIcon } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { TYPE_LABELS, VARIANT_TYPES, listLines, typesToGenerate, pairFromLine, parseVariant, variantSummary, type Variant, type VariantType } from '../../../shared/cardTypes'
import { errorMessage, type Notify } from '../util'
import styles from '../css/CardTypes.module.css'
import { useCardTypeSettings } from './CardTypeSettings'
import { CardTypeIcon, TYPE_HINTS } from './CardTypeIcon'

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
 * A card's other types (variants, shared/cardTypes.ts) as tiles: add one by hand with the type chips, or let AI
 * suggest some, which are kept or discarded one by one. Each tile opens into its few fields to edit.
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
  /** The tile open for editing: an index in `variants`, or `variants.length` for a new one. */
  const [editing, setEditing] = useState<{ index: number; draft: Variant; error: string | null } | null>(null)
  const [suggested, setSuggested] = useState<Variant[]>([])
  const [suggesting, setSuggesting] = useState(false)
  const canAsk = front.trim() !== '' && back.trim() !== ''

  const save = (): void => {
    if (!editing) return
    try {
      const next = [...variants]
      next[editing.index] = parseVariant(editing.draft)
      onChange(next)
      setEditing(null)
    } catch (e) {
      setEditing({ ...editing, error: errorMessage(e) })
    }
  }

  const suggest = (): void => {
    setSuggesting(true)
    window.api
      .suggestVariants(front, back, typesToGenerate(settings.enabled))
      .then(setSuggested, (e) => notify(errorMessage(e), 'error'))
      .finally(() => setSuggesting(false))
  }

  const form = editing && (
    <VariantForm
      draft={editing.draft}
      error={editing.error}
      isNew={editing.index >= variants.length}
      onChange={(draft) => setEditing({ ...editing, draft, error: null })}
      onCancel={() => setEditing(null)}
      onSave={save}
    />
  )

  return (
    <div className={styles.editor}>
      {variants.length === 0 && suggested.length === 0 && !editing && (
        <p className={styles.empty}>Ask this card in other ways while studying. Add a type below, or let AI suggest some.</p>
      )}

      <div className={styles.tiles}>
        {variants.map((variant, index) =>
          editing?.index === index ? (
            <div key={index}>{form}</div>
          ) : (
            <VariantTile
              key={index}
              variant={variant}
              actions={
                <>
                  <button type="button" className="icon-button" title="Edit" onClick={() => setEditing({ index, draft: variant, error: null })}>
                    <PencilIcon size={15} />
                  </button>
                  <button type="button" className="icon-button" title="Remove" onClick={() => onChange(variants.filter((_, i) => i !== index))}>
                    <Trash2Icon size={15} />
                  </button>
                </>
              }
            />
          )
        )}
        {editing && editing.index >= variants.length && form}

        {suggested.map((variant, i) => (
          <VariantTile
            key={`s${i}`}
            variant={variant}
            suggested
            actions={
              <>
                <button type="button" className="icon-button" title="Discard" onClick={() => setSuggested((s) => s.filter((v) => v !== variant))}>
                  <XIcon size={15} />
                </button>
                <button
                  type="button"
                  className={styles.keep}
                  onClick={() => {
                    onChange([...variants, variant])
                    setSuggested((s) => s.filter((v) => v !== variant))
                  }}
                >
                  <CheckIcon size={14} /> Keep
                </button>
              </>
            }
          />
        ))}
      </div>

      {suggested.length > 1 && (
        <div className={styles.suggestBar}>
          <span>
            <SparklesIcon size={14} /> {suggested.length} suggestions
          </span>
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
      )}

      {!editing && (
        <div className={styles.addRow}>
          <div className={styles.chips}>
            {VARIANT_TYPES.map((type) => (
              <button
                key={type}
                type="button"
                className={styles.chip}
                title={`Add: ${TYPE_HINTS[type]}`}
                onClick={() => setEditing({ index: variants.length, draft: blank(type), error: null })}
              >
                <CardTypeIcon type={type} size={14} />
                {TYPE_LABELS[type]}
              </button>
            ))}
          </div>
          <button
            type="button"
            className={styles.aiButton}
            disabled={suggesting || !canAsk}
            title={canAsk ? 'AI suggests card types from the front and back' : 'Fill in the front and back first'}
            onClick={suggest}
          >
            {suggesting ? <LoaderCircleIcon size={15} className={styles.spin} /> : <SparklesIcon size={15} />}
            {suggesting ? 'Thinking…' : 'Suggest with AI'}
          </button>
        </div>
      )}
    </div>
  )
}

/** A variant at a glance: its type's icon and name, and what it asks. */
export function VariantTile({ variant, actions, suggested }: { variant: Variant; actions?: ReactNode; suggested?: boolean }) {
  return (
    <div className={`${styles.tile} ${suggested ? styles.tileSuggested : ''}`}>
      <span className={styles.tileIcon}>
        <CardTypeIcon type={variant.type} size={16} />
      </span>
      <span className={styles.tileText}>
        <span className={styles.tileLabel}>
          {TYPE_LABELS[variant.type]}
          {suggested && <em> · suggested</em>}
        </span>
        <span className={styles.tileSummary}>{variantSummary(variant)}</span>
      </span>
      {actions && <span className={styles.tileActions}>{actions}</span>}
    </div>
  )
}

/** The fields of one variant, in a tile opened for editing. Enter in a field saves it. */
function VariantForm({
  draft,
  error,
  isNew,
  onChange,
  onCancel,
  onSave
}: {
  draft: Variant
  error: string | null
  isNew: boolean
  onChange: (draft: Variant) => void
  onCancel: () => void
  onSave: () => void
}) {
  return (
    <div
      className={styles.variantForm}
      // Enter saves the variant, instead of submitting the card's form around it
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation()
          onCancel()
        }
        if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey && (e.target as HTMLElement).tagName === 'INPUT') {
          e.preventDefault()
          onSave()
        }
      }}
    >
      <div className={styles.formHead}>
        <span className={styles.tileIcon}>
          <CardTypeIcon type={draft.type} size={16} />
        </span>
        <span className={styles.tileText}>
          <span className={styles.tileLabel}>{TYPE_LABELS[draft.type]}</span>
          <span className={styles.tileSummary}>{TYPE_HINTS[draft.type]}</span>
        </span>
      </div>
      <VariantFields draft={draft} onChange={onChange} />
      {error && <p className={styles.error}>{error}</p>}
      <div className={styles.formActions}>
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="primary" onClick={onSave}>
          {isNew ? 'Add' : 'Done'}
        </button>
      </div>
    </div>
  )
}

/** A list of fields that can grow and shrink. */
function ItemList<T>({
  items,
  min,
  onChange,
  make,
  render,
  addLabel,
  fromLine
}: {
  items: T[]
  min: number
  onChange: (items: T[]) => void
  make: () => T
  render: (item: T, set: (item: T) => void, index: number) => ReactNode
  addLabel: string
  /** Turns a pasted line into an item: a list pasted into a field becomes one item per line. */
  fromLine: (line: string) => T
}) {
  /** Several pasted lines fill this item and the empty ones after it, and add more as needed (at most 12). */
  const paste = (at: number, text: string): boolean => {
    const lines = listLines(text)
    if (lines.length < 2) return false
    const next = [...items]
    let i = at
    for (const line of lines) {
      while (i < next.length && i !== at && !isEmpty(next[i])) i++
      if (i >= 12) break
      next[i] = fromLine(line)
      i++
    }
    onChange(next)
    return true
  }
  return (
    <div className={styles.items}>
      {items.map((item, i) => (
        <div
          key={i}
          className={styles.item}
          onPaste={(e) => {
            if ((e.target as HTMLElement).tagName === 'INPUT' && paste(i, e.clipboardData.getData('text/plain'))) e.preventDefault()
          }}
        >
          {render(item, (next) => onChange(items.map((old, j) => (j === i ? next : old))), i)}
          {items.length > min && (
            <button type="button" className="icon-button" title="Remove" onClick={() => onChange(items.filter((_, j) => j !== i))}>
              <XIcon size={14} />
            </button>
          )}
        </div>
      ))}
      {items.length < 12 && (
        <button type="button" className={styles.addItem} onClick={() => onChange([...items, make()])}>
          <PlusIcon size={14} /> {addLabel}
        </button>
      )}
    </div>
  )
}

/** Whether a list item has nothing typed in yet. */
const isEmpty = (item: unknown): boolean =>
  typeof item === 'string' ? !item.trim() : Object.values(item as Record<string, unknown>).every((v) => typeof v !== 'string' || !v.trim())

const OPTIONAL_QUESTION = "Question · empty asks the card's front"

function VariantFields({ draft, onChange }: { draft: Variant; onChange: (draft: Variant) => void }) {
  switch (draft.type) {
    case 'choice':
      return (
        <>
          <input autoFocus placeholder={OPTIONAL_QUESTION} value={draft.question} onChange={(e) => onChange({ ...draft, question: e.target.value })} />
          <span className={styles.fieldHint}>
            Tick every right answer; several can be right. Paste a list to fill in several options at once.
          </span>
          <ItemList
            items={draft.options}
            min={2}
            addLabel="Option"
            make={() => ({ text: '', correct: false })}
            fromLine={(text) => ({ text, correct: false })}
            onChange={(options) => onChange({ ...draft, options })}
            render={(option, set, i) => (
              <>
                <button
                  type="button"
                  role="checkbox"
                  className={`${styles.tick} ${option.correct ? styles.ticked : ''}`}
                  aria-checked={option.correct}
                  aria-label={`Option ${i + 1} is right`}
                  title={option.correct ? 'Right · click to make it wrong' : 'Wrong · click to make it right'}
                  onClick={() => set({ ...option, correct: !option.correct })}
                >
                  {option.correct && <CheckIcon size={13} strokeWidth={3} />}
                </button>
                <input
                  className={option.correct ? styles.rightText : ''}
                  placeholder={`Option ${i + 1}`}
                  value={option.text}
                  onChange={(e) => set({ ...option, text: e.target.value })}
                />
              </>
            )}
          />
        </>
      )
    case 'trueFalse':
      return (
        <>
          <input autoFocus placeholder="A statement that is clearly true or false" value={draft.statement} onChange={(e) => onChange({ ...draft, statement: e.target.value })} />
          <div className={styles.segment}>
            {[true, false].map((value) => (
              <button
                key={String(value)}
                type="button"
                aria-pressed={draft.correct === value}
                className={draft.correct === value ? styles.segmentOn : ''}
                onClick={() => onChange({ ...draft, correct: value })}
              >
                {value ? <CheckIcon size={14} /> : <XIcon size={14} />}
                {value ? 'True' : 'False'}
              </button>
            ))}
          </div>
        </>
      )
    case 'matching':
      return (
        <>
          <input placeholder="Task · optional, e.g. Match each enzyme with its step" value={draft.prompt} onChange={(e) => onChange({ ...draft, prompt: e.target.value })} />
          <ItemList
            items={draft.pairs}
            min={2}
            addLabel="Pair"
            make={() => ({ left: '', right: '' })}
            fromLine={pairFromLine}
            onChange={(pairs) => onChange({ ...draft, pairs })}
            render={(pair, set, i) => (
              <>
                <input autoFocus={i === 0} placeholder="Term" value={pair.left} onChange={(e) => set({ ...pair, left: e.target.value })} />
                <span className={styles.pairArrow} aria-hidden>
                  ↔
                </span>
                <input placeholder="belongs to" value={pair.right} onChange={(e) => set({ ...pair, right: e.target.value })} />
              </>
            )}
          />
        </>
      )
    case 'cloze':
      return (
        <>
          <textarea autoFocus rows={3} placeholder="The {{mitochondrion}} makes {{ATP}}." value={draft.text} onChange={(e) => onChange({ ...draft, text: e.target.value })} />
          <span className={styles.fieldHint}>Put each gap in double braces: {'{{answer}}'}</span>
        </>
      )
    case 'ordering':
      return (
        <>
          <input placeholder="Task · optional, e.g. Put the phases of mitosis in order" value={draft.prompt} onChange={(e) => onChange({ ...draft, prompt: e.target.value })} />
          <ItemList
            items={draft.steps}
            min={3}
            addLabel="Step"
            make={() => ''}
            fromLine={(line) => line}
            onChange={(steps) => onChange({ ...draft, steps })}
            render={(step, set, i) => (
              <>
                <span className={styles.stepNumber}>{i + 1}</span>
                <input autoFocus={i === 0} placeholder={i === 0 ? 'First step' : `Step ${i + 1}`} value={step} onChange={(e) => set(e.target.value)} />
              </>
            )}
          />
          <span className={styles.fieldHint}>In the right order; they are shuffled while studying. Paste a list to fill in all steps.</span>
        </>
      )
    case 'typed':
      return (
        <>
          <input placeholder={OPTIONAL_QUESTION} value={draft.question} onChange={(e) => onChange({ ...draft, question: e.target.value })} />
          <input autoFocus placeholder="Expected answer, short" value={draft.answer} onChange={(e) => onChange({ ...draft, answer: e.target.value })} />
        </>
      )
  }
}
