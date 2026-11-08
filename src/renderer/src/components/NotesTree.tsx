import { useCallback, useEffect, useRef, useState } from 'react'
import { movedPath, noteCount, parentPath, type NoteEntry } from '../../../shared/notes'
import { useRun } from '../hooks'
import { useSetting } from '../settings'
import type { Notify } from '../util'
import { ChevronIcon, FolderIcon, FolderPlusIcon, NoteIcon, PlusIcon } from './Icons'
import { useContextMenu, type MenuItem } from './RowMenu'
import { IconButton, NameForm } from './ui'
import styles from '../css/NotesTree.module.css'

const readExpanded = (stored: unknown): Set<string> =>
  new Set(Array.isArray(stored) ? stored.filter((path): path is string => typeof path === 'string') : [])

type Editing = { kind: 'note' | 'folder'; folder: string } | { kind: 'rename'; path: string } | null

function visibleRows(entries: NoteEntry[], expanded: Set<string>, depth = 0): { entry: NoteEntry; depth: number }[] {
  return entries.flatMap((entry) => [
    { entry, depth },
    ...(entry.kind === 'folder' && expanded.has(entry.path) ? visibleRows(entry.children, expanded, depth + 1) : [])
  ])
}

const indent = (depth: number): number => 6 + depth * 14

export function NotesTree({
  activePath,
  onOpen,
  onMoved,
  notify
}: {
  activePath: string | null
  onOpen: (path: string) => void
  /** A note or folder got a new path (renamed), or none (deleted). */
  onMoved: (from: string, to: string | null) => void
  notify: Notify
}) {
  const [tree, setTree] = useState<NoteEntry[] | null>(null)
  const [expanded, setExpanded] = useSetting('expandedNotes', readExpanded)
  const [editing, setEditing] = useState<Editing>(null)
  const context = useContextMenu()
  const run = useRun(notify)

  const reload = useCallback(async () => setTree(await window.api.noteTree()), [])

  // the files can change in Finder or another editor: look again whenever the window comes back
  useEffect(() => {
    reload().catch(() => setTree([]))
    const onFocus = (): void => void reload().catch(() => {})
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [reload])

  const setOpen = (paths: string[], open: boolean): void =>
    setExpanded((prev) => {
      const next = new Set(prev)
      for (const path of paths) {
        if (open) next.add(path)
        else next.delete(path)
      }
      return next
    })

  useEffect(() => {
    const folders: string[] = []
    for (let folder = parentPath(activePath ?? ''); folder; folder = parentPath(folder)) folders.push(folder)
    if (folders.some((path) => !expanded.has(path))) setOpen(folders, true)
  }, [activePath])

  const startCreating = (kind: 'note' | 'folder', folder: string): void => {
    if (folder) setOpen([folder], true)
    setEditing({ kind, folder })
  }

  const create = (kind: 'note' | 'folder', folder: string, name: string): void =>
    void run(async () => {
      const path = kind === 'note' ? await window.api.createNote(folder, name) : await window.api.createNoteFolder(folder, name)
      setEditing(null)
      await reload()
      if (kind === 'note') onOpen(path)
      else setOpen([path], true)
    })

  const rename = (path: string, name: string): void =>
    void run(async () => {
      const to = await window.api.renameNote(path, name)
      setEditing(null)
      if (to === path) return
      setExpanded((prev) => new Set([...prev].map((p) => movedPath(p, path, to))))
      await reload()
      onMoved(path, to)
    })

  const remove = (entry: NoteEntry): void =>
    void run(async () => {
      await window.api.deleteNote(entry.path)
      await reload()
      onMoved(entry.path, null)
      notify(`Moved “${entry.name}” to the Trash`)
    })

  const menu = (entry: NoteEntry): MenuItem[] => [
    ...(entry.kind === 'folder'
      ? [
          ['New note', () => startCreating('note', entry.path)] satisfies MenuItem,
          ['New folder', () => startCreating('folder', entry.path)] satisfies MenuItem
        ]
      : [['Open', () => onOpen(entry.path)] satisfies MenuItem]),
    ['Rename…', () => setEditing({ kind: 'rename', path: entry.path })],
    ['Show in folder', () => void run(() => window.api.revealNote(entry.path))],
    ['Move to Trash', () => remove(entry), true]
  ]

  const newForm = (folder: string, depth: number) =>
    editing && editing.kind !== 'rename' && editing.folder === folder ? (
      <NameForm
        key={`new-${editing.kind}`}
        className="tree-new"
        style={{ paddingLeft: indent(depth) + 20 }}
        placeholder={editing.kind === 'note' ? 'Note name, Enter to add' : 'Folder name, Enter to add'}
        onSubmit={(name) => create(editing.kind, folder, name)}
        onCancel={() => setEditing(null)}
      />
    ) : null

  return (
    <>
      <div className="tree-label">
        Notes
        <IconButton small icon={<PlusIcon />} title="New note" onClick={() => startCreating('note', '')} />
        <IconButton small icon={<FolderPlusIcon />} title="New folder" onClick={() => startCreating('folder', '')} />
      </div>
      {newForm('', 0)}
      {tree?.length === 0 && !editing && <p className="muted small tree-empty">No notes yet.</p>}

      {visibleRows(tree ?? [], expanded).map(({ entry, depth }) => {
        const folder = entry.kind === 'folder'
        const open = folder && expanded.has(entry.path)
        const toggle = (): void => setOpen([entry.path], !open)
        const activate = (): void => (folder ? toggle() : onOpen(entry.path))
        const renaming = editing?.kind === 'rename' && editing.path === entry.path
        return (
          <div key={entry.path}>
            <div
              role="button"
              tabIndex={0}
              className={`tree-row ${activePath === entry.path ? 'active' : ''}`}
              style={{ paddingLeft: indent(depth) }}
              title={entry.path}
              onClick={activate}
              onContextMenu={(e) => context.show(e, menu(entry))}
              onKeyDown={(e) => {
                if (renaming || e.target !== e.currentTarget) return
                if (e.key === 'Enter') activate()
                if (folder && e.key === 'ArrowRight') setOpen([entry.path], true)
                if (folder && e.key === 'ArrowLeft') setOpen([entry.path], false)
              }}
            >
              {folder ? (
                <button
                  className={`chevron ${open ? 'open' : ''}`}
                  aria-expanded={open}
                  title={open ? 'Collapse' : 'Expand'}
                  onClick={(e) => {
                    e.stopPropagation()
                    toggle()
                  }}
                >
                  <ChevronIcon />
                </button>
              ) : (
                <span className="chevron" />
              )}
              <span className={`tree-icon ${folder ? styles.folderIcon : ''}`}>{folder ? <FolderIcon /> : <NoteIcon />}</span>
              {renaming ? (
                <RenameField
                  name={entry.name}
                  onSubmit={(name) => (name === entry.name ? setEditing(null) : rename(entry.path, name))}
                  onCancel={() => setEditing(null)}
                />
              ) : (
                <span className="tree-name">{entry.name}</span>
              )}
              {folder && !renaming && (
                <IconButton
                  small
                  className="tree-add"
                  icon={<PlusIcon />}
                  title={`New note in “${entry.name}”`}
                  onClick={() => startCreating('note', entry.path)}
                />
              )}
              {folder && !open && <span className={styles.count}>{noteCount(entry) || ''}</span>}
            </div>
            {folder && open && newForm(entry.path, depth + 1)}
          </div>
        )
      })}
      {context.menu}
    </>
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
