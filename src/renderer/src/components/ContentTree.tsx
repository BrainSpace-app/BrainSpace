import { ChevronRight, FileText, Folder, Lock, MoreHorizontal, Network, Plus, Presentation } from 'lucide-react'
import type { ImportedIntoFolder } from '../../../shared/spaceFile'
import { memo, useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import type { DeckInfo } from '../../../shared/api'
import { contentTree, decksBelow, type ContentNode, type TreeFile } from '../../../shared/folders'
import { cappedCounts, dueIn } from '../../../shared/folderLimits'
import { useFolderRooms } from '../folderRooms'
import { isWithin, movedPath, parentPath, type NoteEntry } from '../../../shared/notes'
import type { PdfFile } from '../../../shared/pdfs'
import { displayPath } from '../decks'
import type { OpenPane } from '../splitView'
import {
  extractDroppedItems,
  getActiveCarried,
  hasCarried,
  hasExternalFiles,
  hasFavoriteDrag,
  isDragOutside,
  readCarried,
  setActiveCarried,
  setCarriedTogether,
  writeCarried,
  type CarriedItem
} from '../dragItem'
import { useRequest, useRun } from '../hooks'
import { notesChanged, rereadOpenNote, saveOpenNote } from '../noteSession'
import { reloadNoteContents, useNoteContents } from '../noteContents'
import { useSetting } from '../settings'
import { copyDroppedFiles } from '../sidebarDrop'
import { plural, type Notify } from '../util'
import { CopyProgress, useCopyProgress } from './CopyProgress'
import { FileIcon } from './FileIcon'
import { useContextMenu, type MenuItem } from './RowMenu'
import { Button } from './shadcn/button'
import { DropdownMenuItem } from './shadcn/dropdown-menu'
import { MenuButton, SharedMenuProvider } from './SharedMenu'
import { DeckIcon, NameForm } from './ui'
import styles from '../css/ContentTree.module.css'
import { SpaceIcon } from './SpaceIcon'
import { SharedMark } from './SharedSpaceEntry'
import { PrivateMark } from './PrivateMark'
import { WorkerMark } from './SpaceActivityEntry'
import { moveTogether } from '../moveTogether'
import { isMac, isMobile } from '../platform'
import { between, outermost, toggled, type Chosen } from '../treeSelection'
import { isPrivatePath } from '../../../shared/sharedSpaces'
import { crossingMessage, isPrivateFolder, leavingTogether, placeItems, placeOf, placeSeveral, placePath, placeTitle, useSharedSpaces, withoutPrivate } from '../sharedSpaces'

const readDecks = (stored: unknown): number[] => (Array.isArray(stored) ? stored.filter((id): id is number => typeof id === 'number') : [])
const readNotes = (stored: unknown): string[] => (Array.isArray(stored) ? stored.filter((path): path is string => typeof path === 'string') : [])

function useOpenSet<T>(key: string, read: (stored: unknown) => T[]): [ReadonlySet<T>, (update: (prev: ReadonlySet<T>) => ReadonlySet<T>) => void] {
  const [list, setList] = useSetting(key, read)
  const open = useMemo(() => new Set(list), [list])
  const setOpen = useCallback((update: (prev: ReadonlySet<T>) => ReadonlySet<T>) => setList((now) => [...update(new Set(now))]), [setList])
  return [open, setOpen]
}

type Editing =
  | { kind: 'deck'; parentId: number | null; folder?: string }
  | { kind: 'note' | 'folder'; folder: string }
  | { kind: 'rename'; path: string }
  | null

const keyOf = (node: ContentNode): string => (node.kind === 'deck' ? `deck:${node.deck.id}` : `note:${node.entry.path}`)

const NOTHING_CHOSEN: ReadonlySet<string> = new Set()

const carriedOf = (node: ContentNode): Chosen =>
  node.kind === 'deck'
    ? { kind: 'deck', id: node.deck.id }
    : node.kind === 'folder'
      ? { kind: 'folder', path: node.entry.path }
      : node.kind === 'note'
        ? { kind: 'note', path: node.entry.path }
        : { kind: 'file', path: node.entry.path }

const carriedKey = (item: CarriedItem): string | null =>
  item.kind === 'deck' ? `deck:${item.id}` : item.kind === 'image' ? null : `note:${item.path}`

interface Row {
  node: ContentNode
  depth: number
  parent: string | null
  /** The open space this row is in (the outermost one), framed together in the tree. */
  space: string | null
}

const indent = (depth: number): number => 6 + depth * 14

/** Unified sidebar tree of decks, shared folders and notes. */
export function ContentTree({
  decks,
  activeDeckId,
  activeNote,
  activePdf = null,
  activeFolder = null,
  spaceFolders,
  onDeleteSpace,
  onUnspace,
  onStudyDeck,
  onStudyFolder,
  onGraphFolder,
  onOpenDeck,
  onOpenNote,
  onOpenPdf,
  onOpenBeside,
  onOpenFolder,
  onNoteMoved,
  onImported,
  onDeleteDeck,
  onForgetDeck,
  onPrintDeck,
  onPrintFolder,
  onShareDeck,
  onExportDeck,
  reload,
  notify,
  newDeckRequest,
  newNoteRequest = 0,
  newFolderRequest = 0,
  createButton
}: {
  decks: DeckInfo[]
  activeDeckId: number | null | undefined
  activeNote: string | null
  activePdf?: string | null
  /** The folder whose page is open. */
  activeFolder?: string | null
  /** The folders that have a space, marked with their own icon. */
  spaceFolders?: ReadonlySet<string>
  /** Asks to delete a space with its folder. */
  onDeleteSpace?: (path: string) => void
  /** Makes a space a plain folder again. */
  onUnspace?: (path: string) => void
  /** Studies a deck, from the button next to it. */
  onStudyDeck?: (id: number) => void
  /** Studies the decks of a folder or a space together. */
  onStudyFolder?: (path: string, deckIds: number[]) => void
  /** Opens the card graph of a space's decks. */
  onGraphFolder?: (path: string, deckIds: number[]) => void
  onOpenDeck: (id: number) => void
  onOpenNote: (path: string) => void
  onOpenPdf?: (path: string) => void
  /** Opens a note or PDF in the split view, next to the page that is open. */
  onOpenBeside?: (pane: OpenPane) => void
  /** Opens the page that lists everything in a folder. */
  onOpenFolder?: (path: string) => void
  /** A note or folder got a new path (renamed, moved), or none (moved to the Trash). */
  onNoteMoved: (from: string, to: string | null) => void
  /** A file imported by dropping it or by the Import menu item made this: the app says it and offers the undo. */
  onImported?: (result: ImportedIntoFolder) => void
  onDeleteDeck: (deck: DeckInfo) => void
  onForgetDeck: (deck: DeckInfo) => void
  onPrintDeck: (deck: DeckInfo) => void
  /** Opens the dialog to print the cards of the decks in a folder or space. */
  onPrintFolder?: (folder: { path: string; name: string; decks: DeckInfo[] }) => void
  onShareDeck: (deck: DeckInfo) => void
  /** Opens the dialog to save the deck as a deck file, to share it. */
  onExportDeck?: (deck: DeckInfo) => void
  reload: () => Promise<void>
  notify: Notify
  /** Bumped by the menu's New Deck… */
  newDeckRequest: number
  newNoteRequest?: number
  newFolderRequest?: number
  createButton?: ReactNode
}) {
  const contents = useNoteContents()
  const [openDecks, setOpenDecks] = useOpenSet('expandedDecks', readDecks)
  const [openFolders, setOpenFolders] = useOpenSet('expandedNotes', readNotes)
  const [editing, setEditing] = useState<Editing>(null)
  const [dragged, setDragged] = useState<CarriedItem | null>(null)
  const [chosenKeys, setChosenKeys] = useState<ReadonlySet<string>>(NOTHING_CHOSEN)
  const anchor = useRef<string | null>(null)
  const [dropFolder, setDropFolder] = useState<string | null>(null)
  const [externalDrag, setExternalDrag] = useState(false)
  const [copyTarget, setCopyTarget] = useState('Contents')
  const { copying, start: startCopy } = useCopyProgress()
  const expandTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const expandKey = useRef<string | null>(null)
  const tree = useRef<HTMLDivElement>(null)
  const context = useContextMenu()
  const run = useRun(notify)
  const picked = useRef<(() => void) | null>(null)

  const { spaces: sharedSpaces, share: shareSpace, mayLeave, mayRemove } = useSharedSpaces()
  const isAlone = (node: ContentNode): boolean => node.kind === 'folder' && isPrivateFolder(sharedSpaces, node.entry.path)
  const folderTitle = (path: string): string => placeTitle(sharedSpaces, path)

  const isSpace = (node: ContentNode): boolean => node.kind === 'folder' && !!spaceFolders?.has(node.entry.path)

  const reloadNotes = reloadNoteContents

  const openTopDeckForm = useCallback(() => setEditing({ kind: 'deck', parentId: null }), [])
  useRequest(newDeckRequest, openTopDeckForm)
  const openTopNoteForm = useCallback(() => setEditing({ kind: 'note', folder: '' }), [])
  useRequest(newNoteRequest, openTopNoteForm)
  const openTopFolderForm = useCallback(() => setEditing({ kind: 'folder', folder: '' }), [])
  useRequest(newFolderRequest, openTopFolderForm)

  const toggleDecks = useCallback(
    (ids: number[], open: boolean): void =>
      setOpenDecks((prev) => {
        const next = new Set(prev)
        for (const id of ids) {
          if (open) next.add(id)
          else next.delete(id)
        }
        return next
      }),
    [setOpenDecks]
  )

  const toggleFolders = useCallback(
    (paths: string[], open: boolean): void =>
      setOpenFolders((prev) => {
        const next = new Set(prev)
        for (const path of paths) {
          if (open) next.add(path)
          else next.delete(path)
        }
        return next
      }),
    [setOpenFolders]
  )

  const isOpen = (node: ContentNode): boolean =>
    node.kind === 'deck' ? openDecks.has(node.deck.id) : node.kind === 'folder' && openFolders.has(node.entry.path)
  const setOpen = (node: ContentNode, open: boolean): void => {
    if (node.kind === 'deck') toggleDecks([node.deck.id], open)
    else if (node.kind === 'folder') toggleFolders([node.entry.path], open)
  }

  useEffect(() => {
    if (activeDeckId == null) return
    const ancestors: number[] = []
    let parentId = decks.find((d) => d.id === activeDeckId)?.parentId ?? null
    while (parentId !== null) {
      const id = parentId
      ancestors.push(id)
      parentId = decks.find((x) => x.id === id)?.parentId ?? null
    }
    if (ancestors.some((id) => !openDecks.has(id))) toggleDecks(ancestors, true)
    const root = decks.find((d) => d.id === (ancestors.at(-1) ?? activeDeckId))
    const folders: string[] = []
    for (let f = root?.folderPath ?? ''; f; f = parentPath(f)) folders.push(f)
    if (folders.some((path) => !openFolders.has(path))) toggleFolders(folders, true)
  }, [activeDeckId, decks, openDecks, openFolders, toggleDecks, toggleFolders])

  useEffect(() => {
    const target = activeNote ?? activePdf
    if (!target) return
    const folders: string[] = []
    for (let f = parentPath(target); f; f = parentPath(f)) folders.push(f)
    if (folders.some((path) => !openFolders.has(path))) toggleFolders(folders, true)
  }, [activeNote, activePdf, openFolders, toggleFolders])

  useEffect(() => {
    if (!activeFolder) return
    const above: string[] = []
    for (let f = parentPath(activeFolder); f; f = parentPath(f)) above.push(f)
    if (above.length) toggleFolders(above, true)
  }, [activeFolder, toggleFolders])

  const nodes = useMemo(() => (contents ? contentTree(decks, contents.notes, contents.pdfs, contents.files) : contentTree(decks, [])), [decks, contents])
  const rows: Row[] = []
  const flatten = (list: ContentNode[], depth: number, parent: string | null, space: string | null): void => {
    for (const node of list) {
      const key = keyOf(node)
      const opensSpace = space === null && isSpace(node) && node.kind === 'folder' && isOpen(node) && node.children.length > 0
      rows.push({ node, depth, parent, space: opensSpace && node.kind === 'folder' ? node.entry.path : space })
      if ((node.kind === 'deck' || node.kind === 'folder') && isOpen(node))
        flatten(node.children, depth + 1, key, opensSpace && node.kind === 'folder' ? node.entry.path : space)
    }
  }
  flatten(nodes, 0, null, null)

  const chosenRows = chosenKeys.size ? rows.filter((row) => chosenKeys.has(keyOf(row.node)) && !isAlone(row.node)) : []
  const chosenItems = outermost(chosenRows.map((row) => carriedOf(row.node)), decks)
  const isChosen = (item: CarriedItem): boolean => chosenItems.length > 1 && chosenKeys.has(carriedKey(item) ?? '')
  const withChosen = (item: CarriedItem): CarriedItem[] => (isChosen(item) ? chosenItems : [item])
  const clearChosen = (): void => setChosenKeys(NOTHING_CHOSEN)
  const chooseTo = (key: string): void => {
    anchor.current ??= activeKey
    setChosenKeys(between(rows.map((row) => keyOf(row.node)), anchor.current, key))
  }

  const activePath = activeNote ?? activePdf ?? activeFolder
  const activeKey = activePath ? `note:${activePath}` : activeDeckId != null ? `deck:${activeDeckId}` : null
  const activeShown = activeKey !== null && rows.some((r) => keyOf(r.node) === activeKey)
  useEffect(() => {
    if (activeKey && activeShown) tree.current?.querySelector(`[data-key="${CSS.escape(activeKey)}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [activeKey, activeShown])

  // --- creating, renaming, moving ---

  const startDeck = (parentId: number | null, folder?: string): void => {
    if (folder) toggleFolders([folder], true)
    if (parentId !== null) toggleDecks([parentId], true)
    setEditing({ kind: 'deck', parentId, folder })
  }

  const startNote = (kind: 'note' | 'folder', folder: string): void => {
    if (folder) toggleFolders([folder], true)
    setEditing({ kind, folder })
  }

  const createDeck = (name: string, parentId: number | null, folder?: string): void =>
    void run(async () => {
      const deck = await window.api.createDeck(name, parentId)
      if (folder) await window.api.moveDeckToFolder(deck.id, folder)
      setEditing(null)
      await reload()
      onOpenDeck(deck.id)
    })

  const createNote = (kind: 'note' | 'folder', folder: string, name: string): void =>
    void run(async () => {
      const path = kind === 'note' ? await window.api.createNote(folder, name) : await window.api.createNoteFolder(folder, name)
      setEditing(null)
      await reloadNotes()
      if (kind === 'note') onOpenNote(path)
      else toggleFolders([path], true)
    })

  const relocate = async (path: string, change: () => Promise<string>): Promise<string> => {
    await saveOpenNote()
    const to = await change()
    if (to === path) return to
    setOpenFolders((prev) => new Set([...prev].map((p) => movedPath(p, path, to))))
    await Promise.all([reloadNotes(), reload()])
    onNoteMoved(path, to)
    await rereadOpenNote()
    return to
  }

  const rename = (path: string, name: string): void =>
    void run(async () => {
      await relocate(path, () => window.api.renameNote(path, name))
      setEditing(null)
    })

  const trash = (entry: NoteEntry | PdfFile | TreeFile): void => {
    if (!mayRemove(entry.path)) return
    void run(async () => {
      await window.api.deleteNote(entry.path)
      await Promise.all([reloadNotes(), reload()])
      onNoteMoved(entry.path, null)
      notify(`Moved “${entry.name}” to the Trash`)
    })
  }

  const exportFolder = (folder: string, what: 'folder' | 'space'): void =>
    void run(async () => {
      const done = await window.api.exportFolder(folder)
      if (done) notify(`Exported the ${what} “${folderTitle(folder)}” (${plural(done.decks, 'deck')}, ${plural(done.notes, 'note')}, ${plural(done.files, 'file')})${withoutPrivate(sharedSpaces, folder)}`)
    })

  const importInto = (folder: string): void =>
    void run(async () => {
      const result = await window.api.importIntoFolder(folder)
      if (!result) return
      if (folder) toggleFolders([folder], true)
      onImported?.(result)
    })

  const importPdfs = (folder: string): void =>
    void run(async () => {
      const added = await window.api.importPdfs(folder)
      if (!added.length) return
      if (folder) toggleFolders([folder], true)
      await reloadNotes()
      onOpenPdf?.(added[0])
      notify(added.length === 1 ? 'Imported PDF' : `Imported ${added.length} PDFs`)
    })

  const folderPaths: string[] = ['']
  const collectFolders = (list: ContentNode[]): void => {
    for (const node of list) {
      if (node.kind === 'folder') {
        folderPaths.push(node.entry.path)
        collectFolders(node.children)
      }
    }
  }
  collectFolders(nodes)

  const moveTargets = (node: ContentNode): MenuItem[] =>
    folderPaths
      .filter((folder) =>
        node.kind === 'deck'
          ? node.deck.parentId !== null || (node.deck.folderPath ?? '') !== folder
          : parentPath(node.entry.path) !== folder && !(node.kind === 'folder' && isWithin(folder, node.entry.path))
      )
      .map((folder) => [
        folder === '' ? 'Contents' : placePath(sharedSpaces, folder),
        () =>
          void run(async () => {
            if (node.kind === 'deck') {
              await window.api.moveDeckToFolder(node.deck.id, folder || null)
              await reload()
            } else {
              await relocate(node.entry.path, () => window.api.moveNote(node.entry.path, folder))
            }
            if (folder) toggleFolders([folder], true)
          })
      ])

  const moveItem = (node: ContentNode, e: MouseEvent): MenuItem[] => {
    if (isAlone(node)) return []
    const targets = moveTargets(node)
    return targets.length ? [['Move to…', () => context.show(e, targets)]] : []
  }

  const placeItem = (node: ContentNode): MenuItem[] =>
    placeItems(
      sharedSpaces,
      node.kind === 'deck' ? { kind: 'deck', folder: node.deck.folderPath ?? null } : { kind: node.kind, path: node.entry.path },
      notify,
      (folder) => moveCarried(carriedOf(node), folder)
    )

  const chosenMenu = (e: MouseEvent): MenuItem[] => {
    const targets = folderPaths
      .filter((folder) => chosenItems.some((item) => canDropItem(item, folder)))
      .map((folder): MenuItem => [folder === '' ? 'Contents' : placePath(sharedSpaces, folder), () => void moveSeveral(chosenItems, folder)])
    return [
      ...placeSeveral(
        sharedSpaces,
        chosenItems.map((is) => ({ is, item: is.kind === 'deck' ? { kind: 'deck', folder: placeOf(decks, is) } : is })),
        notify,
        moveSeveral
      ),
      ...(targets.length ? [[`Move ${chosenItems.length} items to…`, () => context.show(e, targets)] satisfies MenuItem] : []),
      ['Clear selection', clearChosen]
    ]
  }

  const besideItem = (page: OpenPane['page'], path: string): MenuItem[] =>
    onOpenBeside ? [['Open in split view', () => onOpenBeside({ page, path })]] : []

  const menu = (node: ContentNode, e: MouseEvent): MenuItem[] => {
    if (node.kind === 'deck') {
      const { deck } = node
      return [
        ['Open', () => onOpenDeck(deck.id)],
        ...moveItem(node, e),
        ...placeItem(node),
        ['Share…', () => onShareDeck(deck)],
        ...(onExportDeck ? [['Export deck file (.bsdeck)…', () => onExportDeck(deck)] satisfies MenuItem] : []),
        ['Print as PDF…', () => onPrintDeck(deck)],
        ['Forget & relearn…', () => onForgetDeck(deck)],
        ['Delete…', () => onDeleteDeck(deck), true]
      ]
    }
    const { entry } = node
    const folderDecks = node.kind === 'folder' ? decksBelow(node.children) : []
    const printItem: MenuItem[] =
      onPrintFolder && folderDecks.length > 0 ? [['Print as PDF…', () => onPrintFolder({ path: entry.path, name: entry.name, decks: folderDecks })]] : []
    // a space is no longer a folder: it is opened, or deleted with what is in it
    if (isSpace(node))
      return [
        ['Open', () => onOpenFolder?.(entry.path)],
        ...(isMobile ? [] : [['Share space…', () => shareSpace(entry.path)] satisfies MenuItem]),
        ...placeItem(node),
        ['Export space (.bsspace)…', () => exportFolder(entry.path, 'space')],
        ['Import into this space…', () => importInto(entry.path)],
        ...printItem,
        ...(isAlone(node) ? [] : [['Rename…', () => setEditing({ kind: 'rename', path: entry.path })] satisfies MenuItem]),
        ['Show in folder', () => void run(() => window.api.revealNote(entry.path))],
        ...(onUnspace ? [['Turn into a folder', () => onUnspace(entry.path)] satisfies MenuItem] : []),
        ['Delete space…', () => onDeleteSpace?.(entry.path), true]
      ]
    return [
      ...(entry.kind === 'folder'
        ? [
            ['New deck', () => startDeck(null, entry.path)] satisfies MenuItem,
            ['New note', () => startNote('note', entry.path)] satisfies MenuItem,
            ['Import PDF…', () => importPdfs(entry.path)] satisfies MenuItem,
            ['Import deck file, space or Anki package…', () => importInto(entry.path)] satisfies MenuItem,
            ['Export folder (.bsspace)…', () => exportFolder(entry.path, 'folder')] satisfies MenuItem,
            ...printItem,
            ['New folder', () => startNote('folder', entry.path)] satisfies MenuItem
          ]
        : entry.kind === 'pdf'
          ? [['Open', () => onOpenPdf?.(entry.path)] satisfies MenuItem, ...besideItem('pdf', entry.path)]
          : entry.kind === 'file'
            ? [['Open', () => void run(() => window.api.openNoteFile(entry.path))] satisfies MenuItem]
            : [['Open', () => onOpenNote(entry.path)] satisfies MenuItem, ...besideItem('note', entry.path)]),
      ...moveItem(node, e),
      ...placeItem(node),
      ...(entry.kind !== 'file' && !isAlone(node) ? [['Rename…', () => setEditing({ kind: 'rename', path: entry.path })] satisfies MenuItem] : []),
      ['Show in folder', () => void run(() => window.api.revealNote(entry.path))],
      ['Move to Trash', () => trash(entry), true]
    ]
  }

  // --- drag and drop ---

  const folderOfDeck = (deck: DeckInfo): string => {
    let current: DeckInfo | undefined = deck
    while (current && current.parentId !== null) current = decks.find((d) => d.id === current!.parentId)
    return current?.folderPath ?? ''
  }

  const targetFolderOf = (target: ContentNode | 'top'): string => {
    if (target === 'top') return ''
    if (target.kind === 'folder') return target.entry.path
    if (target.kind === 'deck') return folderOfDeck(target.deck)
    return parentPath(target.entry.path)
  }

  const canDropItem = (item: CarriedItem, folder: string): boolean => {
    if (item.kind === 'image') return false
    if (item.kind === 'deck') {
      const deck = decks.find((d) => d.id === item.id)
      if (!deck) return true
      return deck.parentId !== null || (deck.folderPath ?? '') !== folder
    }
    if (parentPath(item.path) === folder || isPrivateFolder(sharedSpaces, item.path)) return false
    return !(item.kind === 'folder' && isWithin(folder, item.path))
  }

  const canAcceptDrag = (e: DragEvent, folder: string): 'move' | 'copy' | null => {
    if (hasFavoriteDrag(e.dataTransfer)) return null
    const active = dragged ?? getActiveCarried()
    if (active) return withChosen(active).some((item) => canDropItem(item, folder)) ? 'move' : null
    if (hasCarried(e.dataTransfer)) return 'move'
    if (hasExternalFiles(e.dataTransfer)) return 'copy'
    return null
  }

  const clearDrag = useCallback((): void => {
    clearTimeout(expandTimer.current)
    expandKey.current = null
    setActiveCarried(null)
    setDragged(null)
    setDropFolder(null)
    setExternalDrag(false)
  }, [])

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const scheduleClear = (): void => {
      clearTimeout(timer)
      timer = setTimeout(clearDrag, 0)
    }
    window.addEventListener('dragend', clearDrag, true)
    window.addEventListener('drop', scheduleClear, true)
    return () => {
      clearTimeout(timer)
      clearTimeout(expandTimer.current)
      window.removeEventListener('dragend', clearDrag, true)
      window.removeEventListener('drop', scheduleClear, true)
    }
  }, [clearDrag])

  const moveCarried = (item: CarriedItem, folder: string): void => {
    if (!canDropItem(item, folder)) return
    const crossing = crossingMessage(sharedSpaces, carriedName(item), [placeOf(decks, item)], folder)
    if (item.kind === 'deck') {
      const deck = decks.find((d) => d.id === item.id)
      const prevParentId = deck?.parentId ?? null
      const prevFolder = deck?.folderPath ?? null
      return void run(async () => {
        await window.api.moveDeckToFolder(item.id, folder || null)
        if (folder) toggleFolders([folder], true)
        await reload()
        notesChanged()
        const name = deck?.name ?? 'deck'
        notify(
          crossing ?? (folder ? `Moved “${name}” into “${folderTitle(folder)}”` : `Moved “${name}” to the top level`),
          'ok',
          async () => {
            if (prevParentId !== null) await window.api.moveDeck(item.id, prevParentId)
            else await window.api.moveDeckToFolder(item.id, prevFolder)
            await reload()
            notesChanged()
          }
        )
      })
    }
    if (item.kind === 'image') return
    const prevFolder = parentPath(item.path)
    const itemName = item.path.split('/').at(-1)?.replace(/\.md$/i, '') ?? item.path
    void run(async () => {
      const to = await relocate(item.path, () => window.api.moveNote(item.path, folder))
      if (folder) toggleFolders([folder], true)
      notify(
        crossing ?? (folder ? `Moved “${itemName}” into “${folderTitle(folder)}”` : `Moved “${itemName}” to the top level`),
        'ok',
        async () => {
          await relocate(to, () => window.api.moveNote(to, prevFolder))
        }
      )
    })
  }

  const carriedName = (item: CarriedItem): string =>
    item.kind === 'deck' ? (decks.find((d) => d.id === item.id)?.name ?? 'deck') : item.kind === 'image' ? 'image' : folderTitle(item.path)

  const moveSeveral = async (chosenOnes: readonly Chosen[], folder: string): Promise<void> => {
    const items = chosenOnes.filter((item) => canDropItem(item, folder))
    await moveTogether({
      items,
      folder,
      title: folderTitle(folder),
      decks,
      reload,
      onNoteMoved,
      onRelocated: (moves) => setOpenFolders((prev) => new Set([...prev].map((path) => moves.reduce((at, { from, to }) => movedPath(at, from, to), path)))),
      notify,
      say: (moved) => crossingMessage(sharedSpaces, moved, items.map((item) => placeOf(decks, item)), folder)
    })
    if (folder) toggleFolders([folder], true)
    clearChosen()
  }

  const mayLeaveTogether = (items: readonly Chosen[], folder: string): Promise<boolean> => mayLeave(leavingTogether(sharedSpaces, decks, items, folder, carriedName))

  const dropSeveral = async (items: readonly Chosen[], folder: string): Promise<void> => {
    const movable = items.filter((item) => canDropItem(item, folder))
    if (movable.length && (await mayLeaveTogether(movable, folder))) await moveSeveral(movable, folder)
  }

  const dropCarried = async (item: CarriedItem, folder: string): Promise<void> => {
    if (isChosen(item)) return dropSeveral(chosenItems, folder)
    if (!canDropItem(item, folder)) return
    if (await mayLeave({ name: carriedName(item), from: placeOf(decks, item), to: folder })) moveCarried(item, folder)
  }

  const handleDrop = (e: DragEvent, target: ContentNode | 'top'): void => {
    if (hasFavoriteDrag(e.dataTransfer)) return
    const folder = targetFolderOf(target)
    const local = dragged
    const carried = local ?? readCarried(e.dataTransfer)
    const external = !carried && hasExternalFiles(e.dataTransfer)
    const dropped = external ? extractDroppedItems(e.dataTransfer) : []
    clearDrag()
    if (carried) {
      e.preventDefault()
      e.stopPropagation()
      void dropCarried(carried, folder)
      return
    }
    if (external && dropped.length) {
      e.preventDefault()
      e.stopPropagation()
      setCopyTarget(folder ? `“${folderTitle(folder)}”` : 'Contents')
      void copyDroppedFiles(dropped, folder, {
        copy: { start: startCopy },
        notify,
        onImported,
        onRemoved: (removed) => {
          for (const path of removed) onNoteMoved(path, null)
        },
        onDone: async (made) => {
          if (folder && made.length) toggleFolders([folder], true)
          await reloadNotes()
        }
      })
    }
  }

  const canSpringOpen = (target: ContentNode | 'top'): boolean => {
    if (target === 'top' || target.kind !== 'folder' || isOpen(target) || target.children.length === 0) return false
    const active = dragged ?? getActiveCarried()
    if (active?.kind === 'folder' && isWithin(target.entry.path, active.path)) return false
    return true
  }

  const scheduleExpand = (target: ContentNode | 'top'): void => {
    const folderNode = canSpringOpen(target) && target !== 'top' && target.kind === 'folder' ? target : null
    const nextKey = folderNode ? keyOf(folderNode) : null
    if (expandKey.current === nextKey) return
    clearTimeout(expandTimer.current)
    expandKey.current = nextKey
    if (folderNode) expandTimer.current = setTimeout(() => setOpen(folderNode, true), 600)
  }

  const dropProps = (target: ContentNode | 'top', stopPropagation = false) => ({
    onDragOver: (e: DragEvent): void => {
      if (hasFavoriteDrag(e.dataTransfer)) return
      const folder = targetFolderOf(target)
      const effect = canAcceptDrag(e, folder)
      if (!effect) {
        if (stopPropagation) {
          e.stopPropagation()
          setDropFolder(null)
          setExternalDrag(false)
          scheduleExpand(target)
        }
        return
      }
      e.preventDefault()
      if (stopPropagation) e.stopPropagation()
      e.dataTransfer.dropEffect = effect
      if (dropFolder !== folder) setDropFolder(folder)
      const isExt = effect === 'copy'
      if (externalDrag !== isExt) setExternalDrag(isExt)
      scheduleExpand(target)
    },
    onDrop: (e: DragEvent): void => {
      handleDrop(e, target)
    }
  })

  // --- keyboard navigation ---

  const focusRow = (key: string): void => {
    tree.current?.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`)?.focus()
  }

  const activate = (node: ContentNode): void => {
    if (node.kind === 'deck') onOpenDeck(node.deck.id)
    else if (node.kind === 'note') onOpenNote(node.entry.path)
    else if (node.kind === 'pdf') onOpenPdf?.(node.entry.path)
    else if (node.kind === 'file') void run(() => window.api.openNoteFile(node.entry.path))
    else {
      if (!isSpace(node)) setOpen(node, !isOpen(node))
      onOpenFolder?.(node.entry.path)
    }
  }

  const onRowKey = (e: KeyboardEvent, row: Row, index: number): void => {
    if (e.target !== e.currentTarget) return
    const { node } = row
    const hasChildren = (node.kind === 'deck' || node.kind === 'folder') && node.children.length > 0
    const nextRow = rows[e.key === 'ArrowDown' ? index + 1 : e.key === 'ArrowUp' ? index - 1 : -1]
    if (e.shiftKey && nextRow) {
      e.preventDefault()
      if (!chosenKeys.size) anchor.current = keyOf(node)
      chooseTo(keyOf(nextRow.node))
      focusRow(keyOf(nextRow.node))
    } else if (e.key === 'Escape' && chosenKeys.size) {
      e.preventDefault()
      e.stopPropagation()
      clearChosen()
    } else if (e.key === 'ArrowDown' && index + 1 < rows.length) {
      e.preventDefault()
      focusRow(keyOf(rows[index + 1].node))
    } else if (e.key === 'ArrowUp' && index > 0) {
      e.preventDefault()
      focusRow(keyOf(rows[index - 1].node))
    } else if (e.key === 'Home' && rows.length) {
      e.preventDefault()
      focusRow(keyOf(rows[0].node))
    } else if (e.key === 'End' && rows.length) {
      e.preventDefault()
      focusRow(keyOf(rows[rows.length - 1].node))
    } else if (e.key === 'ArrowRight' && hasChildren) {
      e.preventDefault()
      if (!isOpen(node)) setOpen(node, true)
      else if (rows[index + 1]) focusRow(keyOf(rows[index + 1].node))
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault()
      if (hasChildren && isOpen(node)) setOpen(node, false)
      else if (row.parent) focusRow(row.parent)
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      activate(node)
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && node.kind === 'deck') {
      onDeleteDeck(node.deck)
    }
  }

  const newForm = (match: (e: Exclude<Editing, null | { kind: 'rename' }>) => boolean, depth: number) => {
    if (!editing || editing.kind === 'rename' || !match(editing)) return null
    const current = editing
    const placeholder =
      current.kind === 'deck'
        ? 'Deck name, Enter to add'
        : current.kind === 'note'
          ? 'Note name, Enter to add'
          : 'Folder name, Enter to add'
    return (
      <NameForm
        key={`new-${current.kind}`}
        className={styles.newForm}
        style={{ paddingLeft: indent(depth) + 20 }}
        placeholder={placeholder}
        onSubmit={(name) =>
          current.kind === 'deck' ? createDeck(name, current.parentId, current.folder) : createNote(current.kind, current.folder, name)
        }
        onCancel={() => setEditing(null)}
      />
    )
  }

  const draggingKey = dragged ? carriedKey(dragged) : null

  const latest = useRef<RowActions>(null!)
  latest.current = {
    click: (node, e) => {
      const key = keyOf(node)
      if (e.shiftKey) return chooseTo(key)
      if (isMac ? e.metaKey : e.ctrlKey) {
        anchor.current = key
        return setChosenKeys(toggled(chosenKeys, key))
      }
      anchor.current = key
      clearChosen()
      activate(node)
    },
    setOpen,
    contextMenu: (node, e) => context.show(e, isChosen(carriedOf(node)) ? chosenMenu(e) : menu(node, e)),
    rowKey: (e, key) => {
      const index = rows.findIndex((row) => keyOf(row.node) === key)
      if (index >= 0) onRowKey(e, rows[index], index)
    },
    dragStart: (node, e, name) => {
      const carried = carriedOf(node)
      e.dataTransfer.effectAllowed = 'copyMove'
      writeCarried(e.dataTransfer, carried, name, 'sidebar')
      setCarriedTogether(withChosen(carried))
      setDragged(carried)
    },
    dragOver: (node, e) => dropProps(node, true).onDragOver(e),
    drop: (node, e) => dropProps(node, true).onDrop(e),
    rename: (path, name) => rename(path, name),
    stopEditing: () => setEditing(null),
    studyDeck: (id) => onStudyDeck?.(id),
    studyFolder: (path, ids) => onStudyFolder?.(path, ids),
    graph: (path, ids) => onGraphFolder?.(path, ids),
    pick: (what) => (picked.current = what),
    runPicked: () => {
      const what = picked.current
      picked.current = null
      what?.()
      return !!what
    },
    startDeck,
    startNote
  }
  const actions = useMemo(() => forwardActions(latest), [])

  return (
    <SharedMenuProvider>
    <div
      data-tour="contents"
      className={`${styles.contents} ${dropFolder === '' ? styles.dropRoot : ''}`}
      onDragEnd={clearDrag}
      onDragLeave={(e) => {
        if (isDragOutside(e)) {
          clearTimeout(expandTimer.current)
          expandKey.current = null
          setDropFolder(null)
          setExternalDrag(false)
        }
      }}
      {...dropProps('top')}
    >
      <div className={`${styles.label} ${dropFolder === '' ? styles.dropTop : ''}`} {...dropProps('top', true)}>
        <span>Contents</span>
        {createButton}
      </div>
      {copying && (
        <div className={styles.copyWrap}>
          <CopyProgress copying={copying} into={copyTarget} />
        </div>
      )}
      {newForm((e) => (e.kind === 'deck' ? e.parentId === null && !e.folder : e.folder === ''), 0)}
      {rows.length === 0 && !editing && <p className={styles.empty}>Nothing here yet. Add a deck, folder or note, or drop files here.</p>}

      <div ref={tree} role="tree" aria-label="Contents" aria-multiselectable className={styles.tree}>
        {rows.map((row, index) => {
          const { node } = row
          const key = keyOf(node)
          const hasChildren = node.kind === 'folder' || (node.kind === 'deck' && node.children.length > 0)
          const open = hasChildren && isOpen(node)
          return (
            <TreeRow
              key={key}
              node={node}
              depth={row.depth}
              open={open}
              active={
                (node.kind === 'deck' && activeDeckId === node.deck.id) ||
                (node.kind === 'note' && activeNote === node.entry.path) ||
                (node.kind === 'pdf' && activePdf === node.entry.path) ||
                (node.kind === 'folder' && activeFolder === node.entry.path)
              }
              renaming={node.kind !== 'deck' && editing?.kind === 'rename' && editing.path === node.entry.path}
              dropInto={node.kind === 'folder' && dropFolder === node.entry.path}
              dragging={draggingKey === key || (dragged !== null && isChosen(dragged) && chosenKeys.has(key))}
              chosen={chosenKeys.has(key)}
              frame={
                row.space === null
                  ? ''
                  : [
                      styles.inSpace,
                      isSpace(node) && node.kind === 'folder' && node.entry.path === row.space ? styles.spaceTop : '',
                      rows[index + 1]?.space !== row.space ? styles.spaceEnd : ''
                    ].join(' ')
              }
              space={isSpace(node)}
              alone={isAlone(node)}
              onlyForMe={isPrivatePath(sharedSpaces, placeOf(decks, carriedOf(node)) ?? '')}
              canStudyDeck={!!onStudyDeck}
              canStudyFolder={!!onStudyFolder}
              canGraph={!!onGraphFolder}
              actions={actions}
              form={
                !open
                  ? null
                  : node.kind === 'deck'
                    ? newForm((e) => e.kind === 'deck' && e.parentId === node.deck.id, row.depth + 1)
                    : newForm((e) => e.folder === node.entry.path, row.depth + 1)
              }
            />
          )
        })}
      </div>
      {rows.length > 0 && <p className={styles.hint}>Drag decks, notes and files into folders, or drop files from your computer. {isMac ? '⌘' : 'Ctrl'}-click selects several.</p>}
      {externalDrag && dropFolder !== null && (
        <div className={styles.dropBanner} role="status">
          Drop to add to {dropFolder ? `“${folderTitle(dropFolder)}”` : 'Contents'}
        </div>
      )}
      {context.menu}
    </div>
    </SharedMenuProvider>
  )
}

interface RowActions {
  click: (node: ContentNode, e: MouseEvent) => void
  setOpen: (node: ContentNode, open: boolean) => void
  contextMenu: (node: ContentNode, e: MouseEvent) => void
  rowKey: (e: KeyboardEvent, key: string) => void
  dragStart: (node: ContentNode, e: DragEvent, name: string) => void
  dragOver: (node: ContentNode, e: DragEvent) => void
  drop: (node: ContentNode, e: DragEvent) => void
  rename: (path: string, name: string) => void
  stopEditing: () => void
  studyDeck: (id: number) => void
  studyFolder: (path: string, deckIds: number[]) => void
  graph: (path: string, deckIds: number[]) => void
  pick: (what: () => void) => void
  /** Runs what was picked in a row's menu, once it closed; false when nothing was. */
  runPicked: () => boolean
  startDeck: (parentId: number | null, folder?: string) => void
  startNote: (kind: 'note' | 'folder', folder: string) => void
}

/** Actions that stay the same object for the rows, so that a row is drawn again only when what it shows changes. */
const forwardActions = (latest: { current: RowActions }): RowActions =>
  new Proxy({} as RowActions, { get: (_, name) => latest.current[name as keyof RowActions] })

/** The button next to a deck, folder or space to study what is due in it; none when nothing is. */
function StudyButton({ node, canStudyDeck, canStudyFolder, actions }: { node: ContentNode; canStudyDeck: boolean; canStudyFolder: boolean; actions: RowActions }) {
  const rooms = useFolderRooms()
  if (node.kind !== 'deck' && node.kind !== 'folder') return null
  const decks = node.kind === 'deck' ? [node.deck] : decksBelow(node.children)
  const due = node.kind === 'deck' ? dueIn(node.deck.counts) : dueIn(cappedCounts(decks, rooms))
  const canStudy = node.kind === 'deck' ? canStudyDeck : canStudyFolder
  if (!due && node.kind === 'folder') return null
  if (!due || !canStudy) return <span className={styles.due}>{due}</span>
  const label = `Study ${node.kind === 'deck' ? node.deck.name : node.entry.name} (${due})`
  return (
    <Button
      variant="ghost"
      size="xs"
      className={styles.study}
      aria-label={label}
      title={label}
      onClick={(e) => {
        e.stopPropagation()
        if (node.kind === 'deck') actions.studyDeck(node.deck.id)
        else actions.studyFolder(node.entry.path, decks.map((d) => d.id))
      }}
    >
      {due}
    </Button>
  )
}

const TreeRow = memo(function TreeRow({
  node,
  depth,
  open,
  active,
  renaming,
  dropInto,
  dragging,
  chosen,
  frame,
  space,
  alone,
  onlyForMe,
  canStudyDeck,
  canStudyFolder,
  canGraph,
  actions,
  form
}: {
  node: ContentNode
  depth: number
  open: boolean
  active: boolean
  renaming: boolean
  dropInto: boolean
  dragging: boolean
  chosen: boolean
  /** The classes that frame an open space and what is in it. */
  frame: string
  space: boolean
  alone: boolean
  onlyForMe: boolean
  canStudyDeck: boolean
  canStudyFolder: boolean
  canGraph: boolean
  actions: RowActions
  /** Where a new deck, note or folder in it is named. */
  form: ReactNode
}) {
  const key = keyOf(node)
  const hasChildren = node.kind === 'folder' || (node.kind === 'deck' && node.children.length > 0)
  const name = node.kind === 'deck' ? node.deck.name : node.entry.name
  const { spaces: sharedSpaces } = useSharedSpaces()
  const title = node.kind === 'deck' ? displayPath(node.deck.path) : placePath(sharedSpaces, node.entry.path)
  const graphDecks = space && open && canGraph && node.kind === 'folder' ? decksBelow(node.children) : []
  return (
    <div role="none" className={frame}>
      <div
        role="treeitem"
        tabIndex={0}
        aria-level={depth + 1}
        aria-selected={active || chosen}
        aria-expanded={hasChildren ? open : undefined}
        data-key={key}
        className={[styles.row, node.kind === 'folder' ? styles.folderRow : '', active ? styles.active : '', chosen ? styles.chosen : '', dragging ? styles.dragging : '', dropInto ? styles.dropInto : ''].join(' ')}
        style={{ paddingLeft: indent(depth) }}
        title={title}
        draggable={!renaming}
        onDragStart={(e) => actions.dragStart(node, e, name)}
        onDragOver={(e) => actions.dragOver(node, e)}
        onDrop={(e) => actions.drop(node, e)}
        onClick={(e) => !renaming && actions.click(node, e)}
        onContextMenu={(e) => actions.contextMenu(node, e)}
        onKeyDown={(e) => !renaming && actions.rowKey(e, key)}
      >
        {hasChildren ? (
          <button
            type="button"
            tabIndex={-1}
            className={`${styles.chevron} ${open ? styles.open : ''}`}
            aria-label={open ? `Collapse ${name}` : `Expand ${name}`}
            onClick={(e) => {
              e.stopPropagation()
              actions.setOpen(node, !open)
            }}
          >
            <ChevronRight />
          </button>
        ) : (
          <span className={styles.chevron} />
        )}
        {node.kind === 'deck' ? (
          <DeckIcon deck={node.deck} className={styles.icon} />
        ) : (
          <span className={styles.icon}>
            {node.kind === 'note' ? (
              <FileText />
            ) : node.kind === 'pdf' ? (
              <Presentation />
            ) : node.kind === 'file' ? (
              <FileIcon path={node.entry.path} />
            ) : space ? (
              <SpaceIcon path={node.entry.path} aria-label="Has a space" />
            ) : alone ? (
              <Lock />
            ) : (
              <Folder />
            )}
          </span>
        )}
        {renaming && node.kind !== 'deck' ? (
          <RenameField name={name} onSubmit={(next) => (next === name ? actions.stopEditing() : actions.rename(node.entry.path, next))} onCancel={actions.stopEditing} />
        ) : (
          <span className={styles.name}>{name}</span>
        )}
        {onlyForMe && (!alone || space) && <PrivateMark />}
        {space && node.kind === 'folder' && <SharedMark path={node.entry.path} />}
        {sharedSpaces.length > 0 && node.kind !== 'folder' && <WorkerMark {...(node.kind === 'deck' ? { deckId: node.deck.id } : { path: node.entry.path })} />}
        {node.kind === 'folder' && !renaming && (
          <MenuButton
            align="end"
            trigger={
              <button type="button" className={styles.rowAdd} title={`Add to “${name}”`} aria-label={`Add to “${name}”`} onClick={(e) => e.stopPropagation()}>
                <Plus />
              </button>
            }
            onCloseAutoFocus={(e) => {
              if (actions.runPicked()) e.preventDefault()
            }}
          >
            <DropdownMenuItem onSelect={() => actions.pick(() => actions.startDeck(null, node.entry.path))}>New deck</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => actions.pick(() => actions.startNote('note', node.entry.path))}>New note</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => actions.pick(() => actions.startNote('folder', node.entry.path))}>New folder</DropdownMenuItem>
          </MenuButton>
        )}
        {!renaming && (
          <button
            type="button"
            className={styles.more}
            aria-label={`Organize ${name}`}
            onClick={(e) => {
              e.stopPropagation()
              actions.contextMenu(node, e)
            }}
          >
            <MoreHorizontal />
          </button>
        )}
        <StudyButton node={node} canStudyDeck={canStudyDeck} canStudyFolder={canStudyFolder} actions={actions} />
      </div>
      {form}
      {graphDecks.length > 0 && node.kind === 'folder' && (
        <Button
          variant="ghost"
          size="sm"
          className={styles.graphRow}
          style={{ paddingLeft: indent(depth + 1) + 20 }}
          onClick={() => actions.graph(node.entry.path, graphDecks.map((d) => d.id))}
        >
          <Network /> Card graph
        </Button>
      )}
    </div>
  )
})

function RenameField({ name, onSubmit, onCancel }: { name: string; onSubmit: (name: string) => void; onCancel: () => void }) {
  const [value, setValue] = useState(name)
  const done = useRef(false)
  const finish = (rename: boolean): void => {
    if (done.current) return
    done.current = true
    if (rename && value.trim()) onSubmit(value.trim())
    else onCancel()
  }
  return (
    <input
      className={styles.rename}
      aria-label="New name"
      autoFocus
      value={value}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setValue(e.target.value)}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Enter') finish(true)
        if (e.key === 'Escape') finish(false)
      }}
      onBlur={() => finish(true)}
    />
  )
}
