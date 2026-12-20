import tagStyles from '../css/TagInput.module.css'
import styles from '../css/CardTypes.module.css'
import type { LexicalEditor } from 'lexical'
import { ArrowLeftIcon, CheckIcon, LoaderCircleIcon, RectangleHorizontalIcon, SlidersHorizontalIcon, SparklesIcon, TriangleAlertIcon } from 'lucide-react'
import { Suspense, lazy, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { flushSync } from 'react-dom'
import type { DeckInfo } from '../../../shared/api'
import { joinVariants, plainText, typesToGenerate, type Variant } from '../../../shared/cardTypes'
import { useRun } from '../hooks'
import { isMobile, keys } from '../platform'
import { usePluginProvides } from '../plugins/info'
import { useSetting } from '../settings'
import { errorMessage, plural, type Notify } from '../util'
import { useCardTypeSettings } from './CardTypeSettings'
import { CardTypeIcon } from './CardTypeIcon'
import { DeckSelect } from './DeckSelect'
import { FieldInput } from './FieldInput.lazy'
import { Modal, useDiscardQuestion } from './Modal'
import { TagInput } from './TagInput'
import { Label } from './shadcn/label'
import { Switch } from './shadcn/switch'
import type { VariantsEditorHandle } from './VariantsEditor'

// loaded when first shown: adding plain cards needs none of it
const VariantsEditor = lazy(() => import('./VariantsEditor').then((m) => ({ default: m.VariantsEditor })))

const FORM_ID = 'add-cards-form'

/** How the learner likes to add cards; kept for next time. */
interface AddPrefs {
  /** Advanced also shows tags and the card's other types. */
  advanced: boolean
}
const readPrefs = (stored: unknown): AddPrefs => {
  const s = (stored && typeof stored === 'object' ? stored : {}) as Partial<AddPrefs>
  return { advanced: s.advanced === true }
}

/** A card added in this dialog, with what AI is doing for it. */
interface Added {
  id: number
  front: string
  back: string
  variants: Variant[]
  ai: 'working' | 'done' | 'failed' | 'off'
  /** The types AI made, once it is done: an open review takes them in. */
  made?: Variant[]
}

/**
 * Adds cards one after another over the current page; the deck can be switched in between. Simple asks only for the
 * front and back. With "Automatically add other card types" on, each added card gets more card types from AI in the background; they are
 * saved with it, and can be looked at and changed afterwards, but need not be.
 */
export function AddCardsDialog({
  decks,
  deckId: initialDeckId,
  onAdded,
  onClose,
  notify
}: {
  decks: DeckInfo[]
  deckId: number
  /** Called after each added card, so counts can be refreshed. */
  onAdded: () => void
  onClose: () => void
  notify: Notify
}) {
  const [prefs, setPrefs] = useSetting('addCards', readPrefs)
  const [cardTypes, changeCardTypes] = useCardTypeSettings()
  // the switch in Settings › Card types; off, the dialog shows no card types at all
  const canSuggest = usePluginProvides('cards.suggestVariants')
  const ai = cardTypes.on && cardTypes.autoAi && canSuggest
  const [deckId, setDeckId] = useState(initialDeckId)
  const [front, setFront] = useState('')
  const [back, setBack] = useState('')
  const [tags, setTags] = useState('')
  const [variants, setVariants] = useState<Variant[]>([])
  const [added, setAdded] = useState<Added[]>([])
  /** The added card whose types are open to look at and change. */
  const [reviewing, setReviewing] = useState<number | null>(null)
  const frontRef = useRef<LexicalEditor | null>(null)
  const typesRef = useRef<VariantsEditorHandle>(null)
  const run = useRun(notify)
  const ready = front.trim() !== '' && back.trim() !== ''
  // a card being written; the tags stay from card to card, so they alone are not one
  const writing = front.trim() !== '' || back.trim() !== '' || variants.length > 0
  const { close, question } = useDiscardQuestion(writing, onClose, 'this card')

  const update = (id: number, change: Partial<Added>): void => setAdded((list) => list.map((a) => (a.id === id ? { ...a, ...change } : a)))
  /**
   * Lets AI make more types for a card just added, and saves them with it. Meanwhile the card can be reviewed and
   * changed: AI's types join what it has by then. Goes on if the dialog closes.
   */
  const generate = (card: Added): void => {
    window.api
      .suggestVariants(card.front, card.back, typesToGenerate(cardTypes.enabled))
      .then(async (made) => {
        // joined with the types the card has by now, in this dialog or in the card editor
        const all = await window.api.addCardVariants(card.id, made)
        update(card.id, all ? { variants: all, made, ai: 'done' } : { ai: 'failed' })
      })
      .catch((e) => {
        update(card.id, { ai: 'failed' })
        notify(`AI card types: ${errorMessage(e)}`, 'error')
      })
  }

  const submit = (e?: FormEvent): void => {
    e?.preventDefault()
    if (!ready) return
    const types = typesRef.current ? typesRef.current.finish() : variants
    const own = prefs.advanced && cardTypes.on ? types : []
    if (!own) return
    void run(async () => {
      const card = await window.api.addCard({ deckId, front, back, tags: prefs.advanced ? tags : '', variants: own })
      const entry: Added = { id: card.id, front, back, variants: own, ai: ai ? 'working' : 'off' }
      setAdded((list) => [entry, ...list].slice(0, 20))
      if (ai) generate(entry)
      // emptied before Front takes the focus: an import into the same editor would cancel a focus still pending
      flushSync(() => {
        setFront('')
        setBack('')
        setVariants([])
      })
      onAdded()
      frontRef.current?.focus()
    })
  }

  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) submit()
  }

  const review = added.find((a) => a.id === reviewing)
  if (review)
    return (
      <ReviewTypes
        card={review}
        notify={notify}
        onBack={() => setReviewing(null)}
        onSave={(next) =>
          run(async () => {
            await window.api.setCardVariants(review.id, next)
            update(review.id, { variants: next })
            setReviewing(null)
          })
        }
        onClose={onClose}
        writing={writing}
      />
    )

  return (
    <Modal
      title="Add cards"
      wide
      onClose={() => close()}
      keepOpen={writing}
      notice={question}
      footer={
        <>
          <span className="muted small">{added.length > 0 ? `${plural(added.length, 'card')} added` : isMobile ? '' : `${keys('⌘↵')} adds the card`}</span>
          <span className="spacer" />
          <button onClick={() => close()}>Done</button>
          <button type="submit" form={FORM_ID} className="primary" disabled={!ready}>
            Add card
          </button>
        </>
      }
    >
      <div className={styles.toolbar}>
        <div className={styles.segment} role="radiogroup" aria-label="Form">
          <button type="button" role="radio" aria-checked={!prefs.advanced} className={!prefs.advanced ? styles.segmentOn : ''} onClick={() => setPrefs({ ...prefs, advanced: false })}>
            <RectangleHorizontalIcon size={14} /> Simple
          </button>
          <button type="button" role="radio" aria-checked={prefs.advanced} className={prefs.advanced ? styles.segmentOn : ''} onClick={() => setPrefs({ ...prefs, advanced: true })}>
            <SlidersHorizontalIcon size={14} /> Advanced
          </button>
        </div>
        {cardTypes.on && canSuggest && (
          <Label className={`${styles.aiSwitch} ${ai ? styles.aiSwitchOn : ''}`} title="For each card you add, AI adds other card types (multiple choice, cloze, …) with the AI plug-in">
            <SparklesIcon size={15} />
            Automatically add other card types
            <Switch checked={ai} onCheckedChange={(autoAi) => changeCardTypes({ autoAi })} />
          </Label>
        )}
      </div>

      <form id={FORM_ID} className="form-grid" onSubmit={submit} onKeyDown={onKeyDown}>
        <label>
          Deck
          <DeckSelect decks={decks} value={deckId} onChange={(id) => id !== null && setDeckId(id)} />
        </label>
        <FieldInput label="Front" value={front} onChange={setFront} notify={notify} editorRef={frontRef} autoFocus />
        <FieldInput label="Back" value={back} onChange={setBack} notify={notify} />
        {prefs.advanced && (
          <>
            <div className={tagStyles.field}>
              <span>
                Tags <em className="hint">optional</em>
              </span>
              <TagInput value={tags} onChange={setTags} />
            </div>
            {cardTypes.on && (
              <div className={styles.section}>
                <span className={styles.sectionTitle}>
                  Card types <em className="hint">optional{ai ? ' · AI adds more when you add the card' : ''}</em>
                </span>
                <Suspense fallback={null}>
                  {/* a new one for each card: nothing left open or suggested goes on to the next */}
                  <VariantsEditor key={added[0]?.id} ref={typesRef} front={front} back={back} variants={variants} onChange={setVariants} notify={notify} />
                </Suspense>
              </div>
            )}
          </>
        )}
      </form>

      {added.length > 0 && (
        <div className={styles.recent}>
          <span className={styles.recentTitle}>Just added</span>
          {added.slice(0, 3).map((card) => (
            <div key={card.id} className={styles.recentRow}>
              <span className={styles.recentFront}>{plainText(card.front) || '…'}</span>
              <span className={styles.recentTypes}>
                {card.ai === 'working' ? (
                  <span className={styles.working}>
                    <LoaderCircleIcon size={14} className={styles.spin} /> AI makes card types…
                  </span>
                ) : card.ai === 'failed' && !card.variants.length ? (
                  <span className={styles.failed}>
                    <TriangleAlertIcon size={14} /> No AI card types
                  </span>
                ) : card.variants.length ? (
                  card.variants.map((v, i) => (
                    <span key={i} className={styles.typeDot} title={v.type}>
                      <CardTypeIcon type={v.type} size={13} />
                    </span>
                  ))
                ) : (
                  <span className="muted small">Basic card</span>
                )}
              </span>
              {/* also while AI works: its types join the review when they come */}
              <button type="button" className={styles.reviewButton} onClick={() => setReviewing(card.id)}>
                {card.variants.length ? `${plural(card.variants.length, 'type')} · Review` : card.ai === 'working' ? 'Open' : 'Add types'}
              </button>
            </div>
          ))}
        </div>
      )}
    </Modal>
  )
}

