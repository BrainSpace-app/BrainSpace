import { ChevronRight, ChevronsDownUp, ChevronsUpDown, FileText, Folder, FolderOpen, Presentation } from 'lucide-react'
import { Fragment, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import type { DeckInfo } from '../../../shared/api'
import { countContent, type ContentCounts, type ContentNode } from '../../../shared/folders'
import styles from '../css/FolderContents.module.css'
import { plural } from '../util'
import { QueueCounts, QueueCountsHeader } from './CountChips'
import { DeckToggle, useOpenDecks } from './DeckCards'
import { FileIcon } from './FileIcon'
import { Button } from './shadcn/button'
import { isPrivatePath } from '../../../shared/sharedSpaces'
import { useSharedSpaces } from '../sharedSpaces'
import { PrivateMark } from './PrivateMark'
import { useContextMenu, type MenuItem } from './RowMenu'
import { WorkerMark } from './SpaceActivityEntry'
import { DeckIcon } from './ui'

interface Line {
  node: ContentNode
  key: string
  depth: number
  /** Whether what is in a folder shows; null for an empty folder and all other lines. */
  open: boolean | null
  onlyForMe: boolean
}

const keyOf = (node: ContentNode): string => (node.kind === 'deck' ? `deck:${node.deck.id}` : `${node.kind}:${node.entry.path}`)
const childrenOf = (node: ContentNode): ContentNode[] => (node.kind === 'deck' || node.kind === 'folder' ? node.children : [])
const nameOf = (node: ContentNode): string => (node.kind === 'deck' ? node.deck.name.split('::').at(-1)! : node.entry.name)

const placeOfNode = (node: ContentNode): string | null => (node.kind === 'deck' ? (node.deck.folderPath ?? null) : node.entry.path)

const toLines = (nodes: readonly ContentNode[], isOpen: (key: string, depth: number) => boolean, isPrivate: (path: string) => boolean, depth = 0, isInside = false): Line[] =>
  nodes.flatMap((node): Line[] => {
    const key = keyOf(node)
    const children = childrenOf(node)
    const open = node.kind === 'folder' && children.length > 0 ? isOpen(key, depth) : null
    const place = placeOfNode(node)
    const onlyForMe = place === null ? isInside : isPrivate(place)
    return [{ node, key, depth, open, onlyForMe }, ...(open === false ? [] : toLines(children, isOpen, isPrivate, depth + 1, onlyForMe))]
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
  menuOf = () => [],
  renderCards
}: {
  name: string
  nodes: readonly ContentNode[]
  onOpen: (node: ContentNode) => void
  menuOf?: (node: ContentNode) => MenuItem[]
  /** The cards of a deck, shown below its line. */
  renderCards: (deck: DeckInfo) => ReactNode
}) {
  const { spaces: sharedSpaces } = useSharedSpaces()
  const openDecks = useOpenDecks()
  const context = useContextMenu()
  const [folded, setFolded] = useState<{ all: boolean | null; changed: Readonly<Record<string, boolean>> }>({ all: null, changed: {} })
  const lines = toLines(nodes, (key, depth) => folded.changed[key] ?? folded.all ?? depth === 0, (path) => isPrivatePath(sharedSpaces, path))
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

  const showMenu = (e: MouseEvent, node: ContentNode): void => {
    const items = menuOf(node)
    if (items.length) context.show(e, [['Open', () => onOpen(node)], ...items])
  }

  return (
    <section className={styles.contents}>
      {context.menu}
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
          const { node, key, depth, open, onlyForMe } = line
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
                onContextMenu={(e) => showMenu(e, node)}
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
                {onlyForMe && <PrivateMark />}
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
