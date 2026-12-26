import { Folder, GraduationCapIcon, Import, SlidersHorizontal, Sparkles, Upload } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { DeckInfo, FolderOptions } from '../../../shared/api'
import type { ImportedIntoFolder } from '../../../shared/spaceFile'
import { contentTree, countContent, decksBelow, findFolderNode, type ContentNode } from '../../../shared/folders'
import { noteName } from '../../../shared/notes'
import { DeckCards } from '../components/DeckCards'
import { countLabels, FolderContents } from '../components/FolderContents'
import { FolderStats } from '../components/FolderStats'
import { FolderLimitsDialog } from '../components/FolderLimitsDialog'
import { cappedCounts, dueIn } from '../../../shared/folderLimits'
import { useFolderRooms } from '../folderRooms'
import { SpaceView } from '../components/SpaceView'
import { Button } from '../components/shadcn/button'
import type { Space, SpaceDefaults } from '../../../shared/spaces'
import { DEFAULT_UNDO_SHORTCUT } from '../../../shared/shortcuts'
import { PluginStatsBlocks } from '../plugins/slots'
import { plural, type Notify } from '../util'
import { useNoteContents } from '../noteContents'
import { crossingMessage, isPrivateFolder, placeItems, placeName, placeOf, placeTitle, useSharedSpaces, withoutPrivate } from '../sharedSpaces'
import { sharedWith } from '../../../shared/sharedSpaces'
import type { MenuItem } from '../components/RowMenu'
import { moveTogether } from '../moveTogether'
import type { Chosen } from '../treeSelection'
import styles from '../css/FolderPage.module.css'
import dashboard from '../css/Dashboard.module.css'

/** "10 new and 50 reviews a day", for the limits that are set; empty without any. */
const limitSummary = (limits: FolderOptions | null): string => {
  const parts = [limits?.newPerDay != null && `${limits.newPerDay} new`, limits?.reviewsPerDay != null && `${limits.reviewsPerDay} reviews`].filter(Boolean)
  return parts.length ? `${parts.join(' and ')} a day` : ''
}

