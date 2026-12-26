import { CheckIcon, ChevronUpIcon, LoaderCircleIcon, PlusIcon, SparklesIcon, Trash2Icon, XIcon } from 'lucide-react'
import { useEffect, useImperativeHandle, useRef, useState, type ReactNode, type Ref } from 'react'
import { TYPE_LABELS, VARIANT_TYPES, listLines, typesToGenerate, pairFromLine, parseVariant, variantSummary, type Variant } from '../../../shared/cardTypes'
import { errorMessage, type Notify } from '../util'
import styles from '../css/CardTypes.module.css'
import { useCardTypeSettings } from './CardTypeSettings'
import { usePluginLabel, usePluginProvides, usePlugins } from '../plugins/info'
import { useHostFor } from '../plugins/host'
import { PluginView } from '../plugins/PluginBoundary'
import { useContributions } from '../plugins/registry'
import { useWhyMissing } from '../plugins/whyMissing'
import { CardTypeIcon, TYPE_HINTS } from './CardTypeIcon'
import { useDiscardQuestion } from './Modal'

type BuiltinType = Exclude<Variant['type'], 'plugin'>

/** The name of a card type of a plug-in: its label in the plug-in's manifest, or its kind while the plug-in is not there. */
function usePluginTypeLabel(): (variant: { plugin: string; kind: string }) => string {
  const infos = usePlugins()
  return (variant) => infos.find((i) => i.id === variant.plugin)?.cardTypes.find((t) => t.id === variant.kind)?.label ?? variant.kind
}

/** Whether a variant has nothing typed in yet: a new one left like that is simply dropped. */
function isBlank(v: Variant): boolean {
  if (v.type === 'plugin') return v.data === null || JSON.stringify(v.data) === '{}'
  return v.type !== 'reversed' && Object.entries(v).every(([key, value]) => key === 'type' || isEmpty(value))
}

function withoutEmptyRows(v: Variant): Variant {
  switch (v.type) {
    case 'choice':
      return { ...v, options: v.options.filter((option) => !isEmpty(option)) }
    case 'matching':
      return { ...v, pairs: v.pairs.filter((pair) => !isEmpty(pair)) }
    case 'ordering':
      return { ...v, steps: v.steps.filter((step) => !isEmpty(step)) }
    default:
      return v
  }
}

/** A new variant of a type, to fill in. */
function blank(type: BuiltinType): Variant {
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
    case 'reversed':
      return { type }
  }
}

