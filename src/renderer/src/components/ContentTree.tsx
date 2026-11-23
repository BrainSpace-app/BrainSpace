import { ChevronRight, FileText, Folder, GraduationCap, MoreHorizontal, Network, Plus, Presentation } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type DragEvent, type KeyboardEvent, type ReactNode } from 'react'
import type { DeckInfo } from '../../../shared/api'
import { contentTree, decksBelow, type ContentNode } from '../../../shared/folders'
import { isWithin, movedPath, parentPath, type NoteEntry } from '../../../shared/notes'
import type { PdfFile } from '../../../shared/pdfs'
import { displayPath } from '../decks'
import { useRequest, useRun } from '../hooks'
import { onNotesChanged, rereadOpenNote, saveOpenNote } from '../noteSession'
import { useSetting } from '../settings'
import type { Notify } from '../util'
import { QueueCounts, QueueCountsHeader } from './CountChips'
import { useContextMenu, type MenuItem } from './RowMenu'
import { Button } from './shadcn/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './shadcn/dropdown-menu'
import { DeckIcon, NameForm } from './ui'
import styles from '../css/ContentTree.module.css'
import { SpaceIcon } from './SpaceIcon'

const readDecks = (stored: unknown): Set<number> =>
  new Set(Array.isArray(stored) ? stored.filter((id): id is number => typeof id === 'number') : [])
const readNotes = (stored: unknown): Set<string> =>
  new Set(Array.isArray(stored) ? stored.filter((path): path is string => typeof path === 'string') : [])

type Editing =
  | { kind: 'deck'; parentId: number | null; folder?: string }
  /** `space`: the new folder becomes a space right away. */
  | { kind: 'note' | 'folder'; folder: string; space?: boolean }
  | { kind: 'rename'; path: string }
  | null

type DropTarget = string

