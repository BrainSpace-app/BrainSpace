import { useCallback, useEffect, useState } from 'react'
import type { CardRecord, DeckInfo } from '../../../shared/api'
import { displayPath } from '../decks'
import { useRun } from '../hooks'
import { changeCards } from '../data'
import { KIND_LABEL, errorMessage, formatDue, plural, previewText, type Notify } from '../util'
import { DeckSelect } from './DeckSelect'
import { FieldInput } from './FieldInput'
import { Modal } from './Modal'
import { PauseIcon, PlayIcon, TrashIcon } from './Icons'
import { DialogButtons, IconButton } from './ui'

/** The cards of a deck (with its subdecks), or of all decks, matching `query`, with an editor. */
export function CardList({
  decks,
  deckId,
  query,
  version,
  showDeck,
  onCount,
  onChanged,
  notify
}: {
  decks: DeckInfo[]
  deckId: number | null
  query: string
  /** Changes whenever cards may have changed elsewhere. */
  version: number
  showDeck: boolean
  /** Reports how many cards match (at most 500). */
  onCount: (count: number) => void
  onChanged: () => void
  notify: Notify
}) {
  const [cards, setCards] = useState<CardRecord[]>([])
  const [editing, setEditing] = useState<CardRecord | null>(null)
  const [now, setNow] = useState(Date.now())
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const run = useRun(notify)

  const load = useCallback(async () => {
    const found = await window.api.searchCards(query, deckId)
    setCards(found)
    onCount(found.length)
    setNow(Date.now())
  }, [query, deckId, onCount])

  useEffect(() => {
    const timer = setTimeout(() => load().catch((e) => notify(errorMessage(e), 'error')), 150)
    return () => clearTimeout(timer)
  }, [load, notify, version])

  useEffect(() => setSelected(new Set()), [deckId, query])

  const refresh = async (): Promise<void> => {
    await load()
    onChanged()
  }

  /** Suspends, unsuspends or deletes cards; the toast offers to undo it. */
  const act = (ids: number[], action: 'suspend' | 'unsuspend' | 'delete'): void => {
    if (ids.length === 0) return
    const what = ids.length === 1 ? 'Card' : plural(ids.length, 'card')
    void run(() =>
      changeCards(
        () => (action === 'delete' ? window.api.deleteCards(ids) : window.api.setSuspended(ids, action === 'suspend')),
        `${what} ${action === 'delete' ? 'deleted' : action === 'suspend' ? 'suspended' : 'unsuspended'}`,
        notify,
        refresh
      )
    )
    setSelected(new Set())
  }

  const toggle = (id: number): void =>
    setSelected((prev) => {
      const next = new Set(prev)
      if (!next.delete(id)) next.add(id)
      return next
    })
  const chosen = cards.filter((c) => selected.has(c.id))
  const allChosen = cards.length > 0 && chosen.length === cards.length

  return (
    <>
      {cards.length === 0 ? (
        <p className="muted empty-small">{query ? 'No cards match.' : 'No cards yet.'}</p>
      ) : (
        <div className="table-wrap">
          {chosen.length > 0 && (
            <div className="bulk-bar">
              <b>{plural(chosen.length, 'card')} selected</b>
              <span className="spacer" />
              {chosen.some((c) => !c.suspended) && (
                <button className="with-icon" onClick={() => act(chosen.map((c) => c.id), 'suspend')}>
                  <PauseIcon /> Suspend
                </button>
              )}
              {chosen.some((c) => c.suspended) && (
                <button className="with-icon" onClick={() => act(chosen.map((c) => c.id), 'unsuspend')}>
                  <PlayIcon /> Unsuspend
                </button>
              )}
              <button className="with-icon danger" onClick={() => act(chosen.map((c) => c.id), 'delete')}>
                <TrashIcon /> Delete
              </button>
              <button onClick={() => setSelected(new Set())}>Clear</button>
            </div>
          )}
          <table className="cards">
            <thead>
              <tr>
                <th className="col-check">
                  <input
                    type="checkbox"
                    title={allChosen ? 'Select none' : 'Select all'}
                    checked={allChosen}
                    ref={(box) => {
                      if (box) box.indeterminate = chosen.length > 0 && !allChosen
                    }}
                    onChange={() => setSelected(allChosen ? new Set() : new Set(cards.map((c) => c.id)))}
                  />
                </th>
                <th>Front</th>
                <th>Back</th>
                {showDeck && <th className="col-narrow">Deck</th>}
                <th className="col-narrow">Status</th>
                <th className="col-narrow">Due</th>
                <th className="col-actions" />
              </tr>
            </thead>
            <tbody>
              {cards.map((c) => (
                <tr
                  key={c.id}
                  className={`${c.suspended ? 'suspended' : ''} ${selected.has(c.id) ? 'selected' : ''}`}
                  onClick={() => setEditing(c)}
                >
                  <td className="col-check" onClick={(e) => e.stopPropagation()}>
                    <input type="checkbox" checked={selected.has(c.id)} onChange={() => toggle(c.id)} />
                  </td>
                  <td>{previewText(c.front)}</td>
                  <td>{previewText(c.back)}</td>
                  {showDeck && <td title={displayPath(c.deckName)}>{c.deckName.split('::').at(-1)}</td>}
                  <td>
                    <span className={`pill ${c.suspended ? 'susp' : c.kind}`}>
                      {c.suspended ? 'Suspended' : KIND_LABEL[c.kind]}
                    </span>
                  </td>
                  <td>{c.suspended ? '' : formatDue(c, now)}</td>
                  <td className="col-actions">
                    <div className="row-buttons">
                      {c.suspended ? (
                        <IconButton small icon={<PlayIcon />} title="Unsuspend" onClick={() => act([c.id], 'unsuspend')} />
                      ) : (
                        <IconButton small icon={<PauseIcon />} title="Suspend" onClick={() => act([c.id], 'suspend')} />
                      )}
                      <IconButton small icon={<TrashIcon />} title="Delete" onClick={() => act([c.id], 'delete')} />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {cards.length >= 500 && <p className="muted small table-note">Showing the newest 500 matches. Narrow the filter.</p>}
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
            await refresh()
          }}
        />
      )}
    </>
  )
}

export function CardEditor({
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

  const runAction = useRun(notify)
  /** Changes the card, then closes the editor. */
  const run = (change: () => Promise<void>): Promise<void> =>
    runAction(async () => {
      await change()
      await onChanged()
    })
  /** The same, for changes the toast can undo. */
  const undoable = (change: () => Promise<number>, message: string): Promise<void> =>
    runAction(() => changeCards(change, message, notify, onChanged))

  return (
    <Modal
      title="Edit card"
      onClose={onClose}
      footer={
        <>
          <button className="danger" onClick={() => undoable(() => window.api.deleteCards([card.id]), 'Card deleted')}>
            Delete
          </button>
          <button
            onClick={() =>
              undoable(
                () => window.api.setSuspended([card.id], !card.suspended),
                card.suspended ? 'Card unsuspended' : 'Card suspended'
              )
            }
          >
            {card.suspended ? 'Unsuspend' : 'Suspend'}
          </button>
          {card.kind !== 'new' && (
            <button title="Make the card new again" onClick={() => undoable(() => window.api.resetCards([card.id]), 'Progress reset')}>
              Reset progress
            </button>
          )}
          <DialogButtons onCancel={onClose} onConfirm={() => run(() => window.api.updateCard(card.id, { deckId, front, back, tags }))} />
        </>
      }
    >
      <div className="form-grid">
        <FieldInput label="Front" value={front} onChange={setFront} notify={notify} />
        <FieldInput label="Back" value={back} onChange={setBack} notify={notify} />
        <label>
          Tags
          <input value={tags} onChange={(e) => setTags(e.target.value)} />
        </label>
        <label>
          Deck
          <DeckSelect decks={decks} value={deckId} onChange={(id) => id !== null && setDeckId(id)} />
        </label>
        <p className="muted small">
          Reviewed {card.reps} times{card.lapses > 0 ? `, forgotten ${card.lapses} times` : ''}.
        </p>
      </div>
    </Modal>
  )
}
