import type { MouseEvent } from 'react'
import { mediaUrl, type DeckInfo } from '../../../shared/api'
import styles from '../css/DeckTiles.module.css'
import { Button } from './shadcn/button'
import { dueOf } from '../decks'
import { plural } from '../util'
import { wellKnownShare } from '../../../shared/progress'
import { ProgressBar } from './Charts'
import { DeckIcon, NameForm } from './ui'
import { RowMenu, type MenuItem } from './RowMenu'

/** A subdeck on a dashboard: its name opens it, Study starts it while cards are due, ⋯ holds the rest. */
export function DeckTile({
  deck,
  decks,
  onOpen,
  onStudy,
  onContextMenu,
  menu,
  recent
}: {
  deck: DeckInfo
  decks: DeckInfo[]
  /** Show the parent path and study queue on the recently studied cards. */
  recent?: boolean
  onOpen: (id: number) => void
  onStudy: (id: number) => void
  onContextMenu: (e: MouseEvent) => void
  /** The same actions as the context menu, for a visible ⋯ button. */
  menu?: MenuItem[]
}) {
  const due = dueOf(deck)
  const subdecks = decks.filter((d) => d.parentId === deck.id).length
  const study = due > 0 && (
    <Button className={styles.study} size="sm" onClick={() => onStudy(deck.id)}>
      Study {due}
    </Button>
  )
  return (
    <div className={recent ? `deck-tile ${styles.tile} ${styles.recent}` : `deck-tile ${styles.tile}`} onContextMenu={onContextMenu}>
      {deck.cover && <div className="tile-cover" style={{ backgroundImage: `url("${mediaUrl(deck.cover)}")` }} />}
      <div className="tile-body">
        <div className="tile-head">
          <DeckIcon deck={deck} className="tile-icon" />
          <div className="tile-title">
            {recent && deck.depth > 0 && <span className="muted small tile-path">{deck.path.split('::').slice(0, -1).join(' › ')}</span>}
            <button type="button" className={styles.open} onClick={() => onOpen(deck.id)}>
              {deck.name}
            </button>
            <span className="muted small">
              {subdecks > 0 && `${plural(subdecks, 'subdeck')} · `}
              {plural(deck.total, 'card')} · {wellKnownShare(deck.progress)}% well known
            </span>
          </div>
          {menu && menu.length > 0 && (
            <div className={styles.actions}>
              <RowMenu items={menu} />
            </div>
          )}
        </div>
        <div className={styles.progress}>
          <ProgressBar progress={deck.progress} />
          {!recent && study}
        </div>
        {recent && (
          <footer className={styles.footer}>
            {due ? `${plural(due, 'card')} due` : 'All caught up'}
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