/** The page of a folder: everything in it, decks, notes and folders below it, as one tree. */
export function FolderPage({
  decks,
  decksLoaded,
  path,
  onOpenDeck,
  onOpenNote,
  onOpenPdf,
  onOpenFolder,
  onStudy = () => {},
  space = null,
  spaceDefaults,
  onMakeSpace = () => {},
  onReviseSpace = () => {},
  undoShortcut = DEFAULT_UNDO_SHORTCUT,
  onDeleteSpace = () => {},
  onUnspace = () => {},
  favorite = false,
  onFavorite = () => {},
  onStudyAll = () => {},
  onAddCards = () => {},
  onSearch = () => {},
  onStudyFolder = () => {},
  onGraph = () => {},
  reloadDecks = () => Promise.resolve(),
  onMoved = () => {},
  onImported = () => {},
  onDeleteDeck = () => {},
  onExportDeck = () => {},
  onForgetAll = () => {},
  onSyncSettings = () => {},
  onShowSharedDeck = () => {},
  version = 0,
  notify = () => {},
  spaceFolders
}: {
  decks: DeckInfo[]
  decksLoaded?: boolean
  path: string
  onOpenDeck: (id: number) => void
  onOpenNote: (path: string) => void
  onOpenPdf?: (path: string) => void
  onOpenFolder: (path: string) => void
  onStudy?: (id: number) => void
  /** The folder's space, if it has one. */
  space?: Space | null
  spaceDefaults?: SpaceDefaults
  onMakeSpace?: () => void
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
  onAddCards?: (deckId: number) => void
  onSearch?: () => void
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
  onExportDeck?: (deck: DeckInfo) => void
  /** Makes all cards of these decks new again (asked first). */
  onForgetAll?: (decks: DeckInfo[]) => void
  onSyncSettings?: () => void
  onShowSharedDeck?: (space: string, deck: string) => void
  version?: number
  notify?: Notify
  /** The folders that have a space. */
  spaceFolders?: ReadonlySet<string>
}) {
  const contents = useNoteContents({ poll: true })
  const rooms = useFolderRooms()
  const [limits, setLimits] = useState<FolderOptions | null>(null)
  const [editingLimits, setEditingLimits] = useState(false)
  const loadLimits = useCallback(() => {
    void window.api.getFolderOptions(path).then(setLimits, () => setLimits(null))
  }, [path])
  useEffect(loadLimits, [loadLimits, version])

  const { spaces: sharedSpaces } = useSharedSpaces()
  const tree = useMemo(() => contents && contentTree(decks, contents.notes, contents.pdfs, contents.files), [contents, decks])
  const folder = useMemo(() => tree && findFolderNode(tree, path), [tree, path])
  const privateFolder = useMemo(() => {
    const mount = tree && sharedWith(sharedSpaces, path)
    return mount && mount.path !== path ? findFolderNode(tree, mount.path)?.children.find((node) => node.kind === 'folder' && isPrivateFolder(sharedSpaces, node.entry.path)) : undefined
  }, [tree, sharedSpaces, path])
  const name = placeName(sharedSpaces, path) ?? noteName(path.split('/').at(-1) ?? path)
  if (!folder) {
    return (
      <div className="page wide">
        <header className="dash-header">
          <div className="dash-title">
            <h1>
              <Folder size={28} /> {name}
            </h1>
            {contents && <p className="muted">This folder does not exist any more.</p>}
          </div>
        </header>
      </div>
    )
  }

  const counts = countContent(folder.children)
  const summary = [...countLabels(counts), ...(limitSummary(limits) ? [`limit ${limitSummary(limits)}`] : [])]
  const openNode = (node: ContentNode): void => {
    if (node.kind === 'deck') onOpenDeck(node.deck.id)
    else if (node.kind === 'note') onOpenNote(node.entry.path)
    else if (node.kind === 'pdf') onOpenPdf?.(node.entry.path)
    else if (node.kind === 'file') void window.api.openNoteFile?.(node.entry.path)
    else onOpenFolder(node.entry.path)
  }

  const showSpace = space !== null
  const placeMenu = (node: ContentNode): MenuItem[] => {
    const item: Chosen = node.kind === 'deck' ? { kind: 'deck', id: node.deck.id } : { kind: node.kind === 'pdf' ? 'file' : node.kind, path: node.entry.path }
    const from = placeOf(decks, item)
    return placeItems(sharedSpaces, node.kind === 'deck' ? { kind: 'deck', folder: node.deck.folderPath ?? null } : { kind: node.kind, path: node.entry.path }, notify, (into) =>
      moveTogether({
        items: [item],
        folder: into,
        title: placeTitle(sharedSpaces, into),
        decks,
        reload: reloadDecks,
        onNoteMoved: onMoved,
        notify,
        say: () => crossingMessage(sharedSpaces, node.kind === 'deck' ? node.deck.name : node.entry.name, [from], into)
      })
    )
  }
  const exportHere = (): void =>
    void window.api.exportFolder(path).then(
      (done) => done && notify(`Exported “${name}” (${plural(done.decks, 'deck')}, ${plural(done.notes, 'note')}, ${plural(done.files, 'file')})${withoutPrivate(sharedSpaces, path)}`),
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
    <div className={showSpace ? `page ${dashboard.overview}` : 'page wide'}>
      {(!showSpace || !spaceDefaults) && (
        <header className="dash-header">
          <div className="dash-title">
            <h1>
              <Folder size={28} /> {name}
            </h1>
            <p className={`muted ${styles.summary}`}>{summary.length ? summary.join(' · ') : 'Empty'}</p>
          </div>
          <div className="row-actions">
            {counts.decks > 0 && (
              <Button variant="outline" onClick={() => setEditingLimits(true)} title="How many new cards and reviews all the decks in here may have each day">
                <SlidersHorizontal /> Daily limits
              </Button>
            )}
            {due > 0 && (
              <Button onClick={() => onStudyAll(below.map((d) => d.id))} title="Study the due cards of all decks in this folder together">
                <GraduationCapIcon size={18} /> Study ({due})
              </Button>
            )}
            <Button variant="outline" onClick={importHere} title="Import a deck file, a space file (.bsspace) or an Anki package into this folder">
              <Import /> Import
            </Button>
            <Button variant="outline" onClick={exportHere} title="Save this folder, with its decks, notes and files, as a .bsspace file">
              <Upload /> Export
            </Button>
            {spaceDefaults && (
              <Button onClick={onMakeSpace} title="Make this folder a space: a page that collects and sorts its learning material">
                <Sparkles /> Make it a space
              </Button>
            )}
          </div>
        </header>
      )}
      {editingLimits && <FolderLimitsDialog path={path} name={name} newCards={below.reduce((sum, d) => sum + d.progress.new, 0)} notify={notify} onClose={() => setEditingLimits(false)} onSaved={() => { loadLimits(); void reloadDecks() }} />}
      {showSpace && spaceDefaults && (
        <SpaceView
          folder={path}
          summary={summary.join(' · ') || 'Empty'}
          onLimits={() => setEditingLimits(true)}
          name={name}
          nodes={folder.children}
          privateFolder={privateFolder}
          decks={decks}
          decksLoaded={decksLoaded}
          space={space}
          defaults={spaceDefaults}
          version={version}
          notify={notify}
          spaceFolders={spaceFolders}
          // a change that arrives late does not bring back a space that is a folder again
          onChange={(next) => onReviseSpace(() => next)}
          onRevise={onReviseSpace}
          undoShortcut={undoShortcut}
          onDelete={onDeleteSpace}
          onUnspace={onUnspace}
          favorite={favorite}
          onFavorite={onFavorite}
          onStudyAll={onStudyAll}
          onAddCards={onAddCards}
          onSearch={onSearch}
          onStudyDeck={onStudy}
          onStudyFolder={onStudyFolder}
          onGraph={onGraph}
          onCardsChanged={() => void reloadDecks()}
          onMoved={onMoved}
          onImported={onImported}
          onDeleteDeck={onDeleteDeck}
          onExportDeck={onExportDeck}
          onForgetAll={onForgetAll}
          onSyncSettings={onSyncSettings}
          onShowSharedDeck={onShowSharedDeck}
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
      {showSpace ? null : folder.children.length === 0 ? (
        <p className="muted">Nothing in this folder yet. Drag decks and notes into it in the sidebar, or click the + next to its name there.</p>
      ) : (
        <FolderContents
          key={path}
          name={name}
          nodes={folder.children}
          onOpen={openNode}
          menuOf={placeMenu}
          renderCards={(deck) => <DeckCards deck={deck} decks={decks} version={version} notify={notify} onChanged={() => void reloadDecks()} />}
        />
      )}
    </div>
  )
}
