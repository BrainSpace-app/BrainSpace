import { useEffect, useRef, useState, type DragEvent, type KeyboardEvent } from 'react'
import type { DeckInfo, SpaceInfo } from '../../../shared/api'
import { isWithin, movedPath, parentPath, type NoteEntry } from '../../../shared/notes'
import { dueCount, spaceTree, type SpaceNode } from '../../../shared/spaces'
import { subtreeIds } from '../decks'
import { useRequest, useRun } from '../hooks'
import { rereadOpenNote, saveOpenNote } from '../noteSession'
import { useSetting } from '../settings'
import type { Notify } from '../util'
import { ChevronIcon, FolderIcon, MoreIcon, NoteIcon, PlusIcon } from './Icons'
import { useContextMenu, type MenuItem } from './RowMenu'
import { Badge } from './shadcn/badge'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './shadcn/dropdown-menu'
import { DeckIcon, IconButton, NameForm } from './ui'
import styles from '../css/SpaceTree.module.css'

const readDecks = (stored: unknown): Set<number> =>
  new Set(Array.isArray(stored) ? stored.filter((id): id is number => typeof id === 'number') : [])
const readNotes = (stored: unknown): Set<string> =>
  new Set(Array.isArray(stored) ? stored.filter((path): path is string => typeof path === 'string') : [])

/** What is being typed: a new deck (below a deck, or at the top of the space), note or folder, or a new name. */
type Editing =
  | { kind: 'deck'; parentId: number | null; folder?: string }
  | { kind: 'note' | 'folder'; folder: string }
  | { kind: 'rename'; path: string }
  | null

/** Where something is dropped: a row's key, or 'top' for "Contents", the top of the space. */
type DropTarget = string

const keyOf = (node: SpaceNode): string => (node.kind === 'deck' ? `deck:${node.deck.id}` : `note:${node.entry.path}`)

interface Row {
  node: SpaceNode
  depth: number
  /** The row it is inside, if any. */
  parent: string | null
}

const indent = (depth: number): number => 8 + depth * 18