/** The types of a card just added, to look at and change; saving replaces them. */
export function ReviewTypes({
  card,
  notify,
  onBack,
  onSave,
  onClose,
  writing
}: {
  card: Added
  notify: Notify
  onBack: () => void
  onSave: (variants: Variant[]) => void
  onClose: () => void
  /** The next card is being written behind this view: closing the dialog would lose it too. */
  writing: boolean
}) {
  const [variants, setVariants] = useState(card.variants)
  const typesRef = useRef<VariantsEditorHandle>(null)
  // changed here, not by AI's types arriving
  const [changed, setChanged] = useState(false)
  const { close, question } = useDiscardQuestion(changed || writing, onClose, changed ? 'the changed card types' : 'the card you are writing')
  const save = (): void => {
    const all = typesRef.current ? typesRef.current.finish() : variants
    if (all) onSave(all)
  }
  // AI types that came before the review opened are already in card.variants
  const madeAtOpen = useRef(card.made)
  // AI finished while the review was open: its types join the list, after what was changed here
  useEffect(() => {
    if (card.made && card.made !== madeAtOpen.current) setVariants((now) => joinVariants(now, card.made!))
  }, [card.made])
  return (
    <Modal
      title="Card types"
      wide
      onClose={() => close()}
      keepOpen={changed || writing}
      notice={question}
      footer={
        <>
          <button type="button" onClick={() => (changed ? close(onBack) : onBack())}>
            <ArrowLeftIcon size={14} /> Back to adding
          </button>
          <span className="spacer" />
          <button type="button" className="primary" onClick={save}>
            <CheckIcon size={14} /> Save types
          </button>
        </>
      }
    >
      {card.ai === 'working' && (
        <p className={styles.working}>
          <LoaderCircleIcon size={14} className={styles.spin} /> AI is still adding card types; they appear here when ready.
          You can change the card's types meanwhile.
        </p>
      )}
      <div className={styles.reviewCard}>
        <span className={styles.sectionTitle}>The card</span>
        <p className={styles.reviewFront}>{plainText(card.front)}</p>
        <p className={styles.reviewBack}>{plainText(card.back)}</p>
      </div>
      <Suspense fallback={null}>
        <VariantsEditor
          ref={typesRef}
          front={card.front}
          back={card.back}
          variants={variants}
          onChange={(next) => {
            setVariants(next)
            setChanged(true)
          }}
          notify={notify}
        />
      </Suspense>
    </Modal>
  )
}
