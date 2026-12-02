import { FileText, Folder, GraduationCapIcon, Import, Presentation, SlidersHorizontal, Sparkles, Upload } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import type { DeckInfo, FolderOptions } from '../../../shared/api'
import type { ImportedIntoFolder } from '../../../shared/spaceFile'
import { contentTree, countContent, decksBelow, findFolderNode, type ContentNode } from '../../../shared/folders'
import { noteName, type NoteEntry } from '../../../shared/notes'
import type { PdfFile } from '../../../shared/pdfs'
import { QueueCounts, QueueCountsHeader } from '../components/CountChips'
import { FileIcon } from '../components/FileIcon'
import { FolderStats } from '../components/FolderStats'
import { FolderLimitsDialog } from '../components/FolderLimitsDialog'
import { cappedCounts, dueIn } from '../../../shared/folderLimits'
import { useFolderRooms } from '../folderRooms'
import { SpaceView } from '../components/SpaceView'
import { NamedIcon } from '../components/SpaceIcon'
import { Button } from '../components/shadcn/button'
import { generateSpace, type Space, type SpaceDefaults } from '../../../shared/spaces'
import { DEFAULT_UNDO_SHORTCUT } from '../../../shared/shortcuts'
import { isAttachmentPath } from '../dragItem'
import { PluginStatsBlocks } from '../plugins/slots'
import type { Notify } from '../util'
import { DeckIcon } from '../components/ui'
import { DeckCards, DeckToggle, useOpenDecks } from '../components/DeckCards'
import { onNotesMaybeChanged, unlessSame } from '../noteSession'
import { plural } from '../util'
import styles from '../css/FolderPage.module.css'

interface Line {
  node: ContentNode
  depth: number
}

/** "10 new and 50 reviews a day", for the limits that are set; empty without any. */
const limitSummary = (limits: FolderOptions | null): string => {
  const parts = [limits?.newPerDay != null && `${limits.newPerDay} new`, limits?.reviewsPerDay != null && `${limits.reviewsPerDay} reviews`].filter(Boolean)
  return parts.length ? `${parts.join(' and ')} a day` : ''
}

const flatten = (nodes: readonly ContentNode[], depth = 0): Line[] =>
  nodes.flatMap((node): Line[] =>
    node.kind === 'deck' || node.kind === 'folder' ? [{ node, depth }, ...flatten(node.children, depth + 1)] : [{ node, depth }]
  )

