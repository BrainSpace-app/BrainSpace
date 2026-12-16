import type { MouseEvent } from 'react'
import { mediaUrl, type DeckInfo } from '../../../shared/api'
import styles from '../css/DeckTiles.module.css'
import { Button } from './shadcn/button'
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
  recent
}: {
  deck: DeckInfo
  decks: DeckInfo[]
  /** Show the parent path and study queue on the recently studied cards. */
  recent?: boolean
  onOpen: (id: number) => void
  onStudy: (id: number) => void
  onContextMenu: (e: MouseEvent) => void
}) {
  const due = dueOf(deck)
  const subdecks = decks.filter((d) => d.parentId === deck.id).length
  const study = due > 0 && (
    <Button
      className={styles.study}
      size="sm"
      onClick={(e) => {
        e.stopPropagation()
        onStudy(deck.id)
      }}
    >
      Study {due}
    </Button>
  )
  return (
    <div
      className={recent ? `deck-tile ${styles.recent}` : 'deck-tile'}
      role="button"
      tabIndex={0}
      onClick={() => onOpen(deck.id)}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return
        e.preventDefault()
        onOpen(deck.id)
      }}
      onContextMenu={onContextMenu}
    >
      {deck.cover && <div className="tile-cover" style={{ backgroundImage: `url("${mediaUrl(deck.cover)}")` }} />}
      <div className="tile-body">
        <div className="tile-head">
          <DeckIcon deck={deck} className="tile-icon" />
          <div className="tile-title">
            {recent && deck.depth > 0 && <span className="muted small tile-path">{deck.path.split('::').slice(0, -1).join(' › ')}</span>}
            <b>{deck.name}</b>
            <span className="muted small">
              {subdecks > 0 && `${plural(subdecks, 'subdeck')} · `}
              {plural(deck.total, 'card')} · {knownShare(deck.progress)}% learned
            </span>
          </div>
          {!recent && study}
        </div>
        <div className={styles.progress}>
          <ProgressBar progress={deck.progress} />
          {recent && (
            <div className={styles.counts}>
              <span>{deck.counts.new} new · {deck.counts.learning} learning</span>
              <span>{deck.counts.review} due</span>
            </div>
          )}
        </div>
        {recent && (
          <footer className={styles.footer}>
            {due ? `${due} to review` : 'All caught up'}
            {study}
          </footer>
        )}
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
