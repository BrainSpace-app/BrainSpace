import type { LexicalEditor } from 'lexical'
import { useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import type { DeckInfo } from '../../../shared/api'
import { FieldInput } from '../components/FieldInput'
import { errorMessage, type Notify } from '../util'

export function Add({
  decks,
  deckId,
  onDeckChange,
  onAdded,
  notify
}: {
  decks: DeckInfo[]
  deckId: number
  onDeckChange: (id: number) => void
  onAdded: () => void
  notify: Notify
}) {
  const [front, setFront] = useState('')
  const [back, setBack] = useState('')
  const [tags, setTags] = useState('')
  const [added, setAdded] = useState(0)
  const frontRef = useRef<LexicalEditor | null>(null)

  const submit = async (e?: FormEvent): Promise<void> => {
    e?.preventDefault()
    if (!front.trim() || !back.trim()) return
    try {
      await window.api.addCard({ deckId, front, back, tags })
      setFront('')
      setBack('')
      setAdded((n) => n + 1)
      onAdded()
      frontRef.current?.focus()
    } catch (err) {
      notify(errorMessage(err), 'error')
    }
  }

  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) submit()
  }

  return (
    <div className="page narrow">
      <header className="page-header">
        <h1>Add cards</h1>
        {added > 0 && <span className="muted">{added} added this session</span>}
      </header>
      <form className="panel form-grid" onSubmit={submit} onKeyDown={onKeyDown}>
        <label>
          Deck
          <select value={deckId} onChange={(e) => onDeckChange(Number(e.target.value))}>
            {decks.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </label>
        <FieldInput label="Front" value={front} onChange={setFront} notify={notify} editorRef={frontRef} autoFocus />
        <FieldInput label="Back" value={back} onChange={setBack} notify={notify} />
        <label>
          <span>
            Tags <em className="hint">optional, separated by spaces</em>
          </span>
          <input value={tags} onChange={(e) => setTags(e.target.value)} />
        </label>
        <div className="row-actions left">
          <button type="submit" className="primary" disabled={!front.trim() || !back.trim()}>
            Add card
          </button>
          <span className="muted small">or press ⌘/Ctrl + Enter</span>
        </div>
      </form>
    </div>
  )
}