/** The page of a folder: everything in it, decks, notes and folders below it, as one tree. */
export function FolderPage({
  decks,
  path,
  onOpenDeck,
  onOpenNote,
  onOpenPdf,
  onOpenFolder,
  onStudy = () => {},
  space = null,
  spaceDefaults,
  onSpace = () => {},
  onReviseSpace = () => {},
  undoShortcut = DEFAULT_UNDO_SHORTCUT,
  onDeleteSpace = () => {},
  onUnspace = () => {},
  favorite = false,
  onFavorite = () => {},
  onStudyAll = () => {},
  onStudyFolder = () => {},
  onGraph = () => {},
  reloadDecks = () => Promise.resolve(),
  onMoved = () => {},
  onImported = () => {},
  onDeleteDeck = () => {},
  onShareDeck = () => {},
  onForgetAll = () => {},
  version = 0,
  notify = () => {},
  spaceFolders
}: {
  decks: DeckInfo[]
  path: string
  onOpenDeck: (id: number) => void
  onOpenNote: (path: string) => void
  onOpenPdf?: (path: string) => void
  onOpenFolder: (path: string) => void
  onStudy?: (id: number) => void
  /** The folder's space, if it has one. */
  space?: Space | null
  spaceDefaults?: SpaceDefaults
  /** Saves the folder's space; null removes it. */
  onSpace?: (space: Space | null) => void
  /** Changes the folder's space as it is stored now, for undoing a change made earlier. */
  onReviseSpace?: (update: (space: Space) => Space) => void
  /** The shortcut that undoes, as the settings have it. */
  undoShortcut?: string
  /** Asks to delete the space with its folder. */
  onDeleteSpace?: () => void
  /** Makes the space a plain folder again. */
  onUnspace?: () => void
  /** Whether the space is among the favorites. */
  favorite?: boolean
  onFavorite?: (favorite: boolean) => void
  /** Studies these decks together. */
  onStudyAll?: (deckIds: number[]) => void
  /** Studies the decks of a folder inside the space. */
  onStudyFolder?: (path: string, deckIds: number[]) => void
  /** Opens the card graph of these decks. */
  onGraph?: (deckIds: number[]) => void
  /** Reads the decks again, after cards changed. */
  reloadDecks?: () => Promise<void>
  /** A note, file or folder got a new path. */
  onMoved?: (from: string, to: string | null) => void
  /** A file imported into this folder made this. */
  onImported?: (result: ImportedIntoFolder) => void
  /** Asks to delete a deck, with its cards. */
  onDeleteDeck?: (deck: DeckInfo) => void
  onShareDeck?: (deck: DeckInfo) => void
  /** Makes all cards of these decks new again (asked first). */
  onForgetAll?: (decks: DeckInfo[]) => void
  version?: number
  notify?: Notify
  /** The folders that have a space. */
  spaceFolders?: ReadonlySet<string>
}) {
  const [notes, setNotes] = useState<NoteEntry[] | null>(null)
  const [pdfs, setPdfs] = useState<PdfFile[]>([])
  const [otherFiles, setOtherFiles] = useState<{ path: string; name: string; bytes: number }[]>([])
  const openDecks = useOpenDecks()
  const reload = useCallback(() => {
    void window.api.noteTree().then(
      (tree) => setNotes(unlessSame<NoteEntry[] | null>(tree)),
      () => setNotes([])
    )
    void window.api.pdfList('').then(
      (list) => setPdfs(unlessSame<PdfFile[]>(list)),
      () => setPdfs([])
    )
    void window.api.noteFiles?.('').then(
      (list) => setOtherFiles(unlessSame(list.filter((f) => !isAttachmentPath(f.path)))),
      () => setOtherFiles([])
    )
  }, [])
  useEffect(() => {
    reload()
    return onNotesMaybeChanged(reload)
  }, [reload])

  const rooms = useFolderRooms()
  const [limits, setLimits] = useState<FolderOptions | null>(null)
  const [editingLimits, setEditingLimits] = useState(false)
  const loadLimits = useCallback(() => {
    void window.api.getFolderOptions(path).then(setLimits, () => setLimits(null))
  }, [path])
  useEffect(loadLimits, [loadLimits])

  const folder = notes && findFolderNode(contentTree(decks, notes, pdfs, otherFiles), path)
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
    counts.pdfs ? plural(counts.pdfs, 'PDF') : '',
    counts.files ? plural(counts.files, 'file') : '',
    counts.folders ? plural(counts.folders, 'folder') : '',
    limitSummary(limits) && `limit ${limitSummary(limits)}`
  ].filter(Boolean)
  const lines = flatten(folder.children)

  const showSpace = space !== null
  const exportHere = (): void =>
    void window.api.exportFolder(path).then(
      (done) => done && notify(`Exported “${name}” (${plural(done.decks, 'deck')}, ${plural(done.notes, 'note')}, ${plural(done.files, 'file')})`),
      (e: unknown) => notify(e instanceof Error ? e.message : String(e), 'error')
    )
  const importHere = (): void =>
    void window.api.importIntoFolder(path).then(
      (result) => result && onImported(result),
      (e: unknown) => notify(e instanceof Error ? e.message : String(e), 'error')
    )
  const below = decksBelow(folder.children)
  const due = dueIn(cappedCounts(below, rooms))
  return (
    <div className="page wide">
      <header className="dash-header">
        <div className="dash-title">
          <h1>
            {showSpace ? <NamedIcon name={space.icon} size={28} /> : <Folder size={28} />} {name}
          </h1>
          <p className="muted">{summary.length ? summary.join(' · ') : 'Empty'}</p>
        </div>
        <div className="row-actions">
          {counts.decks > 0 && (
            <Button variant="outline" onClick={() => setEditingLimits(true)} title="How many new cards and reviews all the decks in here may have each day">
              <SlidersHorizontal /> Daily limits
            </Button>
          )}
          {!showSpace && due > 0 && (
            <Button onClick={() => onStudyAll(below.map((d) => d.id))} title="Study the due and new cards of all decks in this folder together">
              <GraduationCapIcon size={18} /> Study ({due})
            </Button>
          )}
          {!showSpace && (
            <>
              <Button variant="outline" onClick={importHere} title="Import a deck file, a space file (.bsspace) or an Anki package into this folder">
                <Import /> Import
              </Button>
              <Button variant="outline" onClick={exportHere} title="Save this folder, with its decks, notes and files, as a .bsspace file">
                <Upload /> Export
              </Button>
            </>
          )}
          {!showSpace && spaceDefaults && (
            <Button onClick={() => onSpace(generateSpace(folder.children, spaceDefaults))} title="Make this folder a space: a page that collects and sorts its learning material">
              <Sparkles /> Make it a space
            </Button>
          )}
        </div>
      </header>
      {editingLimits && <FolderLimitsDialog path={path} name={name} notify={notify} onClose={() => setEditingLimits(false)} onSaved={loadLimits} />}
      {showSpace && spaceDefaults && (
        <SpaceView
          folder={path}
          name={name}
          nodes={folder.children}
          decks={decks}
          space={space}
          defaults={spaceDefaults}
          version={version}
          notify={notify}
          spaceFolders={spaceFolders}
          onChange={onSpace}
          onRevise={onReviseSpace}
          undoShortcut={undoShortcut}
          onDelete={onDeleteSpace}
          onUnspace={onUnspace}
          favorite={favorite}
          onFavorite={onFavorite}
          onStudyAll={onStudyAll}
          onStudyDeck={onStudy}
          onStudyFolder={onStudyFolder}
          onGraph={onGraph}
          onCardsChanged={() => void reloadDecks()}
          onMoved={onMoved}
          onImported={onImported}
          onDeleteDeck={onDeleteDeck}
          onShareDeck={onShareDeck}
          onForgetAll={onForgetAll}
          onOpenDeck={onOpenDeck}
          onStudy={onStudy}
          onOpenNote={onOpenNote}
          onOpenPdf={onOpenPdf}
          onOpenFolder={onOpenFolder}
        />
      )}
      {!showSpace && counts.decks > 0 && (
        <>
          <FolderStats nodes={folder.children} />
          <PluginStatsBlocks deckIds={below.map((d) => d.id)} version={version} notify={notify} />
        </>
      )}
      {showSpace ? null : lines.length === 0 ? (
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
              node.kind === 'deck'
                ? onOpenDeck(node.deck.id)
                : node.kind === 'note'
                  ? onOpenNote(node.entry.path)
                  : node.kind === 'pdf'
                    ? onOpenPdf?.(node.entry.path)
                    : node.kind === 'file'
                      ? void window.api.openNoteFile?.(node.entry.path)
                      : onOpenFolder(node.entry.path)
            const deckOpen = node.kind === 'deck' && openDecks.isOpen(node.deck.id)
            return (
              <div key={key} className={styles.line} style={{ paddingLeft: depth * 22 }}>
                <div className={styles.lineHead}>
                  <span className={styles.toggle}>
                    {node.kind === 'deck' && <DeckToggle deck={node.deck} open={deckOpen} onToggle={() => openDecks.toggle(node.deck.id)} />}
                  </span>
                  <button type="button" role="treeitem" className={styles.row} onClick={open}>
                    <span className={styles.icon}>
                      {node.kind === 'deck' ? (
                        <DeckIcon deck={node.deck} className={styles.deckIcon} />
                      ) : node.kind === 'folder' ? (
                        <Folder />
                      ) : node.kind === 'pdf' ? (
                        <Presentation />
                      ) : node.kind === 'file' ? (
                        <FileIcon path={node.entry.path} />
                      ) : (
                        <FileText />
                      )}
                    </span>
                    <span className={`${styles.name} ${node.kind === 'folder' ? styles.folder : ''}`}>
                      {node.kind === 'deck' ? node.deck.name.split('::').at(-1) : node.entry.name}
                    </span>
                    {node.kind === 'deck' && <QueueCounts counts={node.deck.counts} />}
                  </button>
                </div>
                {node.kind === 'deck' && deckOpen && (
                  <DeckCards deck={node.deck} decks={decks} version={version} notify={notify} onChanged={() => void reloadDecks()} />
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
