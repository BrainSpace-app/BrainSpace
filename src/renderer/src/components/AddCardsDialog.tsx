import tagStyles from '../css/TagInput.module.css'
import type { LexicalEditor } from 'lexical'
import { TagInput } from './TagInput'
import { useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import type { DeckInfo } from '../../../shared/api'
import { useRun } from '../hooks'
import { plural, type Notify } from '../util'
import { DeckSelect } from './DeckSelect'
import { FieldInput } from './FieldInput'
import { Modal } from './Modal'
import { keys } from '../platform'
import type { Variant } from '../../../shared/cardTypes'
import { VariantsEditor } from './VariantsEditor'

const FORM_ID = 'add-cards-form'

/** Adds cards one after another over the current page; the deck can be switched in between. */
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
  const [deckId, setDeckId] = useState(initialDeckId)
  const [front, setFront] = useState('')
  const [back, setBack] = useState('')
  const [tags, setTags] = useState('')
  const [variants, setVariants] = useState<Variant[]>([])
  const [added, setAdded] = useState(0)
  const frontRef = useRef<LexicalEditor | null>(null)
  const run = useRun(notify)
  const ready = front.trim() !== '' && back.trim() !== ''

  const submit = (e?: FormEvent): void => {
    e?.preventDefault()
    if (!ready) return
    void run(async () => {
      await window.api.addCard({ deckId, front, back, tags, variants })
      setFront('')
      setBack('')
      setVariants([])
      setAdded((n) => n + 1)
      onAdded()
      frontRef.current?.focus()
    })
  }

  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) submit()
  }

  return (
    <Modal
      title="Add cards"
      wide
      onClose={onClose}
      footer={
        <>
          <span className="muted small">{added > 0 ? `${plural(added, 'card')} added` : `${keys('⌘↵')} adds the card`}</span>
          <span className="spacer" />
          <button onClick={onClose}>Done</button>
          <button type="submit" form={FORM_ID} className="primary" disabled={!ready}>
            Add card
          </button>
        </>
      }
    >
      <form id={FORM_ID} className="form-grid" onSubmit={submit} onKeyDown={onKeyDown}>
        <label>
          Deck
          <DeckSelect decks={decks} value={deckId} onChange={(id) => id !== null && setDeckId(id)} />
        </label>
        <FieldInput label="Front" value={front} onChange={setFront} notify={notify} editorRef={frontRef} autoFocus />
        <FieldInput label="Back" value={back} onChange={setBack} notify={notify} />
        <div className={tagStyles.field}>
          <span>
            Tags <em className="hint">optional</em>
          </span>
          <TagInput value={tags} onChange={setTags} />
        </div>
        <VariantsEditor front={front} back={back} variants={variants} onChange={setVariants} notify={notify} />
      </form>
    </Modal>
  )
}