const keyOf = (node: ContentNode): string => (node.kind === 'deck' ? `deck:${node.deck.id}` : `note:${node.entry.path}`)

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
  onOpenFolder,
  onNoteMoved,
  onDeleteDeck,
  onForgetDeck,
  onPrintDeck,
  onShareDeck,
  reload,
  notify,
  newDeckRequest,
  newNoteRequest = 0,
  newFolderRequest = 0,
  newSpaceRequest = 0,
  onCreateSpace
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
  /** Opens the page that lists everything in a folder. */
  onOpenFolder?: (path: string) => void
  /** A note or folder got a new path (renamed, moved), or none (moved to the Trash). */
  onNoteMoved: (from: string, to: string | null) => void
  onDeleteDeck: (deck: DeckInfo) => void
  onForgetDeck: (deck: DeckInfo) => void
  onPrintDeck: (deck: DeckInfo) => void
  onShareDeck: (deck: DeckInfo) => void
  reload: () => Promise<void>
  notify: Notify
  /** Bumped by the menu's New Deck… */
  newDeckRequest: number
  /** Bumped by the sidebar's New note button. */
  newNoteRequest?: number
  /** Bumped by the sidebar's New folder button. */
  newFolderRequest?: number
  /** Bumped by the sidebar's New space button. */
  newSpaceRequest?: number
  /** Makes a new folder a space. */
  onCreateSpace?: (path: string) => void
}) {
  const [notes, setNotes] = useState<NoteEntry[]>([])
  const [pdfs, setPdfs] = useState<PdfFile[]>([])
  const [openDecks, setOpenDecks] = useSetting('expandedDecks', readDecks)
  const [openFolders, setOpenFolders] = useSetting('expandedNotes', readNotes)
  const [editing, setEditing] = useState<Editing>(null)
  const [dragged, setDragged] = useState<ContentNode | null>(null)
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null)
  const expandTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const tree = useRef<HTMLDivElement>(null)
  const context = useContextMenu()
  const run = useRun(notify)
  const picked = useRef<(() => void) | null>(null)

  /** The button next to a deck, folder or space to study what is due in it; none when nothing is. */
  const studyButton = (node: ContentNode): ReactNode => {
    if (node.kind === 'note' || node.kind === 'pdf') return null
    const decks = node.kind === 'deck' ? [node.deck] : decksBelow(node.children)
    const due = decks.reduce((n, d) => n + d.counts.new + d.counts.learning + d.counts.review, 0)
    const study = node.kind === 'deck' ? onStudyDeck && (() => onStudyDeck(node.deck.id)) : onStudyFolder && (() => onStudyFolder(node.entry.path, decks.map((d) => d.id)))
    if (!due || !study) return null
    const label = `Study ${node.kind === 'deck' ? node.deck.name : node.entry.name} (${due})`
    return (
      <Button
        variant="ghost"
        size="icon-xs"
        className={styles.study}
        aria-label={label}
        title={label}
        onClick={(e) => {
          e.stopPropagation()
          study()
        }}
      >
        <GraduationCap />
      </Button>
    )
  }

  const isSpace = (node: ContentNode): boolean => node.kind === 'folder' && !!spaceFolders?.has(node.entry.path)

  const reloadNotes = useCallback(async () => {
    const [tree, pdfFiles] = await Promise.all([
      window.api.noteTree(),
      window.api.pdfList ? window.api.pdfList('').catch(() => []) : Promise.resolve([])
    ])
    setNotes(tree)
    setPdfs(pdfFiles)
  }, [])

  useEffect(() => {
    reloadNotes().catch(() => setNotes([]))
    const onFocus = (): void => void reloadNotes().catch(() => {})
    window.addEventListener('focus', onFocus)
    const stop = onNotesChanged(onFocus)
    return () => {
      stop()
      window.removeEventListener('focus', onFocus)
    }
  }, [reloadNotes])

  const openTopDeckForm = useCallback(() => setEditing({ kind: 'deck', parentId: null }), [])
  useRequest(newDeckRequest, openTopDeckForm)
  const openTopNoteForm = useCallback(() => setEditing({ kind: 'note', folder: '' }), [])
  useRequest(newNoteRequest, openTopNoteForm)
  const openTopFolderForm = useCallback(() => setEditing({ kind: 'folder', folder: '' }), [])
  useRequest(newFolderRequest, openTopFolderForm)
  const openTopSpaceForm = useCallback(() => setEditing({ kind: 'folder', folder: '', space: true }), [])
  useRequest(newSpaceRequest, openTopSpaceForm)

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

  const nodes = contentTree(decks, notes, pdfs)
  const rows: Row[] = []
  const flatten = (list: ContentNode[], depth: number, parent: string | null, space: string | null): void => {
    for (const node of list) {
      const key = keyOf(node)
      const opensSpace = space === null && isSpace(node) && node.kind === 'folder' && isOpen(node) && node.children.length > 0
      rows.push({ node, depth, parent, space: opensSpace && node.kind === 'folder' ? node.entry.path : space })
      if (node.kind !== 'note' && node.kind !== 'pdf' && isOpen(node))
        flatten(node.children, depth + 1, key, opensSpace && node.kind === 'folder' ? node.entry.path : space)
    }
  }
  flatten(nodes, 0, null, null)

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

  const createNote = (kind: 'note' | 'folder', folder: string, name: string, space = false): void =>
    void run(async () => {
      const path = kind === 'note' ? await window.api.createNote(folder, name) : await window.api.createNoteFolder(folder, name)
      setEditing(null)
      await reloadNotes()
      if (kind === 'note') onOpenNote(path)
      else if (space && onCreateSpace) onCreateSpace(path)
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

  const trash = (entry: NoteEntry | PdfFile): void =>
    void run(async () => {
      await window.api.deleteNote(entry.path)
      await Promise.all([reloadNotes(), reload()])
      onNoteMoved(entry.path, null)
      notify(`Moved “${entry.name}” to the Trash`)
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

  const moveItems = (node: ContentNode): MenuItem[] =>
    folderPaths
      .filter((folder) =>
        node.kind === 'deck'
          ? node.deck.parentId !== null || (node.deck.folderPath ?? '') !== folder
          : parentPath(node.entry.path) !== folder && !(node.kind === 'folder' && isWithin(folder, node.entry.path))
      )
      .map((folder) => [
        `Move to ${folder === '' ? 'Contents' : folder}`,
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

  const menu = (node: ContentNode): MenuItem[] => {
    if (node.kind === 'deck') {
      const { deck } = node
      return [
        ['Open', () => onOpenDeck(deck.id)],
        ...moveItems(node),
        ['Share…', () => onShareDeck(deck)],
        ['Print as PDF…', () => onPrintDeck(deck)],
        ['Forget & relearn…', () => onForgetDeck(deck)],
        ['Delete…', () => onDeleteDeck(deck), true]
      ]
    }
    const { entry } = node
    // a space is no longer a folder: it is opened, or deleted with what is in it
    if (isSpace(node))
      return [
        ['Open', () => onOpenFolder?.(entry.path)],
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
            ['New folder', () => startNote('folder', entry.path)] satisfies MenuItem
          ]
        : entry.kind === 'pdf'
          ? [['Open', () => onOpenPdf?.(entry.path)] satisfies MenuItem]
          : [['Open', () => onOpenNote(entry.path)] satisfies MenuItem]),
      ...moveItems(node),
      ...(entry.kind !== 'pdf' ? [['Rename…', () => setEditing({ kind: 'rename', path: entry.path })] satisfies MenuItem] : []),
      ['Show in folder', () => void run(() => window.api.revealNote(entry.path))],
      ['Move to Trash', () => trash(entry), true]
    ]
  }

  // --- drag and drop ---

  const canDrop = (target: ContentNode | 'top'): boolean => {
    if (!dragged) return false
    if (dragged.kind === 'deck') {
      if (target === 'top') return dragged.deck.parentId !== null || !!dragged.deck.folderPath
      if (target.kind === 'folder') return dragged.deck.parentId !== null || dragged.deck.folderPath !== target.entry.path
      return false
    }
    const folder = target === 'top' ? '' : target.kind === 'folder' ? target.entry.path : null
    if (folder === null || parentPath(dragged.entry.path) === folder) return false
    return !(dragged.kind === 'folder' && isWithin(folder, dragged.entry.path))
  }

  const endDrag = (): void => {
    clearTimeout(expandTimer.current)
    setDragged(null)
    setDropTarget(null)
  }

  const drop = (target: ContentNode | 'top'): void => {
    const node = dragged
    const allowed = canDrop(target)
    endDrag()
    if (!node || !allowed) return
    if (node.kind === 'deck') {
      const parentId = target === 'top' || target.kind !== 'deck' ? null : target.deck.id
      return void run(async () => {
        if (target === 'top' || target.kind === 'folder') {
          await window.api.moveDeckToFolder(node.deck.id, target === 'top' ? null : target.entry.path)
          if (target !== 'top') toggleFolders([target.entry.path], true)
        } else {
          await window.api.moveDeck(node.deck.id, parentId)
        }
        if (parentId !== null) toggleDecks([parentId], true)
        await reload()
        notify(
          target !== 'top'
            ? `Moved “${node.deck.name}” into “${target.kind === 'deck' ? target.deck.name : target.entry.name}”`
            : `Moved “${node.deck.name}” to the top level`
        )
      })
    }
    const folder = target === 'top' || target.kind === 'deck' ? '' : target.entry.path
    void run(async () => {
      await relocate(node.entry.path, () => window.api.moveNote(node.entry.path, folder))
      if (folder) toggleFolders([folder], true)
      notify(folder ? `Moved “${node.entry.name}” into “${folder.split('/').at(-1)!}”` : `Moved “${node.entry.name}” to the top level`)
    })
  }

  const dropProps = (target: ContentNode | 'top') => {
    const key = target === 'top' ? 'top' : keyOf(target)
    return {
      onDragOver: (e: DragEvent): void => {
        if (!canDrop(target)) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'move'
        if (dropTarget === key) return
        setDropTarget(key)
        clearTimeout(expandTimer.current)
        if (target !== 'top' && target.kind !== 'note' && target.kind !== 'pdf' && !isOpen(target) && target.children.length > 0)
          expandTimer.current = setTimeout(() => setOpen(target, true), 700)
      },
      onDragLeave: (e: DragEvent): void => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropTarget((t) => (t === key ? null : t))
      },
      onDrop: (e: DragEvent): void => {
        e.preventDefault()
        drop(target)
      }
    }
  }

  // --- keyboard navigation ---

  const focusRow = (key: string): void => {
    tree.current?.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`)?.focus()
  }

  const activate = (node: ContentNode): void => {
    if (node.kind === 'deck') onOpenDeck(node.deck.id)
    else if (node.kind === 'note') onOpenNote(node.entry.path)
    else if (node.kind === 'pdf') onOpenPdf?.(node.entry.path)
    else {
      if (!isSpace(node)) setOpen(node, !isOpen(node))
      onOpenFolder?.(node.entry.path)
    }
  }

  const onRowKey = (e: KeyboardEvent, row: Row, index: number): void => {
    if (e.target !== e.currentTarget) return
    const { node } = row
    const hasChildren = node.kind !== 'note' && node.kind !== 'pdf' && node.children.length > 0
    if (e.key === 'ArrowDown' && index + 1 < rows.length) {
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
          : current.space
            ? 'Space name, Enter to add'
            : 'Folder name, Enter to add'
    return (
      <NameForm
        key={`new-${current.kind}`}
        className={styles.newForm}
        style={{ paddingLeft: indent(depth) + 20 }}
        placeholder={placeholder}
        onSubmit={(name) =>
          current.kind === 'deck' ? createDeck(name, current.parentId, current.folder) : createNote(current.kind, current.folder, name, current.space)
        }
        onCancel={() => setEditing(null)}
      />
    )
  }

  return (
    <div className={styles.contents}>
      <div className={`${styles.label} ${dropTarget === 'top' ? styles.dropTop : ''}`} onDragEnd={endDrag} {...dropProps('top')}>
        <span>Contents</span>
        <span className={styles.labelActions}>
          <QueueCountsHeader />
        </span>
      </div>
      {newForm((e) => (e.kind === 'deck' ? e.parentId === null && !e.folder : e.folder === ''), 0)}
      {rows.length === 0 && !editing && <p className={styles.empty}>Nothing here yet. Add a deck, folder or note.</p>}

      <div ref={tree} role="tree" aria-label="Contents" className={styles.tree} onDragEnd={endDrag}>
        {rows.map((row, index) => {
          const { node, depth } = row
          const key = keyOf(node)
          const hasChildren = node.kind === 'folder' || (node.kind === 'deck' && node.children.length > 0)
          const open = hasChildren && isOpen(node)
          const active =
            (node.kind === 'deck' && activeDeckId === node.deck.id) ||
            (node.kind === 'note' && activeNote === node.entry.path) ||
            (node.kind === 'pdf' && activePdf === node.entry.path) ||
            (node.kind === 'folder' && activeFolder === node.entry.path)
          const renaming = node.kind !== 'deck' && editing?.kind === 'rename' && editing.path === node.entry.path
          const name = node.kind === 'deck' ? node.deck.name : node.entry.name
          const title = node.kind === 'deck' ? displayPath(node.deck.path) : node.entry.path

          return (
            <div
              key={key}
              role="none"
              className={
                row.space === null
                  ? ''
                  : [
                      styles.inSpace,
                      isSpace(node) && node.kind === 'folder' && node.entry.path === row.space ? styles.spaceTop : '',
                      rows[index + 1]?.space !== row.space ? styles.spaceEnd : ''
                    ].join(' ')
              }
            >
              <div
                role="treeitem"
                tabIndex={0}
                aria-level={depth + 1}
                aria-selected={active}
                aria-expanded={hasChildren ? open : undefined}
                data-key={key}
                className={[
                  styles.row,
                  node.kind === 'folder' ? styles.folderRow : '',
                  active ? styles.active : '',
                  dragged && keyOf(dragged) === key ? styles.dragging : '',
                  dropTarget === key ? styles.dropInto : ''
                ].join(' ')}
                style={{ paddingLeft: indent(depth) }}
                title={title}
                draggable={!renaming}
                onDragStart={(e) => {
                  e.dataTransfer.effectAllowed = 'move'
                  e.dataTransfer.setData('text/plain', name)
                  setDragged(node)
                }}
                {...(node.kind !== 'note' && node.kind !== 'pdf' ? dropProps(node) : {})}
                onClick={() => !renaming && activate(node)}
                onContextMenu={(e) => context.show(e, menu(node))}
                onKeyDown={(e) => !renaming && onRowKey(e, row, index)}
              >
                {hasChildren ? (
                  <button
                    type="button"
                    tabIndex={-1}
                    className={`${styles.chevron} ${open ? styles.open : ''}`}
                    aria-label={open ? `Collapse ${name}` : `Expand ${name}`}
                    onClick={(e) => {
                      e.stopPropagation()
                      setOpen(node, !open)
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
                    ) : spaceFolders?.has(node.entry.path) ? (
                      <SpaceIcon path={node.entry.path} aria-label="Has a space" />
                    ) : (
                      <Folder />
                    )}
                  </span>
                )}
                {renaming ? (
                  <RenameField
                    name={name}
                    onSubmit={(next) => (next === name ? setEditing(null) : rename(node.entry.path, next))}
                    onCancel={() => setEditing(null)}
                  />
                ) : (
                  <span className={styles.name}>{name}</span>
                )}
                {node.kind === 'folder' && !renaming && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button
                        type="button"
                        className={styles.rowAdd}
                        title={`Add to “${name}”`}
                        aria-label={`Add to “${name}”`}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <Plus />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent
                      align="end"
                      onClick={(e) => e.stopPropagation()}
                      onCloseAutoFocus={(e) => {
                        if (!picked.current) return
                        e.preventDefault()
                        picked.current()
                        picked.current = null
                      }}
                    >
                      <DropdownMenuItem onSelect={() => (picked.current = () => startDeck(null, node.entry.path))}>
                        New deck
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => (picked.current = () => startNote('note', node.entry.path))}>
                        New note
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => (picked.current = () => startNote('folder', node.entry.path))}>
                        New folder
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
                {!renaming && (
                  <button
                    type="button"
                    className={styles.more}
                    aria-label={`Organize ${name}`}
                    onClick={(e) => {
                      e.stopPropagation()
                      context.show(e, menu(node))
                    }}
                  >
                    <MoreHorizontal />
                  </button>
                )}
                {studyButton(node)}
                {node.kind === 'deck' && <QueueCounts counts={node.deck.counts} />}
              </div>
              {node.kind === 'deck' && open && newForm((e) => e.kind === 'deck' && e.parentId === node.deck.id, depth + 1)}
              {node.kind === 'folder' && open && newForm((e) => e.folder === node.entry.path, depth + 1)}
              {isSpace(node) && open && onGraphFolder && node.kind === 'folder' && decksBelow(node.children).length > 0 && (
                <Button
                  variant="ghost"
                  size="sm"
                  className={styles.graphRow}
                  style={{ paddingLeft: indent(depth + 1) + 20 }}
                  onClick={() => onGraphFolder(node.entry.path, decksBelow(node.children).map((d) => d.id))}
                >
                  <Network /> Card graph
                </Button>
              )}
            </div>
          )
        })}
      </div>
      {rows.length > 0 && <p className={styles.hint}>Drag decks and notes into folders, or onto “Contents” to move them back.</p>}
      {context.menu}
    </div>
  )
}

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
