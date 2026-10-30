import { useEffect, useRef, useState } from 'react'
import type { DeckInfo, DeckOptions } from '../../../shared/api'
import { mediaUrl } from '../../../shared/api'
import { subtreeIds } from '../decks'
import { useRun } from '../hooks'
import { readImage, shrinkImage } from '../images'
import { plural, type Notify } from '../util'
import { DeckSelect } from './DeckSelect'
import { Modal } from './Modal'
import { DialogButtons } from './ui'

/** Icons to pick from; any other emoji can be typed. */
export const ICONS = [
  '📚', '📖', '📝', '🎓', '🏫', '🧠', '💡', '⭐',
  '🧮', '📐', '📊', '💻', '🧪', '🧬', '⚗️', '🔭',
  '🌍', '🗺️', '🏛️', '⚖️', '💼', '💰', '🩺', '💊',
  '🗣️', '🇬🇧', '🇫🇷', '🇪🇸', '🇩🇪', '🎵', '🎨', '⚽'
]

/** Icon and dashboard background image of a deck. */
export function DeckLookModal({
  deck,
  notify,
  onClose,
  onSaved
}: {
  deck: DeckInfo
  notify: Notify
  onClose: () => void
  onSaved: () => Promise<void>
}) {
  const [icon, setIcon] = useState(deck.icon ?? '')
  const [cover, setCover] = useState(deck.cover)
  const [description, setDescription] = useState(deck.description)
  const [uploading, setUploading] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)

  const run = useRun(notify)

  const upload = (file: File): void => {
    setUploading(true)
    void run(async () => {
      // the dashboard shows it at most about 1300 pixels wide; twice that stays sharp on Retina screens
      const image = await shrinkImage(await readImage(file), 2600)
      setCover(await window.api.saveImage(image.name, image.data))
    }).finally(() => setUploading(false))
  }

  const save = (): Promise<void> =>
    run(async () => {
      await window.api.setDeckLook(deck.id, { icon: icon || null, cover, description })
      await onSaved()
    })

  return (
    <Modal
      title={`Customize “${deck.name}”`}
      onClose={onClose}
      footer={
<DialogButtons onCancel={onClose} onConfirm={save} disabled={uploading} />
      }
    >
      <div className="form-grid">
        <label className="field">
          <span className="field-head">Description</span>
          <textarea
            className="deck-description-input"
            value={description}
            placeholder="What this deck is about, e.g. the lecture, the exam date, or how to study it"
            rows={3}
            onChange={(e) => setDescription(e.target.value)}
          />
        </label>
        <div className="field">
          <span className="field-head">Icon</span>
          <div className="icon-grid">
            <button className={`icon-choice none ${icon ? '' : 'selected'}`} onClick={() => setIcon('')} title="No icon">
              ∅
            </button>
            {ICONS.map((i) => (
              <button key={i} className={`icon-choice ${icon === i ? 'selected' : ''}`} onClick={() => setIcon(i)}>
                {i}
              </button>
            ))}
          </div>
          <label className="inline-label">
            <span className="muted small">Or any emoji:</span>
            <input className="emoji-input" value={icon} onChange={(e) => setIcon(e.target.value)} placeholder="🙂" />
            <span className="muted small">(macOS: Ctrl + ⌘ + Space)</span>
          </label>
        </div>
        <div className="field">
          <span className="field-head">Dashboard background</span>
          <div
            className={`cover-preview ${cover ? '' : 'empty'}`}
            style={cover ? { backgroundImage: `url("${mediaUrl(cover)}")` } : undefined}
            onClick={() => fileInput.current?.click()}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault()
              const file = e.dataTransfer.files[0]
              if (file) upload(file)
            }}
          >
            {!cover && <span className="muted">{uploading ? 'Loading…' : 'Click or drop an image here'}</span>}
          </div>
          <div className="row-actions left">
            <button onClick={() => fileInput.current?.click()} disabled={uploading}>
              {cover ? 'Choose another image…' : 'Choose image…'}
            </button>
            {cover && <button onClick={() => setCover(null)}>Remove</button>}
          </div>
          <input
            ref={fileInput}
            type="file"
            accept="image/*,.heic,.heif"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (file) upload(file)
              e.target.value = ''
            }}
          />
        </div>
      </div>
    </Modal>
  )
}

const stepsToText = (steps: number[]): string => steps.join(' ')
const textToSteps = (text: string): number[] =>
  text
    .split(/[\s,]+/)
    .filter(Boolean)
    .map(Number)

