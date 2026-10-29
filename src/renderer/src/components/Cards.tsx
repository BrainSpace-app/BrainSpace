import { useCallback, useEffect, useRef, useState } from 'react'
import type { CardRecord, DeckInfo } from '../../../shared/api'
import { useRun } from '../hooks'
import { changeCards } from '../data'
import { KIND_LABEL, errorMessage, formatDue, plural, previewText, type Notify } from '../util'
import { DeckSelect } from './DeckSelect'
import { FieldInput } from './FieldInput'
import { Modal } from './Modal'
import { MoveIcon, PauseIcon, PlayIcon, ResetIcon, TrashIcon } from './Icons'
import { DialogButtons, IconButton } from './ui'

const PAGE = 200

/** The cards of a deck (with its subdecks), or of all decks, matching `query`, with an editor. */
export function CardList({
  decks,
  deckId,
  query,
  version,
  onCount,
  onChanged,
  notify
}: {
  decks: DeckInfo[]
  deckId: number | null
  query: string
  /** Changes whenever cards may have changed elsewhere. */
  version: number
  /** Reports how many cards are listed, and whether there are more. */
  onCount: (count: number, more: boolean) => void
  onChanged: () => void
  notify: Notify
}) {
  const [cards, setCards] = useState<CardRecord[]>([])
  const [editing, setEditing] = useState<CardRecord | null>(null)
  const [now, setNow] = useState(Date.now())
  const [selected, setSelected] = useState<Set<number>>(new Set())
  /** The card clicked last, where a Shift-click range starts. */
  const anchor = useRef<number | null>(null)
  /** The cards waiting for the user to pick the deck to move them to. */
  const [moving, setMoving] = useState<number[] | null>(null)
  const run = useRun(notify)

  // the list loads PAGE cards at a time, and more when scrolled near its end
  const [limit, setLimit] = useState(PAGE)
  const more = cards.length >= limit

  // a ref, so a new callback on every render does not reload the list
  const onCountRef = useRef(onCount)
  onCountRef.current = onCount

  const load = useCallback(async () => {
    const found = await window.api.searchCards(query, deckId, limit)
    setCards(found)
    onCountRef.current(found.length, found.length >= limit)
    setNow(Date.now())
  }, [query, deckId, limit])

  useEffect(() => {
    const timer = setTimeout(() => load().catch((e) => notify(errorMessage(e), 'error')), 150)
    return () => clearTimeout(timer)
  }, [load, notify, version])

  useEffect(() => {
    setSelected(new Set())
    anchor.current = null
    setLimit(PAGE)
  }, [deckId, query])

  const refresh = async (): Promise<void> => {
    await load()
    onChanged()
  }

  /** Changes cards; the toast offers to undo it. */
  const act = (ids: number[], action: 'suspend' | 'unsuspend' | 'reset' | 'delete'): void => {
    if (ids.length === 0) return
    const what = ids.length === 1 ? 'Card' : plural(ids.length, 'card')
    const change = {
      suspend: [() => window.api.setSuspended(ids, true), 'suspended'],
      unsuspend: [() => window.api.setSuspended(ids, false), 'unsuspended'],
      reset: [() => window.api.resetCards(ids), 'reset to new'],
      delete: [() => window.api.deleteCards(ids), 'deleted']
    } as const
    const [call, done] = change[action]
    void run(() => changeCards(call, `${what} ${done}`, notify, refresh))
    setSelected(new Set())
  }

  const moveTo = (ids: number[], target: DeckInfo): void => {
    const what = ids.length === 1 ? 'Card' : plural(ids.length, 'card')
    void run(() => changeCards(() => window.api.moveCards(ids, target.id), `${what} moved to “${target.name}”`, notify, refresh))
    setSelected(new Set())
    setMoving(null)
  }

  /**
   * Selects like the Finder: ⌘ (Ctrl) adds or removes one card, Shift adds the range from the card
   * clicked last. Returns false for a plain click, which the row uses to open the card.
   */
  const select = (index: number, e: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }, plainToggles: boolean): boolean => {
    const id = cards[index].id
    if (e.shiftKey && anchor.current !== null && cards[anchor.current]) {
      const [from, to] = [Math.min(anchor.current, index), Math.max(anchor.current, index)]
      setSelected((prev) => new Set([...prev, ...cards.slice(from, to + 1).map((c) => c.id)]))
      return true
    }
    if (!(e.metaKey || e.ctrlKey || plainToggles)) return false
    anchor.current = index
    setSelected((prev) => {
      const next = new Set(prev)
      if (!next.delete(id)) next.add(id)
      return next
    })
    return true
  }

  // ⌘A selects every card in the list, Escape clears the selection (not while typing somewhere)
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const target = e.target as HTMLElement
      if (target.closest('input, textarea, select, [contenteditable="true"], .modal')) return
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a' && cards.length) {
        e.preventDefault()
        setSelected(new Set(cards.map((c) => c.id)))
      } else if (e.key === 'Escape' && selected.size) setSelected(new Set())
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [cards, selected.size])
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
              <button className="with-icon" onClick={() => setMoving(chosen.map((c) => c.id))}>
                <MoveIcon /> Move to…
              </button>
              {chosen.some((c) => c.kind !== 'new') && (
                <button
                  className="with-icon"
                  title="Make the cards new again; their review history stays"
                  onClick={() => act(chosen.map((c) => c.id), 'reset')}
                >
                  <ResetIcon /> Reset progress
                </button>
              )}
              <button className="with-icon danger" onClick={() => act(chosen.map((c) => c.id), 'delete')}>
                <TrashIcon /> Delete
              </button>
              <button onClick={() => setSelected(new Set())}>Clear</button>
            </div>
          )}
          <div
            className="table-scroll"
            onScroll={(e) => {
              const box = e.currentTarget
              if (more && box.scrollTop + box.clientHeight > box.scrollHeight - 300) setLimit(cards.length + PAGE)
            }}
          >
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
                <th className="col-status">Status</th>
                <th className="col-actions" />
              </tr>
            </thead>
            <tbody>
              {cards.map((c, i) => (
                <tr
                  key={c.id}
                  className={`${c.suspended ? 'suspended' : ''} ${selected.has(c.id) ? 'selected' : ''}`}
                  onClick={(e) => {
                    if (!select(i, e, false)) setEditing(c)
                  }}
                >
                  <td
                    className="col-check"
                    onClick={(e) => {
                      e.stopPropagation()
                      // the checkbox itself does not change: `select` decides, with Shift for ranges
                      e.preventDefault()
                      select(i, e, true)
                    }}
                  >
                    <input type="checkbox" checked={selected.has(c.id)} readOnly />
                  </td>
                  <td>{previewText(c.front)}</td>
                  <td>{previewText(c.back)}</td>
                  <td>
                    <span className={`pill ${c.suspended ? 'susp' : c.kind}`}>
                      {c.suspended ? 'Suspended' : KIND_LABEL[c.kind]}
                    </span>
                    {/* when it is due, for cards that have a date (not new, not suspended) */}
                    {!c.suspended && c.kind !== 'new' && <span className="due">{formatDue(c, now)}</span>}
                  </td>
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
          {more && <p className="muted small table-note">Loading more cards…</p>}
          </div>
        </div>
      )}

      {moving && (
        <MoveCardsDialog
          count={moving.length}
          decks={decks}
          onMove={(target) => moveTo(moving, target)}
          onClose={() => setMoving(null)}
        />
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

/** Asks which deck to move the selected cards to. */
function MoveCardsDialog({
  count,
  decks,
  onMove,
  onClose
}: {
  count: number
  decks: DeckInfo[]
  onMove: (deck: DeckInfo) => void
  onClose: () => void
}) {
  const [target, setTarget] = useState<number | null>(null)
  const deck = decks.find((d) => d.id === target)
  return (
    <Modal
      title={`Move ${plural(count, 'card')}`}
      onClose={onClose}
      footer={<DialogButtons onCancel={onClose} onConfirm={() => deck && onMove(deck)} confirmLabel="Move" disabled={!deck} />}
    >
      <div className="form-grid">
        <label>
          To deck
          <DeckSelect decks={decks} value={target} onChange={setTarget} noneLabel="Choose a deck…" />
        </label>
        <p className="muted small">Their learning progress stays as it is.</p>
      </div>
    </Modal>
  )
}
