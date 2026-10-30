import type { MouseEvent } from 'react'
import { mediaUrl, type DeckInfo } from '../../../shared/api'
import { dueOf } from '../decks'
import { plural } from '../util'
import { ProgressBar, knownShare } from './Charts'
import { DeckIcon, NameForm } from './ui'

/** A subdeck on a dashboard: click to open it, with a Study button while cards are due. */
export function DeckTile({
  deck,
  decks,
  onOpen,
  onStudy,
  onContextMenu,
  showParents
}: {
  deck: DeckInfo
  decks: DeckInfo[]
  /** Shows where the deck is, e.g. "Semester 3 › AFE", for tiles away from their parent. */
  showParents?: boolean
  onOpen: (id: number) => void
  onStudy: (id: number) => void
  onContextMenu: (e: MouseEvent) => void
}) {
  const due = dueOf(deck)
  const subdecks = decks.filter((d) => d.parentId === deck.id).length
  return (
    <div className="deck-tile" role="button" tabIndex={0} onClick={() => onOpen(deck.id)} onKeyDown={(e) => e.key === 'Enter' && onOpen(deck.id)} onContextMenu={onContextMenu}>
      {deck.cover && <div className="tile-cover" style={{ backgroundImage: `url("${mediaUrl(deck.cover)}")` }} />}
      <div className="tile-body">
        <div className="tile-head">
          <DeckIcon deck={deck} className="tile-icon" />
          <div className="tile-title">
            {showParents && deck.depth > 0 && <span className="muted small tile-path">{deck.path.split('::').slice(0, -1).join(' › ')}</span>}
            <b>{deck.name}</b>
            {deck.description && <span className="tile-description">{deck.description}</span>}
            <span className="muted small">
              {subdecks > 0 && `${plural(subdecks, 'subdeck')} · `}
              {plural(deck.total, 'card')} · {knownShare(deck.progress)}% learned
            </span>
          </div>
          {due > 0 && (
            <button
              className="primary small-button"
              onClick={(e) => {
                e.stopPropagation()
                onStudy(deck.id)
              }}
            >
              Study {due}
            </button>
          )}
        </div>
        <ProgressBar progress={deck.progress} />
      </div>
    </div>
  )
}

export const NewDeckTile = ({
  parent,
  onCreate,
  onCancel
}: {
  parent: DeckInfo | null | undefined
  onCreate: (name: string) => void
  onCancel: () => void
}) => (
  <NameForm
    className="deck-tile new"
    placeholder={parent ? `New subdeck in ${parent.name}` : 'New deck name'}
    submitLabel="Create"
    onSubmit={onCreate}
    onCancel={onCancel}
  />
)