export function DeckOptionsModal({
  deck,
  decks,
  notify,
  onClose,
  onSaved,
  onDelete
}: {
  deck: DeckInfo
  decks: DeckInfo[]
  notify: Notify
  onClose: () => void
  onSaved: () => Promise<void>
  /** Asks to delete the deck (see `DeleteDeckDialog`). */
  onDelete: () => void
}) {
  const [name, setName] = useState(deck.name)
  const [parentId, setParentId] = useState(deck.parentId)
  const own = subtreeIds(decks, deck.id)
  const subdecks = own.size - 1
  // at least one deck has to remain
  const canDelete = own.size < decks.length
  const [options, setOptions] = useState<DeckOptions | null>(null)
  const [learn, setLearn] = useState('')
  const [relearn, setRelearn] = useState('')

  const run = useRun(notify)

  useEffect(() => {
    void run(async () => {
      const o = await window.api.getDeckOptions(deck.id)
      setOptions(o)
      setLearn(stepsToText(o.learnSteps))
      setRelearn(stepsToText(o.relearnSteps))
    })
  }, [deck.id, run])

  const save = (): Promise<void> =>
    run(async () => {
      if (!options) return
      if (name.trim() !== deck.name) await window.api.renameDeck(deck.id, name)
      if (parentId !== deck.parentId) await window.api.moveDeck(deck.id, parentId)
      await window.api.setDeckOptions(deck.id, {
        ...options,
        learnSteps: textToSteps(learn),
        relearnSteps: textToSteps(relearn)
      })
      await onSaved()
    })


  const set = <K extends keyof DeckOptions>(key: K, value: DeckOptions[K]): void =>
    setOptions((o) => (o ? { ...o, [key]: value } : o))

  return (
    <Modal
      title="Deck options"
      onClose={onClose}
      footer={
        <>
          {canDelete && (
            <button className="danger" onClick={onDelete}>
              {subdecks ? `Delete with ${plural(subdecks, 'subdeck')}…` : 'Delete deck…'}
            </button>
          )}
          <DialogButtons onCancel={onClose} onConfirm={save} disabled={!options} />
        </>
      }
    >
      {options && (
        <div className="form-grid">
          <div className="pair">
            <label>
              Name
              <input value={name} onChange={(e) => setName(e.target.value)} />
            </label>
            <label>
              Inside
              <DeckSelect decks={decks} value={parentId} onChange={setParentId} noneLabel="— Top level —" exclude={own} />
            </label>
          </div>
          <div className="pair">
            <label>
              New cards per day
              <input
                type="number"
                min={0}
                value={options.newPerDay}
                onChange={(e) => set('newPerDay', Number(e.target.value))}
              />
            </label>
            <label>
              Max reviews per day
              <input
                type="number"
                min={0}
                value={options.reviewsPerDay}
                onChange={(e) => set('reviewsPerDay', Number(e.target.value))}
              />
            </label>
          </div>
          {subdecks > 0 && (
            <span className="muted small">
              When you study this deck, these limits apply to it and its subdecks together.
            </span>
          )}
          <div className="pair">
            <label>
              Learning steps (min)
              <input value={learn} onChange={(e) => setLearn(e.target.value)} placeholder="1 10" />
            </label>
            <label>
              Relearning steps (min)
              <input value={relearn} onChange={(e) => setRelearn(e.target.value)} placeholder="10" />
            </label>
          </div>
          <label className="check">
            <input
              type="checkbox"
              checked={options.showQuestionWithAnswer}
              onChange={(e) => set('showQuestionWithAnswer', e.target.checked)}
            />
            Show the question together with the answer (otherwise only the answer)
          </label>
          <label>
            A card forgotten 8 times (a “leech”)
            <select value={options.leechAction} onChange={(e) => set('leechAction', e.target.value as 'tag' | 'suspend')}>
              <option value="tag">gets the tag “leech”</option>
              <option value="suspend">gets the tag “leech” and is suspended</option>
            </select>
          </label>
          <label className="check">
            <input type="checkbox" checked={options.fsrs} onChange={(e) => set('fsrs', e.target.checked)} />
            Use FSRS (otherwise classic SM-2)
          </label>
          {options.fsrs && (
            <label>
              Desired retention: {Math.round(options.desiredRetention * 100)}%
              <input
                type="range"
                min={0.7}
                max={0.99}
                step={0.01}
                value={options.desiredRetention}
                onChange={(e) => set('desiredRetention', Number(e.target.value))}
              />
              <span className="muted small">
                Higher means fewer forgotten cards but more reviews. 90% is a good default.
              </span>
            </label>
          )}
        </div>
      )}
    </Modal>
  )
}

/** Confirms deleting a deck, saying what goes with it. The toast afterwards can undo it. */
export function DeleteDeckDialog({
  deck,
  decks,
  onConfirm,
  onClose
}: {
  deck: DeckInfo
  decks: DeckInfo[]
  onConfirm: () => void
  onClose: () => void
}) {
  const subdecks = subtreeIds(decks, deck.id).size - 1
  const parts = [subdecks > 0 && plural(subdecks, 'subdeck'), deck.total > 0 && plural(deck.total, 'card')].filter(Boolean)
  return (
    <Modal
      title={`Delete “${deck.name}”?`}
      onClose={onClose}
      footer={
        <>
          <span className="spacer" />
          <button onClick={onClose}>Cancel</button>
          <button className="danger-solid" autoFocus onClick={onConfirm}>
            Delete
          </button>
        </>
      }
    >
      <p className="dialog-text">
        {parts.length > 0 ? (
          <>
            This also deletes <b>{parts.join(' and ')}</b>, with their review history.
          </>
        ) : (
          'The deck is empty.'
        )}{' '}
        You can undo this right afterwards.
      </p>
    </Modal>
  )
}

/** Confirms "forget": all cards of the deck and its subdecks start again as new cards. */
export function ForgetDeckDialog({
  deck,
  onConfirm,
  onClose
}: {
  deck: DeckInfo
  onConfirm: () => void
  onClose: () => void
}) {
  const studied = deck.total - deck.progress.new
  return (
    <Modal
      title={`Forget “${deck.name}” and relearn it?`}
      onClose={onClose}
      footer={
        <>
          <span className="spacer" />
          <button onClick={onClose}>Cancel</button>
          <button className="danger-solid" autoFocus onClick={onConfirm}>
            Forget and relearn
          </button>
        </>
      }
    >
      <p className="dialog-text">
        All <b>{plural(deck.total, 'card')}</b> of this deck and its subdecks start again as new cards
        {studied > 0 && <> ({studied} of them have been studied)</>}. Their review history stays for the statistics.
        You can undo this right afterwards.
      </p>
    </Modal>
  )
}
