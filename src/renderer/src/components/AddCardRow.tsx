import { Plus } from 'lucide-react'
import { useRef, useState, type KeyboardEvent } from 'react'
import type { DeckInfo } from '../../../shared/api'
import { typesToGenerate } from '../../../shared/cardTypes'
import { typedField, type CardFaces } from '../../../shared/quickCard'
import { addAiTypes } from '../data'
import { useRun } from '../hooks'
import { usePluginProvides } from '../plugins/info'
import { errorMessage, type Notify } from '../util'
import { useCardTypeSettings } from './CardTypeSettings'
import { Button } from './shadcn/button'
import { Input } from './shadcn/input'
import styles from '../css/AddCardRow.module.css'

const composing = (e: KeyboardEvent): boolean => e.nativeEvent.isComposing || e.keyCode === 229

export function AddCardRow({
  deck,
  notify,
  onAdded,
  onChanged
}: {
  deck: DeckInfo
  notify: Notify
  onAdded: (card: CardFaces) => void
  onChanged: () => void
}) {
  const [front, setFront] = useState('')
  const [back, setBack] = useState('')
  const [saving, setSaving] = useState(false)
  const savingNow = useRef(false)
  const rowRef = useRef<HTMLDivElement>(null)
  const frontRef = useRef<HTMLInputElement>(null)
  const backRef = useRef<HTMLInputElement>(null)
  const [cardTypes] = useCardTypeSettings()
  const canSuggest = usePluginProvides('cards.suggestVariants')
  const run = useRun(notify)
  const card = { front: typedField(front), back: typedField(back) }

  const focusFront = (): void => {
    const focused = document.activeElement
    if (!focused || focused === document.body || rowRef.current?.contains(focused)) frontRef.current?.focus()
  }

  const clear = (): void => {
    setFront('')
    setBack('')
    focusFront()
  }

  const save = async (): Promise<void> => {
    const { id } = await window.api.addCard({ deckId: deck.id, ...card, tags: '', variants: [] })
    clear()
    onAdded(card)
    if (cardTypes.on && cardTypes.autoAi && canSuggest)
      addAiTypes({ id, ...card }, typesToGenerate(cardTypes.enabled))
        .then(onChanged)
        .catch((e) => notify(`AI card types: ${errorMessage(e)}`, 'error'))
  }

  const submit = async (): Promise<void> => {
    if (savingNow.current) return
    if (!card.front) return frontRef.current?.focus()
    if (!card.back) return backRef.current?.focus()
    savingNow.current = true
    setSaving(true)
    await run(save)
    savingNow.current = false
    setSaving(false)
  }

  const onKeyDown = (e: KeyboardEvent): void => {
    if (!e.metaKey && !e.ctrlKey) e.stopPropagation()
    if (composing(e) || !(e.target instanceof HTMLInputElement)) return
    if (e.key === 'Enter') {
      e.preventDefault()
      if (!e.repeat) void submit()
    } else if (e.key === 'Escape') {
      e.preventDefault()
      if (!savingNow.current) clear()
    }
  }

  return (
    <div
      ref={rowRef}
      role="group"
      aria-label={`Add a card to ${deck.name}`}
      className={styles.row}
      draggable
      onDragStart={(e) => {
        e.preventDefault()
        e.stopPropagation()
      }}
      onKeyDown={onKeyDown}
    >
      <div className={styles.fields}>
        <Input ref={frontRef} className={styles.front} value={front} readOnly={saving} placeholder="New card: front" aria-label={`Front of a new card in ${deck.name}`} onChange={(e) => setFront(e.target.value)} />
        <Input ref={backRef} value={back} readOnly={saving} placeholder="Back" aria-label={`Back of a new card in ${deck.name}`} onChange={(e) => setBack(e.target.value)} />
        <Button variant="ghost" size="icon-xs" title="Add card" aria-label={`Add the card to ${deck.name}`} disabled={saving || !card.front || !card.back} onClick={() => void submit()}>
          <Plus />
        </Button>
      </div>
    </div>
  )
}
