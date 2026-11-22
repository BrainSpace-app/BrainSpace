import { FileText, Folder } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import type { DeckInfo } from '../../../shared/api'
import { contentTree, countContent, findFolderNode, folderStats, type ContentNode } from '../../../shared/folders'
import { noteName, type NoteEntry } from '../../../shared/notes'
import { Tile, ProgressBar, knownShare } from '../components/Charts'
import { CountChips, QueueCounts, QueueCountsHeader } from '../components/CountChips'
import { DeckIcon } from '../components/ui'
import { onNotesChanged } from '../noteSession'
import { plural } from '../util'
import styles from '../css/FolderPage.module.css'

interface Line {
  node: ContentNode
  depth: number
}

const flatten = (nodes: readonly ContentNode[], depth = 0): Line[] =>
  nodes.flatMap((node): Line[] => (node.kind === 'note' ? [{ node, depth }] : [{ node, depth }, ...flatten(node.children, depth + 1)]))

/** The page of a folder: everything in it, decks, notes and folders below it, as one tree. */
export function FolderPage({
  decks,
  path,
  onOpenDeck,
  onOpenNote,
  onOpenFolder
}: {
  decks: DeckInfo[]
  path: string
  onOpenDeck: (id: number) => void
  onOpenNote: (path: string) => void
  onOpenFolder: (path: string) => void
}) {
  const [notes, setNotes] = useState<NoteEntry[] | null>(null)
  const reload = useCallback(() => void window.api.noteTree().then(setNotes, () => setNotes([])), [])
  useEffect(() => {
    reload()
    return onNotesChanged(reload)
  }, [reload])

  const folder = notes && findFolderNode(contentTree(decks, notes), path)
  const name = noteName(path.split('/').at(-1) ?? path)
  if (!folder) {
    return (
      <div className="page wide">
        <header className="dash-header">
          <div className="dash-title">
            <h1>
              <Folder size={28} /> {name}
            </h1>
            {notes && <p className="muted">This folder does not exist any more.</p>}
          </div>
        </header>
      </div>
    )
  }

  const counts = countContent(folder.children)
  const summary = [
    counts.decks ? plural(counts.decks, 'deck') : '',
    counts.notes ? plural(counts.notes, 'note') : '',
    counts.folders ? plural(counts.folders, 'folder') : ''
  ].filter(Boolean)
  const lines = flatten(folder.children)
  const stats = folderStats(folder.children)

  return (
    <div className="page wide">
      <header className="dash-header">
        <div className="dash-title">
          <h1>
            <Folder size={28} /> {name}
          </h1>
          <p className="muted">{summary.length ? summary.join(' · ') : 'Empty'}</p>
        </div>
      </header>
      {counts.decks > 0 && (
        <section className={styles.stats} aria-label="Statistics">
          <h2>Statistics</h2>
          <div className="tiles">
            <Tile label="Decks" value={counts.decks} />
            <Tile label="Cards" value={stats.cards} />
            <Tile label="Due today" value={stats.counts.new + stats.counts.learning + stats.counts.review} hint="new, learning and due cards together" />
            <Tile label="Known" value={`${knownShare(stats.progress)}%`} tone="review" hint="share of cards that are young or mature" />
          </div>
          <CountChips counts={stats.counts} />
          <ProgressBar progress={stats.progress} legend />
        </section>
      )}
      {lines.length === 0 ? (
        <p className="muted">Nothing in this folder yet. Drag decks and notes into it in the sidebar, or use the buttons at its foot.</p>
      ) : (
        <div className={styles.tree} role="tree" aria-label={`Contents of ${name}`}>
          {counts.decks > 0 && (
            <div className={styles.head}>
              <QueueCountsHeader />
            </div>
          )}
          {lines.map(({ node, depth }) => {
            const key = node.kind === 'deck' ? `deck:${node.deck.id}` : `${node.kind}:${node.entry.path}`
            const open = (): void =>
              node.kind === 'deck' ? onOpenDeck(node.deck.id) : node.kind === 'note' ? onOpenNote(node.entry.path) : onOpenFolder(node.entry.path)
            return (
              <button key={key} type="button" role="treeitem" className={styles.row} style={{ paddingLeft: 12 + depth * 22 }} onClick={open}>
                <span className={styles.icon}>
                  {node.kind === 'deck' ? <DeckIcon deck={node.deck} className={styles.deckIcon} /> : node.kind === 'folder' ? <Folder /> : <FileText />}
                </span>
                <span className={`${styles.name} ${node.kind === 'folder' ? styles.folder : ''}`}>
                  {node.kind === 'deck' ? node.deck.name.split('::').at(-1) : node.entry.name}
                </span>
                {node.kind === 'deck' && <QueueCounts counts={node.deck.counts} />}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
