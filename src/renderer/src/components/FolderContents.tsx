import { ChevronRight, ChevronsDownUp, ChevronsUpDown, FileText, Folder, FolderOpen, Presentation } from 'lucide-react'
import { Fragment, useState, type KeyboardEvent, type ReactNode } from 'react'
import type { DeckInfo } from '../../../shared/api'
import { countContent, type ContentCounts, type ContentNode } from '../../../shared/folders'
import styles from '../css/FolderContents.module.css'
import { plural } from '../util'
import { QueueCounts, QueueCountsHeader } from './CountChips'
import { DeckToggle, useOpenDecks } from './DeckCards'
import { FileIcon } from './FileIcon'
import { Button } from './shadcn/button'
import { useSharedSpaces } from '../sharedSpaces'
import { WorkerMark } from './SpaceActivityEntry'
import { DeckIcon } from './ui'

interface Line {
  node: ContentNode
  key: string
  depth: number
  /** Whether what is in a folder shows; null for an empty folder and all other lines. */
  open: boolean | null
}

const keyOf = (node: ContentNode): string => (node.kind === 'deck' ? `deck:${node.deck.id}` : `${node.kind}:${node.entry.path}`)
const childrenOf = (node: ContentNode): ContentNode[] => (node.kind === 'deck' || node.kind === 'folder' ? node.children : [])
const nameOf = (node: ContentNode): string => (node.kind === 'deck' ? node.deck.name.split('::').at(-1)! : node.entry.name)

const toLines = (nodes: readonly ContentNode[], isOpen: (key: string, depth: number) => boolean, depth = 0): Line[] =>
  nodes.flatMap((node): Line[] => {
    const key = keyOf(node)
    const children = childrenOf(node)
    const open = node.kind === 'folder' && children.length > 0 ? isOpen(key, depth) : null
    return [{ node, key, depth, open }, ...(open === false ? [] : toLines(children, isOpen, depth + 1))]
  })

/** "2 decks", "5 notes" and so on, for the kinds there are any of. */
export const countLabels = (counts: ContentCounts): string[] =>
  [
    counts.decks ? plural(counts.decks, 'deck') : '',
    counts.notes ? plural(counts.notes, 'note') : '',
    counts.pdfs ? plural(counts.pdfs, 'PDF') : '',
    counts.files ? plural(counts.files, 'file') : '',
    counts.folders ? plural(counts.folders, 'folder') : ''
  ].filter(Boolean)

function NodeIcon({ node, open }: { node: ContentNode; open: boolean | null }): ReactNode {
  switch (node.kind) {
    case 'deck':
      return <DeckIcon deck={node.deck} className={styles.deckIcon} />
    case 'folder':
      return open ? <FolderOpen /> : <Folder />
    case 'pdf':
      return <Presentation />
    case 'file':
      return <FileIcon path={node.entry.path} className={styles.fileIcon} />
    case 'note':
      return <FileText />
  }
}

/** Everything in a folder as one tree. Only the first level starts unfolded, so a big folder stays an overview. */
export function FolderContents({
  name,
  nodes,
  onOpen,
  renderCards
}: {
  name: string
  nodes: readonly ContentNode[]
  onOpen: (node: ContentNode) => void
  /** The cards of a deck, shown below its line. */
  renderCards: (deck: DeckInfo) => ReactNode
}) {
  const { spaces: sharedSpaces } = useSharedSpaces()
  const openDecks = useOpenDecks()
  const [folded, setFolded] = useState<{ all: boolean | null; changed: Readonly<Record<string, boolean>> }>({ all: null, changed: {} })
  const lines = toLines(nodes, (key, depth) => folded.changed[key] ?? folded.all ?? depth === 0)
  const setOpen = (key: string, open: boolean): void => setFolded((f) => ({ ...f, changed: { ...f.changed, [key]: open } }))
  const foldable = lines.some((line) => line.open !== null)
  const allOpen = lines.every((line) => line.open !== false)

  const onKeyDown = (e: KeyboardEvent, { node, key, open }: Line): void => {
    if (e.target !== e.currentTarget) return
    if (e.key === 'Enter' || e.key === ' ') onOpen(node)
    else if (e.key === 'ArrowRight' && open === false) setOpen(key, true)
    else if (e.key === 'ArrowLeft' && open) setOpen(key, false)
    else return
    e.preventDefault()
  }

  return (
    <section className={styles.contents}>
      <div className={styles.head}>
        <h2>Contents</h2>
        {foldable && (
          <Button variant="ghost" size="sm" onClick={() => setFolded({ all: !allOpen, changed: {} })}>
            {allOpen ? <ChevronsDownUp /> : <ChevronsUpDown />} {allOpen ? 'Collapse all' : 'Expand all'}
          </Button>
        )}
        {countContent(nodes).decks > 0 && <QueueCountsHeader />}
      </div>
      <div role="tree" aria-label={`Contents of ${name}`}>
        {lines.map((line) => {
          const { node, key, depth, open } = line
          const label = nameOf(node)
          return (
            <Fragment key={key}>
              <div
                role="treeitem"
                tabIndex={0}
                aria-level={depth + 1}
                aria-expanded={open ?? undefined}
                className={styles.row}
                onClick={() => onOpen(node)}
                onKeyDown={(e) => onKeyDown(e, line)}
              >
                {Array.from({ length: depth }, (_, level) => (
                  <span key={level} className={styles.guide} />
                ))}
                {node.kind === 'deck' ? (
                  <span className={styles.chevron}>
                    <DeckToggle deck={node.deck} open={openDecks.isOpen(node.deck.id)} onToggle={() => openDecks.toggle(node.deck.id)} />
                  </span>
                ) : open === null ? (
                  <span className={styles.chevron} />
                ) : (
                  <button
                    type="button"
                    tabIndex={-1}
                    className={`${styles.chevron} ${open ? styles.open : ''}`}
                    aria-label={`${open ? 'Collapse' : 'Expand'} ${label}`}
                    onClick={(e) => {
                      e.stopPropagation()
                      setOpen(key, !open)
                    }}
                  >
                    <ChevronRight />
                  </button>
                )}
                <span className={`${styles.icon} ${node.kind === 'folder' ? styles.folderIcon : ''}`}>
                  <NodeIcon node={node} open={open} />
                </span>
                <span className={`${styles.name} ${node.kind === 'folder' ? styles.folder : ''}`} title={label}>
                  {label}
                </span>
                {sharedSpaces.length > 0 && node.kind !== 'folder' && <WorkerMark {...(node.kind === 'deck' ? { deckId: node.deck.id } : { path: node.entry.path })} />}
                {node.kind === 'folder' && (
                  <span className={styles.summary}>{countLabels(countContent(node.children)).join(' · ') || 'Empty'}</span>
                )}
                {node.kind === 'deck' && <QueueCounts counts={node.deck.counts} />}
              </div>
              {node.kind === 'deck' && openDecks.isOpen(node.deck.id) && (
                <div className={styles.cards} style={{ paddingLeft: `${depth * 1.6}rem` }}>
                  {renderCards(node.deck)}
                </div>
              )}
            </Fragment>
          )
        })}
      </div>
    </section>
  )
}
