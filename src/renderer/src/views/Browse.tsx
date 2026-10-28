import { useCallback, useEffect, useState } from 'react'
import type { CardRecord, DeckInfo } from '../../../shared/api'
import { DangerButton, Modal } from '../components/Modal'
import { KIND_LABEL, errorMessage, formatDue, type Notify } from '../util'

export function Browse({
  decks,
  onChanged,
  notify
}: {
  decks: DeckInfo[]
  onChanged: () => void
  notify: Notify
}) {
  const [query, setQuery] = useState('')
  const [deckId, setDeckId] = useState<number | null>(null)
  const [cards, setCards] = useState<CardRecord[]>([])
  const [editing, setEditing] = useState<CardRecord | null>(null)
  const [now, setNow] = useState(Date.now())

  const load = useCallback(async () => {
    setCards(await window.api.searchCards(query, deckId))
    setNow(Date.now())
  }, [query, deckId])

  useEffect(() => {
    const timer = setTimeout(() => load().catch((e) => notify(errorMessage(e), 'error')), 150)
    return () => clearTimeout(timer)
  }, [load, notify])

  return (
    <div className="page">
      <header className="page-header">
        <h1>Browse</h1>
        <div className="inline-form">
          <input
            type="search"
            placeholder="Search front, back or tags"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <select value={deckId ?? ''} onChange={(e) => setDeckId(e.target.value ? Number(e.target.value) : null)}>
            <option value="">All decks</option>
            {decks.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </div>
      </header>

      {cards.length === 0 ? (
        <p className="muted empty">No cards found.</p>
      ) : (
        <div className="table-wrap">
          <table className="cards">
            <thead>
              <tr>
                <th>Front</th>
                <th>Back</th>
                <th>Deck</th>
                <th>Status</th>
                <th>Due</th>
              </tr>
            </thead>
            <tbody>
              {cards.map((c) => (
                <tr key={c.id} className={c.suspended ? 'suspended' : ''} onClick={() => setEditing(c)}>
                  <td>{c.front}</td>
                  <td>{c.back}</td>
                  <td>{c.deckName}</td>
                  <td>
                    <span className={`pill ${c.suspended ? 'susp' : c.kind}`}>
                      {c.suspended ? 'Suspended' : KIND_LABEL[c.kind]}
                    </span>
                  </td>
                  <td>{c.suspended ? '' : formatDue(c, now)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {cards.length >= 500 && <p className="muted small">Showing the newest 500 matches. Narrow your search.</p>}
        </div>
      )}

      {editing && (
        <CardEditor
          card={editing}
          decks={decks}
          notify={notify}
          onClose={() => setEditing(null)}
          onChanged={async () => {
            setEditing(null)
            await load()
            onChanged()
          }}
        />
      )}
    </div>
  )
}

function CardEditor({
  card,
  decks,
  notify,
  onClose,
  onChanged
}: {
  card: CardRecord
  decks: DeckInfo[]
  notify: Notify
  onClose: () => void
  onChanged: () => Promise<void>
}) {
  const [front, setFront] = useState(card.front)
  const [back, setBack] = useState(card.back)
  const [tags, setTags] = useState(card.tags)
  const [deckId, setDeckId] = useState(card.deckId)

  const run = async (fn: () => Promise<void>): Promise<void> => {
    try {
      await fn()
      await onChanged()
    } catch (e) {
      notify(errorMessage(e), 'error')
    }
  }

  return (
    <Modal
      title="Edit card"
      onClose={onClose}
      footer={
        <>
          <DangerButton label="Delete" onConfirm={() => run(() => window.api.deleteCard(card.id))} />
          <button onClick={() => run(() => window.api.setSuspended(card.id, !card.suspended))}>
            {card.suspended ? 'Unsuspend' : 'Suspend'}
          </button>
          {card.kind !== 'new' && (
            <button
              title="Make the card new again"
              onClick={() => run(() => window.api.resetCard(card.id))}
            >
              Reset progress
            </button>
          )}
          <span className="spacer" />
          <button onClick={onClose}>Cancel</button>
          <button
            className="primary"
            onClick={() => run(() => window.api.updateCard(card.id, { deckId, front, back, tags }))}
          >
            Save
          </button>
        </>
      }
    >
      <div className="form-grid">
        <label>
          Front
          <textarea rows={3} value={front} onChange={(e) => setFront(e.target.value)} />
        </label>
        <label>
          Back
          <textarea rows={3} value={back} onChange={(e) => setBack(e.target.value)} />
        </label>
        <label>
          Tags
          <input value={tags} onChange={(e) => setTags(e.target.value)} />
        </label>
        <label>
          Deck
          <select value={deckId} onChange={(e) => setDeckId(Number(e.target.value))}>
            {decks.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </label>
        <p className="muted small">
          Reviewed {card.reps} times{card.lapses > 0 ? `, forgotten ${card.lapses} times` : ''}.
        </p>
      </div>
    </Modal>
  )
}