/** A space's shared folders with its notes, decks and study subdecks. */
export function SpaceTree({
  space,
  spaces,
  decks,
  notes,
  activeDeckId,
  activeNote,
  onOpenDeck,
  onOpenNote,
  onNoteMoved,
  onDeleteDeck,
  onForgetDeck,
  onPrintDeck,
  onShareDeck,
  onImportDeckFile,
  reload,
  reloadNotes,
  notify,
  newDeckRequest
}: {
  space: SpaceInfo
  /** All spaces, for "Move to space". */
  spaces: SpaceInfo[]
  decks: DeckInfo[]
  notes: NoteEntry[]
  activeDeckId: number | null
  activeNote: string | null
  onOpenDeck: (id: number) => void
  onOpenNote: (path: string) => void
  /** A note or folder got a new path (renamed, moved), or none (moved to the Trash). */
  onNoteMoved: (from: string, to: string | null) => void
  onDeleteDeck: (deck: DeckInfo) => void
  onForgetDeck: (deck: DeckInfo) => void
  onPrintDeck: (deck: DeckInfo) => void
  onShareDeck: (deck: DeckInfo) => void
  /** Pick a deck file (.bsdeck) to import into this space. */
  onImportDeckFile: () => void
  reload: () => Promise<void>
  reloadNotes: () => Promise<void>
  notify: Notify
  /** Bumped by the menu's New Deck… */
  newDeckRequest: number
}) {
  const [openDecks, setOpenDecks] = useSetting('expandedDecks', readDecks)
  const [openFolders, setOpenFolders] = useSetting('expandedNotes', readNotes)
  const [editing, setEditing] = useState<Editing>(null)
  const [dragged, setDragged] = useState<SpaceNode | null>(null)
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null)
  const tree = useRef<HTMLDivElement>(null)
  const context = useContextMenu()
  const run = useRun(notify)
  /** What was picked in "+ Add": it starts once the menu has closed and given focus back, so the new name field keeps it. */
  const picked = useRef<(() => void) | null>(null)

  useRequest(newDeckRequest, () => setEditing({ kind: 'deck', parentId: null }))

  const toggleDecks = (ids: number[], open: boolean): void =>
    setOpenDecks((prev) => {
      const next = new Set(prev)
      for (const id of ids) if (open) next.add(id); else next.delete(id)
      return next
    })
  const toggleFolders = (paths: string[], open: boolean): void =>
    setOpenFolders((prev) => {
      const next = new Set(prev)
      for (const path of paths) if (open) next.add(path); else next.delete(path)
      return next
    })
  const isOpen = (node: SpaceNode): boolean =>
    node.kind === 'deck' ? openDecks.has(node.deck.id) : node.kind === 'folder' && openFolders.has(node.entry.path)
  const setOpen = (node: SpaceNode, open: boolean): void => {
    if (node.kind === 'deck') toggleDecks([node.deck.id], open)
    else if (node.kind === 'folder') toggleFolders([node.entry.path], open)
  }

  // show the open deck or note in the tree
  useEffect(() => {
    const ancestors: number[] = []
    let parentId = decks.find((x) => x.id === activeDeckId)?.parentId ?? null
    while (parentId !== null) {
      ancestors.push(parentId)
      const id: number = parentId
      parentId = decks.find((x) => x.id === id)?.parentId ?? null
    }
    if (ancestors.some((id) => !openDecks.has(id))) toggleDecks(ancestors, true)
    const root = decks.find((d) => d.id === (ancestors.at(-1) ?? activeDeckId))
    const folders: string[] = []
    for (let f = root?.folderPath; f && f !== space.notesFolder; f = parentPath(f)) folders.push(f)
    if (folders.some((path) => !openFolders.has(path))) toggleFolders(folders, true)
  }, [activeDeckId, decks])
  useEffect(() => {
    const folders: string[] = []
    for (let f = parentPath(activeNote ?? ''); f && f !== space.notesFolder; f = parentPath(f)) folders.push(f)
    if (folders.some((path) => !openFolders.has(path))) toggleFolders(folders, true)
  }, [activeNote, space.notesFolder])

  const nodes = spaceTree(space, decks, notes)
  const rows: Row[] = []
  const walk = (list: SpaceNode[], depth: number, parent: string | null): void => {
    for (const node of list) {
      rows.push({ node, depth, parent })
      if (node.kind !== 'note' && isOpen(node)) walk(node.children, depth + 1, keyOf(node))
    }
  }
  walk(nodes, 0, null)

  // --- creating, renaming, moving ---

  const startDeck = (parentId: number | null, folder?: string): void => {
    if (folder) toggleFolders([folder], true)
    if (parentId !== null) toggleDecks([parentId], true)
    setEditing({ kind: 'deck', parentId, folder })
  }
  const startNote = (kind: 'note' | 'folder', folder: string): void => {
    if (folder !== space.notesFolder) toggleFolders([folder], true)
    setEditing({ kind, folder })
  }

  const createDeck = (name: string, parentId: number | null, folder?: string): void =>
    void run(async () => {
      const deck = await window.api.createDeck(name, parentId, parentId === null ? space.id : null)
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

  /** Renaming and moving rewrite the links in other notes, so the open note is saved before and read again after. */
  const relocate = async (path: string, change: () => Promise<string>): Promise<void> => {
    await saveOpenNote()
    const to = await change()
    if (to === path) return
    setOpenFolders((prev) => new Set([...prev].map((p) => movedPath(p, path, to))))
    await Promise.all([reloadNotes(), reload()])
    onNoteMoved(path, to)
    await rereadOpenNote()
  }

  const rename = (path: string, name: string): void =>
    void run(async () => {
      await relocate(path, () => window.api.renameNote(path, name))
      setEditing(null)
    })

  const trash = (entry: NoteEntry): void =>
    void run(async () => {
      await window.api.deleteNote(entry.path)
      await Promise.all([reloadNotes(), reload()])
      onNoteMoved(entry.path, null)
      notify(`Moved “${entry.name}” to the Trash`)
    })

  const leaveSpace = (deck: DeckInfo): void =>
    void run(async () => {
      await window.api.moveDeckToSpace(deck.id, null)
      await reload()
      notify(`“${deck.name}” is no longer in “${space.name}”. Find it on the start screen.`)
    })

  const folderPaths: string[] = [space.notesFolder]
  const collectFolders = (list: SpaceNode[]): void => {
    for (const node of list) if (node.kind === 'folder') {
      folderPaths.push(node.entry.path)
      collectFolders(node.children)
    }
  }
  collectFolders(nodes)
  const moveItems = (node: SpaceNode): MenuItem[] => folderPaths
    .filter((folder) => node.kind === 'deck'
      ? node.deck.parentId !== null || (node.deck.folderPath ?? space.notesFolder) !== folder
      : parentPath(node.entry.path) !== folder && !(node.kind === 'folder' && isWithin(folder, node.entry.path)))
    .map((folder) => [
      `Move to ${folder === space.notesFolder ? 'Contents' : folder.slice(space.notesFolder.length + 1)}`,
      () => void run(async () => {
        if (node.kind === 'deck') {
          await window.api.moveDeckToFolder(node.deck.id, folder)
          await reload()
        } else await relocate(node.entry.path, () => window.api.moveNote(node.entry.path, folder))
        toggleFolders([folder], true)
      })
    ])

  /** A top-level deck or a note goes to the top of another space. */
  const spaceItems = (node: SpaceNode): MenuItem[] =>
    node.kind === 'folder' || (node.kind === 'deck' && node.deck.parentId !== null)
      ? []
      : spaces
          .filter((other) => other.id !== space.id)
          .map((other) => [
            `Move to space “${other.name}”`,
            () => void run(async () => {
              if (node.kind === 'deck') {
                await window.api.moveDeckToSpace(node.deck.id, other.id)
                await reload()
              } else await relocate(node.entry.path, () => window.api.moveNote(node.entry.path, other.notesFolder))
              notify(`Moved “${node.kind === 'deck' ? node.deck.name : node.entry.name}” to “${other.name}”`)
            })
          ])

  const menu = (node: SpaceNode): MenuItem[] => {
    if (node.kind === 'deck') {
      const { deck } = node
      return [
        ['Open', () => onOpenDeck(deck.id)],
        ['New subdeck', () => startDeck(deck.id)],
        ...moveItems(node),
        ...spaceItems(node),
        ['Share…', () => onShareDeck(deck)],
        ['Print as PDF…', () => onPrintDeck(deck)],
        ['Forget & relearn…', () => onForgetDeck(deck)],
        ...(deck.parentId === null ? [['Remove from this space', () => leaveSpace(deck)] satisfies MenuItem] : []),
        ['Delete…', () => onDeleteDeck(deck), true]
      ]
    }
    const { entry } = node
    return [
      ...(entry.kind === 'folder'
        ? [['New deck', () => startDeck(null, entry.path)] satisfies MenuItem, ['New note', () => startNote('note', entry.path)] satisfies MenuItem, ['New folder', () => startNote('folder', entry.path)] satisfies MenuItem]
        : [['Open', () => onOpenNote(entry.path)] satisfies MenuItem]),
      ...moveItems(node),
      ...spaceItems(node),
      ['Rename…', () => setEditing({ kind: 'rename', path: entry.path })],
      ['Show in folder', () => void run(() => window.api.revealNote(entry.path))],
      ['Move to Trash', () => trash(entry), true]
    ]
  }

  // --- drag decks, notes and folders into shared folders; "Contents" is the top of the space ---

  const canDrop = (target: SpaceNode | 'top'): boolean => {
    if (!dragged) return false
    if (dragged.kind === 'deck') {
      if (target === 'top') return dragged.deck.parentId !== null || !!dragged.deck.folderPath
      if (target.kind === 'folder') return dragged.deck.parentId !== null || dragged.deck.folderPath !== target.entry.path
      return target.kind === 'deck' && target.deck.id !== dragged.deck.parentId && !subtreeIds(decks, dragged.deck.id).has(target.deck.id)
    }
    const folder = target === 'top' ? space.notesFolder : target.kind === 'folder' ? target.entry.path : null
    if (folder === null) return false
    return parentPath(dragged.entry.path) !== folder && !(dragged.kind === 'folder' && isWithin(folder, dragged.entry.path))
  }

  const endDrag = (): void => {
    setDragged(null)
    setDropTarget(null)
  }

  const drop = (target: SpaceNode | 'top'): void => {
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
        } else await window.api.moveDeck(node.deck.id, parentId)
        if (parentId !== null) toggleDecks([parentId], true)
        await reload()
        notify(target !== 'top' ? `Moved “${node.deck.name}” into “${target.kind === 'deck' ? target.deck.name : target.entry.name}”` : `Moved “${node.deck.name}” to the top`)
      })
    }
    const folder = target === 'top' || target.kind === 'deck' ? space.notesFolder : target.entry.path
    void run(async () => {
      await relocate(node.entry.path, () => window.api.moveNote(node.entry.path, folder))
      if (folder !== space.notesFolder) toggleFolders([folder], true)
      notify(`Moved “${node.entry.name}” into “${folder.split('/').at(-1)!}”`)
    })
  }

  const dropProps = (target: SpaceNode | 'top') => {
    const key = target === 'top' ? 'top' : keyOf(target)
    return {
      onDragOver: (e: DragEvent): void => {
        if (!canDrop(target)) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'move'
        setDropTarget(key)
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

  // --- keyboard: up and down move between rows, right and left open and close ---

  const focusRow = (key: string | null | undefined): void => {
    if (!key) return
    tree.current?.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`)?.focus()
  }

  const onRowKey = (e: KeyboardEvent, row: Row, index: number): void => {
    if (e.target !== e.currentTarget) return
    const { node } = row
    const hasChildren = node.kind !== 'note' && node.children.length > 0
    const open = hasChildren && isOpen(node)
    const moves: Record<string, () => void> = {
      ArrowDown: () => focusRow(rows[index + 1] && keyOf(rows[index + 1].node)),
      ArrowUp: () => focusRow(rows[index - 1] && keyOf(rows[index - 1].node)),
      ArrowRight: () => (hasChildren && !open ? setOpen(node, true) : open ? focusRow(keyOf(rows[index + 1].node)) : undefined),
      ArrowLeft: () => (open ? setOpen(node, false) : focusRow(row.parent)),
      Home: () => focusRow(rows[0] && keyOf(rows[0].node)),
      End: () => focusRow(rows.at(-1) && keyOf(rows.at(-1)!.node)),
      Enter: () => activate(node),
      ...(node.kind === 'deck' ? { Delete: () => onDeleteDeck(node.deck), Backspace: () => onDeleteDeck(node.deck) } : {})
    }
    const move = moves[e.key]
    if (!move) return
    e.preventDefault()
    move()
  }

  const activate = (node: SpaceNode): void => {
    if (node.kind === 'deck') onOpenDeck(node.deck.id)
    else if (node.kind === 'note') onOpenNote(node.entry.path)
    else setOpen(node, !isOpen(node))
  }

  const newForm = (where: (e: Exclude<NonNullable<Editing>, { kind: 'rename' }>) => boolean, depth: number) => {
    if (!editing || editing.kind === 'rename' || !where(editing)) return null
    const current = editing
    const placeholder = { deck: 'Deck name, Enter to add', note: 'Note name, Enter to add', folder: 'Folder name, Enter to add' }[current.kind]
    return (
      <NameForm
        key={`new-${current.kind}`}
        className={styles.newForm}
        style={{ paddingLeft: indent(depth) + 22 }}
        placeholder={placeholder}
        onSubmit={(name) => (current.kind === 'deck' ? createDeck(name, current.parentId, current.folder) : createNote(current.kind, current.folder, name))}
        onCancel={() => setEditing(null)}
      />
    )
  }

  return (
    <div className={styles.contents}>
      <div className={`${styles.label} ${dropTarget === 'top' ? styles.dropTop : ''}`} {...dropProps('top')}>
        <span>Contents</span>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button className={styles.add} aria-label="Add to this space">
              <PlusIcon /> Add
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            onCloseAutoFocus={(e) => {
              if (!picked.current) return
              e.preventDefault()
              picked.current()
              picked.current = null
            }}
          >
            <DropdownMenuItem onSelect={() => (picked.current = () => startDeck(null))}>New deck</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => (picked.current = () => startNote('note', space.notesFolder))}>New note</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => (picked.current = () => startNote('folder', space.notesFolder))}>New folder</DropdownMenuItem>
            <DropdownMenuItem title={`Import a deck file (.bsdeck) into ${space.name} (⌘O)`} onSelect={() => (picked.current = onImportDeckFile)}>
              Import deck…
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {newForm((e) => (e.kind === 'deck' ? e.parentId === null && !e.folder : e.folder === space.notesFolder), 0)}
      {rows.length === 0 && !editing && <p className={styles.empty}>Nothing here yet. Add a deck or a note.</p>}

      <div ref={tree} role="tree" aria-label={`${space.name} contents`} className={styles.tree} onDragEnd={endDrag}>
        {rows.map((row, index) => {
          const { node, depth } = row
          const key = keyOf(node)
          const hasChildren = node.kind !== 'note' && node.children.length > 0
          const open = node.kind !== 'note' && isOpen(node)
          const active = node.kind === 'deck' ? node.deck.id === activeDeckId : node.entry.path === activeNote
          const renaming = node.kind !== 'deck' && editing?.kind === 'rename' && editing.path === node.entry.path
          const name = node.kind === 'deck' ? node.deck.name : node.entry.name
          const due = node.kind === 'deck' ? dueCount(node.deck.counts) : 0
          return (
            <div key={key} role="none">
              <div
                role="treeitem"
                aria-level={depth + 1}
                aria-expanded={node.kind === 'note' ? undefined : open}
                aria-selected={active}
                tabIndex={0}
                data-key={key}
                className={[
                  styles.row,
                  node.kind === 'folder' ? styles.folderRow : '',
                  active ? styles.active : '',
                  dragged && keyOf(dragged) === key ? styles.dragging : '',
                  dropTarget === key ? styles.dropInto : ''
                ].join(' ')}
                style={{ paddingLeft: indent(depth) }}
                title={node.kind === 'deck' ? undefined : node.entry.path}
                draggable={!renaming}
                onDragStart={(e) => {
                  e.dataTransfer.effectAllowed = 'move'
                  e.dataTransfer.setData('text/plain', name)
                  setDragged(node)
                }}
                {...(node.kind === 'note' ? {} : dropProps(node))}
                onClick={() => activate(node)}
                onContextMenu={(e) => context.show(e, menu(node))}
                onKeyDown={(e) => !renaming && onRowKey(e, row, index)}
              >
                {hasChildren ? (
                  <button
                    tabIndex={-1}
                    className={`${styles.chevron} ${open ? styles.open : ''}`}
                    aria-label={open ? `Collapse ${name}` : `Expand ${name}`}
                    onClick={(e) => {
                      e.stopPropagation()
                      setOpen(node, !open)
                    }}
                  >
                    <ChevronIcon />
                  </button>
                ) : (
                  <span className={styles.chevron} />
                )}
                {node.kind === 'deck' ? (
                  <DeckIcon deck={node.deck} className={`${styles.icon} ${styles.deckIcon}`} />
                ) : (
                  <span className={`${styles.icon} ${node.kind === 'folder' ? styles.folderIcon : styles.noteIcon}`}>
                    {node.kind === 'folder' ? <FolderIcon /> : <NoteIcon />}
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
                {node.kind === 'deck' && (
                  <IconButton small className={styles.rowAdd} icon={<PlusIcon />} title={`New deck in “${name}”`} onClick={() => startDeck(node.deck.id)} />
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
                      ><PlusIcon /></button>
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
                      <DropdownMenuItem onSelect={() => (picked.current = () => startDeck(null, node.entry.path))}>New deck</DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => (picked.current = () => startNote('note', node.entry.path))}>New note</DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
                {!renaming && (
                  <button
                    className={styles.more}
                    aria-label={`Organize ${name}`}
                    onClick={(e) => { e.stopPropagation(); context.show(e, menu(node)) }}
                  ><MoreIcon /></button>
                )}
                {node.kind === 'deck' && due === 0 && <span className={styles.kind}>cards</span>}
                {due > 0 && (
                  <Badge className={styles.due} title={`${due} to study today`}>
                    {due}
                  </Badge>
                )}
              </div>
              {node.kind === 'deck' && open && newForm((e) => e.kind === 'deck' && e.parentId === node.deck.id, depth + 1)}
              {node.kind === 'folder' && open && newForm((e) => e.folder === node.entry.path, depth + 1)}
            </div>
          )
        })}
      </div>
      {context.menu}
    </div>
  )
}


function RenameField({ name, onSubmit, onCancel }: { name: string; onSubmit: (name: string) => void; onCancel: () => void }) {
  const [value, setValue] = useState(name)
  // Enter and then leaving the field (it goes away) must rename once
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