export interface VariantsEditorHandle {
  /**
   * The variants to save, with the one still open taken over; a new one left empty is dropped. Null when the open one
   * is half filled in: it stays open and says what is missing. AI's suggestions are not part of it.
   */
  finish: () => Variant[] | null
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
  notify,
  ref
}: {
  front: string
  back: string
  variants: Variant[]
  onChange: (variants: Variant[]) => void
  notify: Notify
  ref?: Ref<VariantsEditorHandle>
}) {
  const [settings] = useCardTypeSettings()
  const canSuggest = usePluginProvides('cards.suggestVariants')
  const editableTypes = useContributions('cardType').filter(({ item }) => item.edit)
  /**
   * The tile open: one of the card's variants (an index in `variants`, or null for a new one), or one of AI's
   * suggestions (an index in `suggested`), to look at, change, and keep or discard.
   */
  const [editing, setEditing] = useState<{ from: 'card' | 'suggested'; index: number | null; start: Variant; draft: Variant; error: string | null } | null>(null)
  const [suggested, setSuggested] = useState<Variant[]>([])
  const [suggesting, setSuggesting] = useState(false)
  const errorRef = useRef<HTMLParagraphElement>(null)
  // also when the same error is shown again: the button that asked for it can be far from the form
  useEffect(() => {
    if (editing?.error) errorRef.current?.scrollIntoView({ block: 'nearest' })
  }, [editing])
  const formRef = useRef<HTMLDivElement>(null)
  const opened = editing?.start
  useEffect(() => {
    if (opened) formRef.current?.scrollIntoView({ block: 'nearest' })
  }, [opened])
  const canAsk = front.trim() !== '' && back.trim() !== ''

  /** The draft, checked; shows what is wrong and returns null when it cannot be studied. */
  const checked = (): Variant | null => {
    if (!editing) return null
    try {
      return parseVariant(withoutEmptyRows(editing.draft))
    } catch (e) {
      setEditing({ ...editing, error: errorMessage(e) })
      return null
    }
  }

  /** The card's variants with the open one in its place, or at the end when it is new. */
  const withOpen = (variant: Variant): Variant[] =>
    editing?.index == null ? [...variants, variant] : variants.map((v, i) => (i === editing.index ? variant : v))

  const save = (): void => {
    const variant = checked()
    if (!variant) return
    onChange(withOpen(variant))
    setEditing(null)
  }

  const finish = (): Variant[] | null => {
    if (editing?.from !== 'card') return variants
    if (editing.index === null && isBlank(editing.draft)) return variants
    const variant = checked()
    return variant && withOpen(variant)
  }
  useImperativeHandle(ref, () => ({ finish }))

  /** After a suggestion is kept or discarded, the next one opens: suggestions are gone through one by one. */
  const settle = (index: number, keep: Variant | null): void => {
    if (keep) onChange([...variants, keep])
    const rest = suggested.filter((_, i) => i !== index)
    setSuggested(rest)
    const next = Math.min(index, rest.length - 1)
    setEditing(next >= 0 ? { from: 'suggested', index: next, start: rest[next], draft: rest[next], error: null } : null)
  }

  // more suggestions join those still waiting; what is open stays open
  const suggest = (): void => {
    setSuggesting(true)
    window.api
      .suggestVariants(front, back, typesToGenerate(settings.enabled))
      .then((made) => setSuggested((waiting) => [...waiting, ...made]), (e) => notify(errorMessage(e), 'error'))
      .finally(() => setSuggesting(false))
  }

  const change = (draft: Variant): void => setEditing(editing && { ...editing, draft, error: null })

  /**
   * Opens another tile. The open one is taken over first when it can be studied (a suggestion keeps its changes,
   * still to keep or discard); a new one left empty is dropped; one half filled in stays open and says what is
   * missing.
   */
  const open = (from: 'card' | 'suggested', index: number | null, draft: Variant): void => {
    if (editing?.from === 'suggested') {
      const variant = checked()
      if (!variant) return
      setSuggested((all) => all.map((v, i) => (i === editing.index ? variant : v)))
    } else if (editing) {
      const next = finish()
      if (!next) return
      if (next !== variants) onChange(next)
    }
    setEditing({ from, index, start: draft, draft, error: null })
  }

  /** Removes one of the card's types, also while another tile is open. */
  const remove = (index: number): void => {
    onChange(variants.filter((_, i) => i !== index))
    if (editing?.from !== 'card') return
    if (editing.index === index) setEditing(null)
    else if (editing.index !== null && editing.index > index) setEditing({ ...editing, index: editing.index - 1 })
  }

  /** Drops one of the suggestions, also while another is open. */
  const drop = (index: number): void => {
    setSuggested((all) => all.filter((_, i) => i !== index))
    if (editing?.from !== 'suggested') return
    if (editing.index === index) setEditing(null)
    else if (editing.index !== null && editing.index > index) setEditing({ ...editing, index: editing.index - 1 })
  }

  const changed = editing !== null && JSON.stringify(editing.draft) !== JSON.stringify(editing.start)

  // a card is reversed once
  const hasReversed = variants.some((v) => v.type === 'reversed') || (editing?.from === 'card' && editing.draft.type === 'reversed')

  const cardForm = editing?.from === 'card' && (
    <VariantForm
      formRef={formRef}
      draft={editing.draft}
      error={editing.error}
      errorRef={errorRef}
      changed={changed}
      onChange={change}
      onCancel={() => setEditing(null)}
      onSave={save}
      saveLabel={editing.index === null ? 'Add' : 'Done'}
      onRemove={editing.index === null ? undefined : () => remove(editing.index!)}
    />
  )

  return (
    <div className={styles.editor}>
      {variants.length === 0 && suggested.length === 0 && !editing && (
        <p className={styles.empty}>Ask this card in other ways while studying: add a card type yourself{canSuggest ? ', or let the AI plug-in suggest some' : ''}.</p>
      )}

      <div className={styles.tiles}>
        {variants.map((variant, index) =>
          editing?.from === 'card' && editing.index === index ? (
            <div key={index}>{cardForm}</div>
          ) : (
            <VariantTile
              key={index}
              variant={variant}
              onOpen={() => open('card', index, variant)}
              actions={
                <button type="button" className="icon-button" title="Remove" onClick={() => remove(index)}>
                  <Trash2Icon size={15} />
                </button>
              }
            />
          )
        )}
        {editing?.from === 'card' && editing.index === null && cardForm}

        {suggested.map((variant, i) =>
          editing?.from === 'suggested' && editing.index === i ? (
            <VariantForm
              key={`s${i}`}
              formRef={formRef}
              draft={editing.draft}
              error={editing.error}
              errorRef={errorRef}
              changed={changed}
              onChange={change}
              suggested={`Suggestion ${i + 1} of ${suggested.length}`}
              onCancel={() => settle(i, null)}
              cancelLabel="Discard"
              onSave={() => {
                const kept = checked()
                if (kept) settle(i, kept)
              }}
              saveLabel={suggested.length > 1 ? 'Keep · next' : 'Keep'}
              onClose={() => setEditing(null)}
            />
          ) : (
            <VariantTile
              key={`s${i}`}
              variant={variant}
              suggested
              onOpen={() => open('suggested', i, variant)}
              actions={
                <>
                  <button type="button" className="icon-button" title="Discard" onClick={() => drop(i)}>
                    <XIcon size={15} />
                  </button>
                  <button
                    type="button"
                    className={styles.keep}
                    onClick={() => {
                      onChange([...variants, variant])
                      drop(i)
                    }}
                  >
                    <CheckIcon size={14} /> Keep
                  </button>
                </>
              }
            />
          )
        )}
      </div>

      {suggested.length > 1 && editing?.from !== 'suggested' && (
        <div className={styles.suggestBar}>
          <span>
            <SparklesIcon size={14} /> {suggested.length} suggestions · click one to look at it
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

      <div className={styles.addRow}>
        <span className={styles.addLabel}>{variants.length || editing ? 'Add another' : 'Add yourself'}</span>
        {VARIANT_TYPES.filter((type) => type !== 'reversed' || !hasReversed).map((type) => (
          <button
            key={type}
            type="button"
            className={styles.chip}
            title={TYPE_HINTS[type]}
            onClick={() => open('card', null, blank(type))}
          >
            <CardTypeIcon type={type} size={14} />
            {TYPE_LABELS[type]}
          </button>
        ))}
        {editableTypes.map(({ pluginId, item }) => (
          <button
            key={`${pluginId}/${item.id}`}
            type="button"
            className={styles.chip}
            title={TYPE_HINTS.plugin}
            onClick={() => open('card', null, { type: 'plugin', plugin: pluginId, kind: item.id, data: {} })}
          >
            <CardTypeIcon type="plugin" size={14} />
            {item.label}
          </button>
        ))}
      </div>
      {canSuggest && (
        <button
          type="button"
          className={styles.aiButton}
          disabled={suggesting || !canAsk}
          title={canAsk ? undefined : 'Fill in the front and back first'}
          onClick={suggest}
        >
          <span className={styles.aiIcon}>
            {suggesting ? <LoaderCircleIcon size={20} className={styles.spin} /> : <SparklesIcon size={20} />}
          </span>
          <span className={styles.aiText}>
            <b>{suggesting ? 'AI is making card types…' : suggested.length || variants.length ? 'Suggest more card types with AI' : 'Suggest card types with AI'}</b>
            <span>{canAsk ? 'Multiple choice, cloze, matching and more from your front and back' : 'Fill in the front and back first'}</span>
          </span>
        </button>
      )}
    </div>
  )
}

/** A variant at a glance: its type's icon and name, and what it asks. */
export function VariantTile({
  variant,
  actions,
  suggested,
  onOpen
}: {
  variant: Variant
  actions?: ReactNode
  suggested?: boolean
  /** Opens the tile to look at and change the variant. */
  onOpen?: () => void
}) {
  const label = usePluginTypeLabel()
  const name = variant.type === 'plugin' ? label(variant) : TYPE_LABELS[variant.type]
  return (
    <div className={`${styles.tile} ${suggested ? styles.tileSuggested : ''} ${onOpen ? styles.tileOpenable : ''}`}>
      {/* the whole tile opens it; the actions on the right are buttons of their own */}
      {onOpen && <button type="button" className={styles.tileOpen} aria-label={`Open ${name}`} onClick={onOpen} />}
      <span className={styles.tileIcon}>
        <CardTypeIcon type={variant.type} size={16} />
      </span>
      <span className={styles.tileText}>
        <span className={styles.tileLabel}>
          {name}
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
  formRef,
  draft,
  error,
  errorRef,
  changed,
  onChange,
  onCancel,
  onSave,
  saveLabel,
  cancelLabel = 'Cancel',
  suggested,
  onClose,
  onRemove
}: {
  formRef: Ref<HTMLDivElement>
  draft: Variant
  error: string | null
  errorRef: Ref<HTMLParagraphElement>
  changed: boolean
  onChange: (draft: Variant) => void
  onCancel: () => void
  onSave: () => void
  saveLabel: string
  cancelLabel?: string
  /** For a suggestion: where it is among them, e.g. "Suggestion 1 of 3". */
  suggested?: string
  /** Folds the tile again without deciding; Escape does the same. */
  onClose?: () => void
  /** Deletes the variant being edited. */
  onRemove?: () => void
}) {
  const label = usePluginTypeLabel()
  const { close, question } = useDiscardQuestion(changed, onClose ?? onCancel, suggested || onRemove ? 'your changes' : 'this card type')
  return (
    <div
      ref={formRef}
      className={`${styles.variantForm} ${suggested ? styles.formSuggested : ''}`}
      // Enter saves the variant, instead of submitting the card's form around it
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation()
          close()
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
          <span className={styles.tileLabel}>{draft.type === 'plugin' ? label(draft) : TYPE_LABELS[draft.type]}</span>
          <span className={styles.tileSummary}>{suggested ? `${suggested} · AI` : TYPE_HINTS[draft.type]}</span>
        </span>
        {onClose && (
          <button type="button" className="icon-button" title="Fold (Esc)" onClick={() => close()}>
            <ChevronUpIcon size={15} />
          </button>
        )}
      </div>
      <VariantFields draft={draft} onChange={onChange} />
      {error && (
        <p ref={errorRef} role="alert" className={styles.error}>
          {error}
        </p>
      )}
      {question && <div className={styles.formQuestion}>{question}</div>}
      <div className={styles.formActions}>
        {onRemove && (
          <button type="button" className={`icon-button ${styles.formRemove}`} title="Remove this type" onClick={onRemove}>
            <Trash2Icon size={15} />
          </button>
        )}
        <button type="button" onClick={onClose ? onCancel : () => close()}>
          {suggested && <XIcon size={14} />} {cancelLabel}
        </button>
        <button type="button" className="primary" onClick={onSave}>
          {suggested && <CheckIcon size={14} />} {saveLabel}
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

/** Whether a field, a list item or a list has nothing typed in yet; ticks alone do not count. */
const isEmpty = (value: unknown): boolean =>
  typeof value === 'string' ? !value.trim() : typeof value !== 'object' || value === null || Object.values(value).every(isEmpty)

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
    case 'reversed':
      return <span className={styles.fieldHint}>The card is also asked the other way round: its back is shown, and you recall its front.</span>
    case 'plugin':
      return <PluginFields draft={draft} onChange={onChange} />
  }
}

/** The fields a plug-in's own editor makes for its card type's data. */
function PluginFields({ draft, onChange }: { draft: Extract<Variant, { type: 'plugin' }>; onChange: (draft: Variant) => void }) {
  const type = useContributions('cardType').find((t) => t.pluginId === draft.plugin && t.item.id === draft.kind)
  const host = useHostFor()(draft.plugin)
  const plugin = usePluginLabel(draft.plugin)
  const whyMissing = useWhyMissing(draft.plugin, 'card type')
  if (!type) return whyMissing && <span className={styles.fieldHint}>This card type is from “{plugin}”. {whyMissing}</span>
  if (!type.item.edit) return <span className={styles.fieldHint}>This card type has no editor here: its data comes from the plug-in, an import or MCP.</span>
  return <PluginView pluginId={type.pluginId} render={type.item.edit} props={{ data: draft.data, onChange: (data: unknown) => onChange({ ...draft, data }), host }} />
}
