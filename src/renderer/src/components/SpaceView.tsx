import {
  Ellipsis,
  Link2,
  Lock,
  LayoutGrid,
  LayoutTemplate,
  Play,
  SlidersHorizontal,
  ArrowDown,
  ArrowUp,
  ExternalLink,
  Check,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  File,
  GraduationCap,
  Import,
  Upload,
  RotateCcw,
  Search,
  Paperclip,
  FileText,
  Folder,
  Layers,
  Network,
  Pencil,
  Plus,
  Puzzle,
  Settings2,
  Star,
  Trash2,
  Undo2,
  Users,
  PartyPopper,
  X
} from 'lucide-react'
import { memo, useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react'
import { mediaUrl, noteFileUrl, type DeckInfo } from '../../../shared/api'
import { isPdfPath } from '../../../shared/pdfs'
import { decksBelow, findFolderNode, type ContentNode } from '../../../shared/folders'
import { cappedCounts, dueIn } from '../../../shared/folderLimits'
import { useFolderRooms } from '../folderRooms'
import { notesChanged, onNotesMaybeChanged, onNotesWritten, unlessSame } from '../noteSession'
import { updateSetting, useSetting } from '../settings'
import { readImage, shrinkImage } from '../images'
import { importDropped, splitImportable } from '../importFiles'
import { countFiles, readDropped, writeDropped, type Dropped, type Failed, type Writer } from '../droppedFiles'
import { outermost } from '../treeSelection'
import { CARRY_TYPE, carriedTogether, setActiveCarried } from '../dragItem'
import { CopyProgress, useCopyProgress } from './CopyProgress'
import { foldGroups, groupsToFold } from '../../../shared/spaceFold'
import { changesLayout, describeChange, revert, typingKey } from '../../../shared/spaceUndo'
import { DEFAULT_UNDO_SHORTCUT, acceleratorLabel } from '../../../shared/shortcuts'
import { useAutoSort } from '../useAutoSort'
import { rememberShown } from '../../../shared/spaceSeen'
import { latestUndo, pushUndo, undoLatest, useLatestUndo, type Undoable } from '../undo'
import { removeCopies, removeMadeDeck, removeMadeFolder, removeMadeNote } from '../undoFiles'
import { isMac } from '../platform'
import { OpenWithMenu } from './OpenWithMenu'
import { BookmarkedCards } from './BookmarkedCards'
import { SpaceCalendar } from './SpaceCalendar'
import { SpaceExam } from './SpaceExam'
import { SpaceLink } from './SpaceLink'
import { CALENDAR_SETTING, readCalendarEvents, toLocalDate } from '../../../shared/calendar'
import { shownExam } from '../../../shared/exam'
import { SpaceContinue } from './SpaceContinue'
import { DeckCards, DeckToggle, useOpenDecks } from './DeckCards'
import { FileIcon } from './FileIcon'
import { NamedIcon, SpaceIcon } from './SpaceIcon'
import { FILE_MANAGER, useOpener } from '../openWith'
import { isWithin, noteExcerpt, noteName, parentPath, withoutTitle } from '../../../shared/notes'
import { useContextMenu, type MenuItem } from './RowMenu'
import {
  moveModule,
  newGroup,
  onlyStarterGroup,
  newId,
  newModule,
  decksOfGroup,
  relocateSpaces,
  unsorted,
  withPrivate,
  type Space,
  type SpaceDefaults,
  type SpaceGroup,
  type SpaceModule,
  type SpaceModuleKind
} from '../../../shared/spaces'
import { PluginBlock, PluginStatsBlocks, usePluginBlocks } from '../plugins/slots'
import { plural, type Notify } from '../util'
import type { ImportedIntoFolder } from '../../../shared/spaceFile'
import styles from '../css/SpaceView.module.css'
import linkStyles from '../css/LinkBlock.module.css'
import { CardContent as CardHtml } from './CardContent'
import { DashboardBlock, type Block } from './DashboardSection'
import { DeckTile } from './DeckTiles'
import { FieldInput } from './FieldInput.lazy'
import { FolderStats, StatBar, StatCounts, StatTiles } from './FolderStats'
import { Heatmap } from './Heatmap'
import { ImageBlock } from './ImageBlock'
import { LinkBlock, LinkFileBlock, openLinkFile } from './LinkBlock'
import { isLinkFile, LINK_EXTENSION, linkFileText, suggestedLinkName, webAddress } from '../../../shared/links'
import { ImageViewer } from './ImageViewer'
import { SpaceAddDialog } from './SpaceAddDialog'
import { SpaceTemplateCards, SpaceTemplateDialog } from './SpaceTemplates'
import { findJoinLink, isPrivatePath, privateFolderOf, sharedWith } from '../../../shared/sharedSpaces'
import { applyTemplate, type SpaceTemplate } from '../../../shared/spaceTemplates'
import { SpaceResizer } from './SpaceResizer'
import { SpaceSettingsDialog } from './SpaceSettingsDialog'
import { Markdown } from './Markdown'
import { MenuButton, SharedMenuProvider } from './SharedMenu'
import { ShareSpaceItem, SpaceMembers } from './SharedSpaceEntry'
import { WorkerMark } from './SpaceActivityEntry'
import {
  crossingMessage,
  isPrivateFolder,
  leavingTogether,
  moveOf,
  nowOnlyForMe,
  nowShared,
  ONLY_FOR_ME,
  placeItems,
  placeName,
  placeOf,
  placePath,
  preparePlace,
  SHARE_WITH_EVERYONE,
  topDeck,
  useSharedSpaces,
  withoutPrivate,
  type PlacedItem
} from '../sharedSpaces'
import { PrivateMark, SharedMark } from './PrivateMark'
import { Button } from './shadcn/button'
import { Checkbox } from './shadcn/checkbox'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './shadcn/collapsible'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from './shadcn/dropdown-menu'
import { Input } from './shadcn/input'
import { Switch } from './shadcn/switch'
import { Popover, PopoverAnchor, PopoverContent } from './shadcn/popover'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './shadcn/dialog'

const hasNote = (list: readonly ContentNode[], path: string): boolean =>
  list.some((n) => (n.kind === 'note' && n.entry.path === path) || (n.kind === 'folder' && isWithin(path, n.entry.path) && hasNote(n.children, path)))

/** Something dragged around a space. */
type Carried = { kind: 'deck'; id: number } | { kind: 'image'; id: string; image: string } | { kind: 'note' | 'file' | 'folder'; path: string }

/** Whether a module shows the thing carried: its deck, its image module, or its path. */
const showsItem = (m: SpaceModule, what: Carried): boolean =>
  what.kind === 'deck' ? m.kind === 'deck' && m.deckId === what.id : what.kind === 'image' ? m.id === what.id : 'path' in m && m.path === what.path

const sameItem = (a: Carried, b: Carried): boolean =>
  a.kind === b.kind && (a.kind === 'deck' ? a.id === (b as typeof a).id : a.kind === 'image' ? a.id === (b as typeof a).id : a.path === (b as typeof a).path)

/** The group that shows what is in the folder but in no group yet; it is not stored. */
const UNSORTED = 'unsorted'

/** What a module of the unsorted group shows, which names it while its id is not stored. */
const looseKey = (kind: SpaceModuleKind): string => (kind.kind === 'deck' ? `deck:${kind.deckId}` : 'path' in kind ? `${kind.kind}:${kind.path}` : kind.kind)

/** Key presses this close together in one text or heading are undone together. */
const TYPING_MS = 1500

const readStrings = (stored: unknown): string[] => (Array.isArray(stored) ? stored.filter((s): s is string => typeof s === 'string') : [])

const NotePreview = memo(function NotePreview({ path, excerpt }: { path: string; excerpt: boolean }) {
  const [text, setText] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    const read = (): void =>
      void window.api.readNote(path).then(
        (t) => live && setText(t.slice(0, 1500)),
        () => live && setText(null)
      )
    read()
    const off = onNotesWritten(read)
    return () => {
      live = false
      off()
    }
  }, [path])
  if (text === null) return <p className="muted small">This note is gone.</p>
  const body = withoutTitle(text, noteName(path.split('/').at(-1)!))
  if (!body.trim()) return <p className="muted small">Empty note. Open it to write.</p>
  return excerpt ? <p className={`muted small ${styles.excerpt}`}>{noteExcerpt(body)}</p> : <Markdown text={body} />
})

/** A to-do list: tick items off, add them with Enter, take them out. */
function TodoList({
  module,
  editing,
  playful,
  onChange
}: {
  module: Extract<SpaceModule, { kind: 'todo' }>
  editing: boolean
  playful: boolean
  onChange: (patch: Partial<Extract<SpaceModule, { kind: 'todo' }>>) => void
}) {
  const [draft, setDraft] = useState('')
  const done = module.items.filter((i) => i.done).length
  const add = (): void => {
    const text = draft.trim()
    if (!text) return
    onChange({ items: [...module.items, { id: newId(), text, done: false }] })
    setDraft('')
  }
  return (
    <div className={styles.todo}>
      {editing && <Input value={module.title} placeholder="Title of the list" aria-label="Title of the list" onChange={(e) => onChange({ title: e.target.value })} />}
      <ul className={styles.todoItems}>
        {module.items.map((item) => (
          <li key={item.id} className={item.done ? styles.done : ''}>
            <label>
              <Checkbox
                checked={item.done}
                onCheckedChange={(checked) => onChange({ items: module.items.map((i) => (i.id === item.id ? { ...i, done: checked === true } : i)) })}
              />
              <span>{item.text}</span>
            </label>
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={`Remove “${item.text}”`}
              onClick={() => onChange({ items: module.items.filter((i) => i.id !== item.id) })}
            >
              <X />
            </Button>
          </li>
        ))}
      </ul>
      {playful && module.items.length > 0 && done === module.items.length && (
        <p className={styles.cheer}>
          <PartyPopper size={16} /> All done!
        </p>
      )}
      <Input
        value={draft}
        placeholder="Add a to-do and press Enter"
        aria-label="New to-do"
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') add()
        }}
      />
    </div>
  )
}

type Placement = { group: string; before?: string; after?: string }

function widgetPlacement(event: DragEvent<HTMLElement>, group: string): Placement {
  const groupElement = event.currentTarget
  let nearest: HTMLElement | undefined
  let distance = Infinity
  for (const tile of groupElement.querySelectorAll<HTMLElement>('[data-module]')) {
    const box = tile.getBoundingClientRect()
    const dx = Math.max(box.left - event.clientX, event.clientX - box.right, 0)
    const dy = Math.max(box.top - event.clientY, event.clientY - box.bottom, 0)
    const gap = dx * dx + dy * dy
    if (gap < distance) {
      nearest = tile
      distance = gap
    }
    if (gap === 0) break
  }
  if (!nearest) return { group }
  const box = nearest.getBoundingClientRect()
  const full = box.width >= nearest.parentElement!.getBoundingClientRect().width - 1
  if (event.clientY < box.top) return { group, before: nearest.dataset.module }
  if (event.clientY > box.bottom) return { group, after: nearest.dataset.module }
  const after = full ? event.clientY > box.top + box.height / 2 : event.clientX > box.left + box.width / 2
  return after ? { group, after: nearest.dataset.module } : { group, before: nearest.dataset.module }
}

/**
 * The space of a folder: groups with a heading that fold, each with modules on a grid of four columns. In the edit
 * mode the modules are dragged between places and groups, sized and taken out, and groups are named and ordered.
 * What is in the folder but in no group yet shows at the end, to be sorted in.
 */
export function SpaceView({
  folder,
  summary,
  onLimits,
  name,
  nodes,
  privateFolder,
  decks,
  decksLoaded = false,
  space,
  defaults,
  version,
  notify,
  spaceFolders,
  onChange,
  onRevise = () => {},
  undoShortcut = DEFAULT_UNDO_SHORTCUT,
  onDelete,
  onUnspace = () => {},
  favorite = false,
  onFavorite = () => {},
  onStudyAll = () => {},
  onAddCards = () => {},
  onSearch = () => {},
  onForgetAll = () => {},
  onStudyDeck = () => {},
  onStudyFolder = () => {},
  onGraph = () => {},
  onCardsChanged = () => {},
  onDeleteDeck = () => {},
  onExportDeck = () => {},
  onMoved = () => {},
  onImported = () => {},
  onSyncSettings = () => {},
  onShowSharedDeck = () => {},
  onOpenDeck,
  onStudy,
  onOpenNote,
  onOpenPdf,
  onOpenFolder
}: {
  folder: string
  summary: string
  onLimits: () => void
  name: string
  /** What is in the folder. */
  nodes: readonly ContentNode[]
  privateFolder?: ContentNode
  decks: DeckInfo[]
  decksLoaded?: boolean
  space: Space
  defaults: SpaceDefaults
  version: number
  notify: Notify
  /** The folders that are spaces. */
  spaceFolders?: ReadonlySet<string>
  onChange: (space: Space) => void
  /** Changes the space as it is stored now, also once this view is gone: how a change made here is undone. */
  onRevise?: (update: (space: Space) => Space) => void
  /** The shortcut that undoes, as the settings have it. */
  undoShortcut?: string
  /** Asks to delete the space with its folder. */
  onDelete: () => void
  /** Makes the space a plain folder again; what is in it stays. */
  onUnspace?: () => void
  /** Whether the space is among the favorites, at the top of the sidebar and the start page. */
  favorite?: boolean
  onFavorite?: (favorite: boolean) => void
  /** Studies all decks of the space together. */
  onStudyAll?: (deckIds: number[]) => void
  onAddCards?: (deckId: number) => void
  onSearch?: () => void
  /** Makes all cards of the space's decks new again. */
  onForgetAll?: (decks: DeckInfo[]) => void
  onStudyDeck?: (id: number) => void
  /** Studies the decks of a folder inside the space. */
  onStudyFolder?: (path: string, deckIds: number[]) => void
  /** Opens the card graph of the space's decks. */
  onGraph?: (deckIds: number[]) => void
  /** Cards were changed in a module; the decks' numbers are read again. */
  onCardsChanged?: () => void
  /** Asks to delete a deck, with its cards. */
  onDeleteDeck?: (deck: DeckInfo) => void
  /** Saves a deck as a deck file, to take it out of the app. */
  onExportDeck?: (deck: DeckInfo) => void
  /** A note, file or folder got a new path. */
  onMoved?: (from: string, to: string | null) => void
  /** A file imported into this space's folder, or one inside it, made this: the app says it and offers the undo. */
  onImported?: (result: ImportedIntoFolder) => void
  onSyncSettings?: () => void
  onShowSharedDeck?: (space: string, deck: string) => void
  onOpenDeck: (id: number) => void
  onStudy: (id: number) => void
  onOpenNote: (path: string) => void
  onOpenPdf?: (path: string) => void
  onOpenFolder: (path: string) => void
}) {
  /** The widget whose content (text, picture, list title) is being changed. */
  const [editingModule, setEditingModule] = useState<string | null>(null)
  /** The group whose heading is being renamed. */
  const [renaming, setRenaming] = useState<string | null>(null)
  /** Renaming waits for the menu to close, which would else take the focus from the heading again. */
  const renameAfterMenu = useRef<string | null>(null)
  const [settings, setSettings] = useState(false)
  /** The decks asked about making new again, with what they are called; null when nothing is asked. */
  const [forgetting, setForgetting] = useState<{ decks: DeckInfo[]; what: string } | null>(null)
  /** A note, file or folder asked about before it goes to the Trash. */
  const [trashing, setTrashing] = useState<{ path: string; kind: 'note' | 'file' | 'folder' } | { kind: 'module' | 'group'; id: string; title: string } | null>(null)
  const openDecks = useOpenDecks()
  const rooms = useFolderRooms()
  const allDecks = useMemo(() => decksBelow(nodes), [nodes])
  const counts = useMemo(() => cappedCounts(allDecks, rooms), [allDecks, rooms])
  const due = dueIn(counts)
  const cards = allDecks.reduce((n, d) => n + d.total, 0)
  const [dragged, setDragged] = useState<string | null>(null)
  const [drop, setDrop] = useState<Placement | null>(null)
  const [fresh, setFresh] = useState<string | null>(null)
  const pluginBlocks = usePluginBlocks()
  const { spaces: sharedSpaces, join, mayLeave, mayRemove } = useSharedSpaces()
  const mount = sharedWith(sharedSpaces, folder)
  const role = sharedSpaces.find((one) => one.doc === mount?.doc)?.role
  const canChoose = mount !== null && role !== 'read'
  const isHiddenGroup = (group: SpaceGroup | undefined): boolean => mount !== null && group?.private === true
  const firstOpenGroup = (of: Space): SpaceGroup | undefined => of.groups.find((g) => !isHiddenGroup(g))
  const privateRoot = privateFolder?.kind === 'folder' ? privateFolder.entry.path : null
  const reachable = useMemo(() => (privateFolder ? [...nodes, privateFolder] : nodes), [nodes, privateFolder])
  const [adding, setAdding] = useState<{ group: string } | null>(null)
  const [choosingTemplate, setChoosingTemplate] = useState(false)
  const openAdd = (group?: string): void => setAdding({ group: group ?? firstOpenGroup(space)?.id ?? '' })

  /** The files in the space's folder and the folders inside it; null until they are read. */
  const [read, setFiles] = useState<string[] | null>(null)
  const files = read ?? []
  const [filesVersion, setFilesVersion] = useState(0)
  useEffect(() => {
    let live = true
    const look = (): Promise<boolean> =>
      Promise.all([folder, ...(privateRoot ? [privateRoot] : [])].map((path) => window.api.noteFiles(path))).then(
        (lists) => {
          if (live) setFiles(unlessSame<string[] | null>(lists.flat().map((f) => f.path)))
          return true
        },
        () => {
          if (live) setFiles([])
          return false
        }
      )
    void look()
    const stop = onNotesMaybeChanged(look)
    return () => {
      live = false
      stop()
    }
  }, [folder, privateRoot, filesVersion])
  /** Whether what a module shows is still there; a module of something deleted or moved away is left out. */
  /** What was sent to the Trash: hidden at once, until the folder is read again without it. */
  const [leaving, setLeaving] = useState<readonly string[]>([])
  const isLeaving = (path: string): boolean => leaving.some((gone) => isWithin(path, gone))
  useEffect(() => {
    const shown = (path: string): boolean => (read ?? []).some((f) => isWithin(f, path)) || hasNote(reachable, path) || !!findFolderNode(reachable, path)
    setLeaving((now) => (now.every(shown) ? now : now.filter(shown)))
  }, [read, reachable])
  const present = (m: SpaceModule): boolean => {
    if ('path' in m && isLeaving(m.path)) return false
    if (m.kind === 'deck') return decks.some((d) => d.id === m.deckId)
    if (m.kind === 'folder') return !!findFolderNode(reachable, m.path)
    if (m.kind === 'note') return hasNote(reachable, m.path)
    if (m.kind === 'file') return read === null || files.includes(m.path)
    return true
  }
  /** The spaces whose unsorted group is folded, by their folder. */
  const [foldedLoose, setFoldedLoose] = useSetting('spaceFoldedLoose', readStrings)
  const folded = new Set(foldedLoose)
  const foldLoose = (key: string, fold: boolean): void => setFoldedLoose((now) => [...now.filter((k) => k !== key), ...(fold ? [key] : [])])
  const looseGroupKey = `space:${folder}`
  const loose = unsorted(space, nodes, files.filter((path) => parentPath(path) === folder))
    .filter((kind) => !('path' in kind) || !isLeaving(kind.path))
    .map((kind) => ({
    ...newModule(kind),
    id: `${UNSORTED}:${looseKey(kind)}`
  }))
  const groups: SpaceGroup[] = [
    ...space.groups,
    ...(loose.length ? [{ id: UNSORTED, title: 'New in this space', collapsed: folded.has(looseGroupKey), modules: loose }] : [])
  ]

  /** The space as it is now: as shown, or as last changed here while that is not shown yet. */
  const known = useRef(space)
  const shown = useRef(space)
  if (shown.current !== space) {
    shown.current = space
    known.current = space
  }

  // the undo history (undo.ts): every change of the layout is a step of its own, a run of typing in one text or
  // heading a single one, and a change of files together with the space's a single one too
  type Step = () => Promise<void> | void
  const batch = useRef<Step[] | null>(null)
  const typed = useRef<{ key: string; at: number; entry: Undoable; span: { before: Space; after: Space } } | null>(null)
  const record = (before: Space, after: Space): void => {
    if (!changesLayout(before, after)) return
    if (batch.current) {
      batch.current.push(() => onRevise((now) => revert(now, before, after)))
      return
    }
    const key = typingKey(before, after)
    const last = typed.current
    if (key && last && last.key === key && Date.now() - last.at < TYPING_MS && latestUndo() === last.entry) {
      last.span.after = after
      last.at = Date.now()
      return
    }
    const span = { before, after }
    const entry = pushUndo({ label: describeChange(before, after, titleOf), space: folder, undo: () => onRevise((now) => revert(now, span.before, span.after)) })
    typed.current = key ? { key, at: Date.now(), entry, span } : null
  }
  /** Saves a change of the space; one that cannot be taken back (what it showed went to the Trash) stays out of the history. */
  const change = (changed: Space, undoable = true): void => {
    const before = known.current
    const next = rememberShown(changed, before)
    known.current = next
    onChange(next)
    if (undoable) record(before, next)
  }
  /**
   * Runs a change of files and of the space as one step of the history, named by `label` from its result (null:
   * nothing happened). `also` adds how a change of files is taken back. Inside another such change it is part of it.
   */
  const takeBack = async (steps: readonly Step[]): Promise<void> => {
    const failed: unknown[] = []
    for (const step of [...steps].reverse()) await Promise.resolve(step()).catch((e: unknown) => failed.push(e))
    if (failed.length) throw failed[0]
  }
  const asOneStep = async <T,>(label: (result: T) => string | null, work: (also: (step: Step) => void) => Promise<T> | T): Promise<T> => {
    const outer = batch.current
    const steps: Step[] = outer ?? []
    if (!outer) batch.current = steps
    let named: string | null = 'Changed the space'
    try {
      const result = await work((step) => steps.push(step))
      named = label(result)
      return result
    } finally {
      if (!outer) {
        batch.current = null
        if (steps.length && named !== null)
          pushUndo({
            label: named,
            space: folder,
            undo: () => takeBack(steps)
          })
      }
    }
  }
  const allOrNothing = (label: string, work: () => Promise<boolean>): Promise<boolean> =>
    asOneStep(
      (isDone) => (isDone ? label : null),
      async () => {
        const steps = batch.current ?? []
        const start = steps.length
        let isDone = false
        try {
          isDone = await work()
          return isDone
        } finally {
          if (!isDone) await takeBack(steps.splice(start))
        }
      }
    )
  const latest = useLatestUndo()
  /** What the Undo button takes back: the newest change, when it was made here or offered by a toast. */
  const latestChange = latest && (latest.space === undefined || latest.space === folder) ? latest : undefined

  const setGroups = (update: (groups: SpaceGroup[]) => SpaceGroup[]): void => change({ ...known.current, groups: update(known.current.groups) })
  const changeGroup = (id: string, patch: Partial<SpaceGroup>): void => setGroups((all) => all.map((g) => (g.id === id ? { ...g, ...patch } : g)))
  const changeModule = (id: string, patch: Partial<SpaceModule>): void =>
    setGroups((all) => all.map((g) => ({ ...g, modules: g.modules.map((m) => (m.id === id ? ({ ...m, ...patch } as SpaceModule) : m)) })))
  const canFold = (collapsed: boolean): boolean => groups.some((g) => g.collapsed !== collapsed)
  const foldAll = (collapsed: boolean): void => {
    const ids = groupsToFold(known.current, collapsed)
    const withLoose = loose.length > 0 && folded.has(looseGroupKey) !== collapsed
    if (ids.length) change(foldGroups(known.current, ids, collapsed))
    if (withLoose) foldLoose(looseGroupKey, collapsed)
    pushUndo({
      label: collapsed ? 'Collapsed all groups' : 'Expanded all groups',
      space: folder,
      undo: () => {
        if (ids.length) onRevise((now) => foldGroups(now, ids, !collapsed))
        if (withLoose) updateSetting('spaceFoldedLoose', readStrings, (now) => [...now.filter((k) => k !== looseGroupKey), ...(collapsed ? [] : [looseGroupKey])])
      }
    })
  }
  const removeModule = (id: string): void => setGroups((all) => all.map((g) => ({ ...g, modules: g.modules.filter((m) => m.id !== id) })))
  const firstGroup = (of: Space = space): { space: Space; id: string } => {
    const open = firstOpenGroup(of)
    if (open) return { space: of, id: open.id }
    const group = newGroup('Things')
    return { space: { ...of, groups: [...of.groups, group] }, id: group.id }
  }
  /** Puts modules into a group before a module of it, else at its end; into the first group when it is gone. */
  const insertModules = (modules: SpaceModule[], place: { group?: string; before?: string }): void => {
    const now = known.current
    const target = place.group && now.groups.some((g) => g.id === place.group) ? { space: now, id: place.group } : firstGroup(now)
    const insert = (list: SpaceModule[]): SpaceModule[] => {
      const at = place.before ? list.findIndex((m) => m.id === place.before) : -1
      return at < 0 ? [...list, ...modules] : [...list.slice(0, at), ...modules, ...list.slice(at)]
    }
    change({ ...target.space, groups: target.space.groups.map((g) => (g.id === target.id ? { ...g, collapsed: false, modules: insert(g.modules) } : g)) })
  }
  /** Adds a module to a group (the first one by default) and lets it pop in. */
  const add = (kind: SpaceModuleKind, group?: string): void => {
    const module = newModule(kind)
    insertModules([module], { group })
    setFresh(module.id)
    setTimeout(() => setFresh((now) => (now === module.id ? null : now)), 700)
  }
  /** A module of the unsorted group, kept in a group. */
  const keep = (module: SpaceModule, group: string): void => void withinGroup([module], group, () => add(module, group))
  const moveGroup = (id: string, by: -1 | 1): void =>
    setGroups((all) => {
      const at = all.findIndex((g) => g.id === id)
      const to = at + by
      if (to < 0 || to >= all.length) return all
      const next = [...all]
      ;[next[at], next[to]] = [next[to], next[at]]
      return next
    })

  // --- moving what is in the space: drag a deck, note, file or folder onto a folder to put it there, or onto
  // another deck, note or file to put both into a new folder, as apps on a phone

  const CARRY = CARRY_TYPE
  const [over, setOver] = useState<string | null>(null)
  /** The module being carried, drawn faded where it was. */
  const [lifted, setLifted] = useState<string | null>(null)
  const carrying = (e: DragEvent): boolean => [...e.dataTransfer.types].includes(CARRY)
  const carry = (item: Carried) => ({
    draggable: true,
    onDragEnd: (): void => {
      setLifted(null)
      setActiveCarried(null)
    },
    onDragStart: (e: DragEvent<HTMLElement>): void => {
      e.stopPropagation()
      setActiveCarried(item)
      e.dataTransfer.effectAllowed = 'copyMove'
      e.dataTransfer.setData(CARRY, JSON.stringify(item))
      // the whole module, not just its body, hangs under the pointer
      const module = e.currentTarget.closest<HTMLElement>('[data-module]') ?? e.currentTarget
      const box = module.getBoundingClientRect()
      e.dataTransfer.setDragImage(module, Math.min(e.clientX - box.left, box.width), Math.min(e.clientY - box.top, box.height))
      setLifted(module.dataset.module ?? null)
      // out of the window onto the desktop or into a folder: Chromium-based views (Windows) take a download URL;
      // WebKit (macOS, Linux) does not, and "Show in folder" is the way there
      if (item.kind === 'note' || item.kind === 'file') {
        e.dataTransfer.setData('DownloadURL', `application/octet-stream:${item.path.split('/').at(-1)}:${noteFileUrl(item.path)}`)
      }
    }
  })
  const landing = (key: string, land: (item: Carried) => Promise<unknown>) => ({
    onDragOver: (e: DragEvent<HTMLElement>): void => {
      if (!carrying(e)) return
      e.preventDefault()
      e.stopPropagation()
      e.dataTransfer.dropEffect = 'move'
      if (over !== key) setOver(key)
    },
    onDragLeave: (e: DragEvent<HTMLElement>): void => {
      if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver((now) => (now === key ? null : now))
    },
    onDrop: (e: DragEvent<HTMLElement>): void => {
      if (!carrying(e)) return
      e.preventDefault()
      e.stopPropagation()
      setOver(null)
      void land(JSON.parse(e.dataTransfer.getData(CARRY)) as Carried)
    }
  })
  const moved = (): void => {
    notesChanged()
    onCardsChanged()
    setFilesVersion((v) => v + 1)
  }
  /** Moves a copied or made file or folder to the Trash again, for undo. */
  const unmade = async (take: () => Promise<void>): Promise<void> => {
    await take()
    moved()
  }
  const carriedName = (item: Carried): string =>
    item.kind === 'deck' ? (decks.find((d) => d.id === item.id)?.name ?? 'the deck') : item.kind === 'image' ? 'the picture' : nameOf(item.path)
  const isPrivatePicture = (item: Carried): boolean =>
    item.kind === 'image' && known.current.groups.some((g) => g.modules.some((m) => m.id === item.id && isOnlyForMe(m, g)))
  const mayDrop = (items: readonly Carried[], into: string): Promise<boolean> => {
    if (mount && items.some(isPrivatePicture)) return mayLeave({ name: 'the picture', from: `${privateFolderOf(mount.path)}/picture`, to: into })
    return mayLeave(leavingTogether(sharedSpaces, decks, items, into, carriedName))
  }
  const dropInto = async (item: Carried, into: string): Promise<void> => {
    const items = carriedTogether(item)
    if (!(await mayDrop(items, into))) return
    const from = items.map((one) => placeOf(decks, one))
    const say = (moved: number): void => {
      const message = moved === items.length ? crossingMessage(sharedSpaces, moved === 1 ? carriedName(item) : moved, from, into) : null
      if (message) notify(message)
    }
    if (items.length === 1) return say((await moveInto(item, into)) ? 1 : 0)
    say(
      await asOneStep(
        (moved) => (moved ? `Moved ${plural(moved, 'item')} into “${nameOf(into)}”` : null),
        async () => {
          let moved = 0
          for (const one of items) if (await moveInto(one, into)) moved++
          return moved
        }
      )
    )
  }
  /** Puts a deck, note, file or folder into a folder. */
  const moveInto = (item: Carried, into: string, staysOnPage = false): Promise<Carried | null> =>
    asOneStep(
      (done) => (done && done !== item ? `Moved “${carriedName(item)}” into “${nameOf(into)}”` : null),
      async (also): Promise<Carried | null> => {
        // what goes into a folder is shown in that folder's module from now on: its own module in the space goes
        const own = (m: SpaceModule): boolean => showsItem(m, item)
        const before = known.current
        const hadModule = !staysOnPage && into !== folder && before.groups.some((g) => g.modules.some(own))
        if (hadModule) change({ ...before, groups: before.groups.map((g) => ({ ...g, modules: g.modules.filter((m) => !own(m)) })) })
        const undo = (): void => {
          if (hadModule) change(before)
        }
        try {
          if (item.kind === 'image') {
            // a picture of the space becomes a file in the folder
            if (into === folder) return item
            const bytes = new Uint8Array(await (await fetch(mediaUrl(item.image))).arrayBuffer())
            const path = await writeBytes(into, decodeURIComponent(item.image.split('/').at(-1) ?? 'image'), bytes)
            also(() => unmade(() => removeCopies([path])))
            moved()
            return { kind: 'file', path }
          }
          if (item.kind === 'deck') {
            const from = decks.find((d) => d.id === item.id)?.folderPath ?? null
            if (from === into) {
              undo()
              return item
            }
            await window.api.moveDeckToFolder(item.id, into)
            also(async () => {
              await window.api.moveDeckToFolder(item.id, from)
              moved()
            })
            moved()
            return { ...item }
          } else {
            if (item.path === into || isWithin(into, item.path) || isPrivateFolder(sharedSpaces, item.path)) {
              undo()
              return null
            }
            if (parentPath(item.path) === into) {
              undo()
              return item
            }
            const to = await window.api.moveNote(item.path, into)
            also(async () => {
              const back = await window.api.moveNote(to, parentPath(item.path))
              onMoved(to, back)
              moved()
            })
            onMoved(item.path, to)
            known.current = relocateSpaces({ '': known.current }, item.path, to)['']
            moved()
            return { ...item, path: to }
          }
        } catch (e) {
          undo()
          notify(e instanceof Error ? e.message : String(e), 'error')
          return null
        }
      }
    )
  /**
   * Something dragged out of a folder onto the space: it moves into the space's own folder and gets a module where
   * it was dropped; one that has a module in the space already is only moved there.
   */
  const placeInSpace = async (item: Carried, place: { group?: string; before?: string }): Promise<void> => {
    const items = carriedTogether(item)
    const moduleOf = (one: Carried): SpaceModule | undefined => (place.group ? known.current.groups.flatMap((g) => g.modules).find((m) => showsItem(m, one)) : undefined)
    const arriving = items.filter((one) => !moduleOf(one))
    const home = homeOf(place.group)
    if (arriving.length && !(await mayDrop(arriving, home ? home.folder : folder))) return
    const placeOne = async (one: Carried): Promise<boolean> => {
      const existing = moduleOf(one)
      if (existing && place.group) {
        await moveWidget(existing.id, { group: place.group, before: place.before })
        return false
      }
      const here = await moveInto(one, await prepared(home), true)
      if (!here || here.kind === 'image' || !place.group) return here !== null
      const module = newModule(here.kind === 'deck' ? { kind: 'deck', deckId: here.id } : { kind: here.kind, path: here.path })
      insertModules([module], place)
      return true
    }
    if (!arriving.length && items.length === 1) return void (await placeOne(item))
    const message = home && arriving.length === items.length ? crossingMessage(sharedSpaces, items.length === 1 ? carriedName(item) : items.length, items.map((one) => placeOf(decks, one)), home.folder) : null
    const placed = await asOneStep(
      (moved) => (moved ? `Moved ${items.length === 1 ? `“${carriedName(item)}”` : plural(moved, 'item')} into the space` : null),
      async () => {
        let moved = 0
        for (const one of items) if (await placeOne(one)) moved++
        return moved
      }
    )
    if (message && placed === items.length) notify(message)
  }
  /** Puts two things into a new folder next to the one they were dropped on. */
  const combine = async (item: Carried, target: Carried, near: string): Promise<void> => {
    const where = isPrivatePicture(target) ? await prepared(privateHome) : near
    if (sameItem(item, target) || !(await mayDrop([item, target], where))) return
    await asOneStep<string | null>(
      (made) => made && `Put “${carriedName(target)}” and “${carriedName(item)}” into “${nameOf(made)}”`,
      async (also): Promise<string | null> => {
        try {
          let made: string | null = null
          for (let n = 1; made === null && n < 50; n++) {
            try {
              made = await window.api.createNoteFolder(where, n === 1 ? 'New folder' : `New folder ${n}`)
            } catch (e) {
              if (!(e instanceof Error) || !e.message.includes('already exists')) throw e
            }
          }
          if (made === null) return null
          const folderPath = made
          also(() => unmade(() => removeMadeFolder(folderPath)))
          await moveInto(target, made)
          await moveInto(item, made)
          // in the space the new folder stands where the one dropped on was; the other one is in it now
          const targetModule = space.groups.flatMap((g) => g.modules).find((m) => showsItem(m, target))
          if (targetModule) {
            const folderModule = { ...newModule({ kind: 'folder', path: made }), w: Math.max(targetModule.w, 2) }
            change({
              ...space,
              groups: space.groups.map((g) => ({
                ...g,
                modules: g.modules.flatMap((m) => (m.id === targetModule.id ? [folderModule] : showsItem(m, item) ? [] : [m]))
              }))
            })
          }
          notify(`Put both into “${made.split('/').at(-1)}”; rename it in the sidebar`)
          return made
        } catch (e) {
          notify(e instanceof Error ? e.message : String(e), 'error')
          return null
        }
      }
    )
  }
  const startFromTemplate = async (template: SpaceTemplate): Promise<void> => {
    setChoosingTemplate(false)
    const next = applyTemplate(known.current, template, loose)
    if (next === known.current) return notify(`This space already has everything from “${template.name}”`)
    await asOneStep(() => `Applied the template “${template.name}”`, () => change(next))
  }
  const privateHome = mount && { label: ONLY_FOR_ME, folder: privateFolderOf(mount.path), space: mount.path }
  const homeOf = (group: string | undefined): typeof privateHome => (isHiddenGroup(known.current.groups.find((g) => g.id === group)) ? privateHome : null)
  const prepared = (home: typeof privateHome): Promise<string> => (home ? preparePlace(home) : Promise.resolve(folder))
  const placedItem = (item: Exclude<Carried, { kind: 'image' }>): PlacedItem => (item.kind === 'deck' ? { kind: 'deck', folder: decks.find((d) => d.id === item.id)?.folderPath ?? null } : item)
  const itemOf = (m: SpaceModule): Exclude<Carried, { kind: 'image' }> | null =>
    m.kind === 'deck' ? { kind: 'deck', id: m.deckId } : m.kind === 'note' || m.kind === 'file' || m.kind === 'folder' ? { kind: m.kind, path: m.path } : null
  const isKeptItem = (item: Carried): boolean => isPrivatePath(sharedSpaces, placeOf(decks, item) ?? '')
  const isKeptContent = (m: SpaceModule): boolean => {
    const item = itemOf(m)
    return item !== null && isKeptItem(item)
  }
  const isSharedItem = (item: Carried): boolean => sharedWith(sharedSpaces, placeOf(decks, item) ?? '') !== null
  const isSharedContent = (m: SpaceModule): boolean => {
    const item = itemOf(m)
    return item !== null && isSharedItem(item)
  }
  const isMeantForMe = (m: SpaceModule, group: SpaceGroup): boolean => mount !== null && (group.private === true || m.private === true)
  const isOnlyForMe = (m: SpaceModule, group: SpaceGroup): boolean => isKeptContent(m) || (isMeantForMe(m, group) && !isSharedContent(m))
  const markModule = (id: string, isPrivate: boolean): void =>
    setGroups((all) => all.map((g) => ({ ...g, modules: g.modules.map((m) => (m.id === id && (m.private === true) !== isPrivate ? withPrivate(m, isPrivate) : m)) })))
  const markGroup = (id: string, isPrivate: boolean): void => setGroups((all) => all.map((g) => (g.id === id ? withPrivate(g, isPrivate) : g)))

  const tellChoice = (what: string, isPrivate: boolean): void => notify(isPrivate ? nowOnlyForMe(what, role !== 'read') : nowShared(what))
  const choiceLabel = (what: string, isPrivate: boolean): string => `Made “${what}” ${isPrivate ? 'only for me' : 'shared'}`
  const choosing = async (what: string, isPrivate: boolean, work: () => Promise<boolean>): Promise<void> => {
    try {
      const done = await allOrNothing(choiceLabel(what, isPrivate), work)
      if (done) tellChoice(what, isPrivate)
    } catch (e) {
      notify(e instanceof Error ? e.message : String(e), 'error')
    }
  }
  const itemsOf = (modules: readonly SpaceModule[]): Exclude<Carried, { kind: 'image' }>[] => outermost(modules.map(itemOf).filter((item) => item !== null), decks)
  const refuses = (modules: readonly SpaceModule[]): boolean => {
    const stuck = itemsOf(modules).find((item) => isSharedItem(item) && moveOf(sharedSpaces, placedItem(item)) === null)
    if (!stuck) return false
    const above = stuck.kind === 'deck' ? topDeck(decks, stuck.id) : undefined
    notify(above ? `“${carriedName(stuck)}” goes with the deck above it. Make “${above.name}” only for you first.` : `“${carriedName(stuck)}” is the shared space itself and stays shared`, 'error')
    return true
  }
  const contentsOf = (modules: readonly SpaceModule[], areKept: boolean): Exclude<Carried, { kind: 'image' }>[] =>
    itemsOf(modules).filter((item) => isKeptItem(item) === areKept && moveOf(sharedSpaces, placedItem(item)) !== null)
  const moveAll = async (items: readonly Carried[], into: string): Promise<boolean> => {
    let isDone = true
    for (const item of items) if (!(await moveInto(item, into, true))) isDone = false
    return isDone
  }
  const keepContents = async (modules: readonly SpaceModule[]): Promise<boolean> => {
    const items = contentsOf(modules, false)
    return items.length === 0 || moveAll(items, await prepared(privateHome))
  }
  const withinGroup = async (modules: readonly SpaceModule[], group: string, work: () => void): Promise<void> => {
    if (!isHiddenGroup(known.current.groups.find((g) => g.id === group))) return work()
    const shared = modules.filter((m) => !m.private && !isKeptContent(m))
    if (refuses(shared)) return
    const label = modules.length === 1 ? `Moved “${titleOf(modules[0])}”` : `Added ${plural(modules.length, 'widget')}`
    try {
      const isDone = await allOrNothing(label, () => {
        work()
        return keepContents(shared)
      })
      if (isDone && shared.length > 0) notify(nowOnlyForMe(shared.length === 1 ? titleOf(shared[0]) : shared.length, role !== 'read'))
    } catch (e) {
      notify(e instanceof Error ? e.message : String(e), 'error')
    }
  }
  const chooseForGroup = (group: SpaceGroup): void => {
    const isPrivate = !group.private
    const title = group.title || 'Untitled group'
    if (isPrivate && refuses(group.modules)) return
    void choosing(title, isPrivate, async () => {
      const kept = group.modules.filter((m) => !m.private && isKeptContent(m))
      if (isPrivate) {
        for (const m of kept) markModule(m.id, true)
        markGroup(group.id, true)
        return keepContents(group.modules)
      }
      markGroup(group.id, false)
      return moveAll(contentsOf(kept, true), folder)
    })
  }
  const placeContent = (item: Exclude<Carried, { kind: 'image' }>, m?: SpaceModule): MenuItem[] => {
    const isPrivate = !isKeptItem(item)
    const name = carriedName(item)
    return placeItems(sharedSpaces, placedItem(item), notify, (into) =>
      choosing(name, isPrivate, async () => {
        const target = mount && !isPrivate ? folder : into
        if (!(await moveInto(item, target, mount !== null || isWithin(target, folder)))) return false
        if (m?.private && !isPrivate) markModule(m.id, false)
        return true
      })
    )
  }
  const placeModule = (m: SpaceModule): MenuItem[] => {
    const group = known.current.groups.find((g) => g.modules.some((one) => one.id === m.id))
    const item = itemOf(m)
    if (isHiddenGroup(group)) return item && isSharedItem(item) ? placeContent(item, m) : []
    if (item && !(m.private && !isKeptItem(item))) {
      const items = placeContent(item, m)
      const isInSpace = sharedWith(sharedSpaces, placeOf(decks, item) ?? '')?.doc === mount?.doc
      if (items.length || isInSpace || isKeptItem(item)) return items
    }
    if (!canChoose || isLoose(m)) return []
    const isPrivate = !m.private
    return [[isPrivate ? ONLY_FOR_ME : SHARE_WITH_EVERYONE, () => void choosing(titleOf(m), isPrivate, () => Promise.resolve(markModule(m.id, isPrivate)).then(() => true))]]
  }
  const placeItem = (item: Exclude<Carried, { kind: 'image' }>): MenuItem[] => placeContent(item)
  const choiceEntries = (items: readonly MenuItem[]): ReactNode =>
    items.map(([label, choose]) => (
      <DropdownMenuItem key={label} onSelect={choose}>
        {label === ONLY_FOR_ME ? <Lock /> : <Users />} {label}
      </DropdownMenuItem>
    ))
  const groupChoice = (group: SpaceGroup): MenuItem[] =>
    canChoose ? [[group.private ? SHARE_WITH_EVERYONE : ONLY_FOR_ME, () => chooseForGroup(group)]] : []
  const context = useContextMenu()
  const rowKey = (n: ContentNode): string => (n.kind === 'deck' ? `on:d${n.deck.id}` : `in:${n.entry.path}`)
  const newMenu = (where: string): MenuItem[] => [
    ['New deck', () => setCreating({ folder: where, kind: 'deck', name: '' })],
    ['New folder', () => setCreating({ folder: where, kind: 'folder', name: '' })],
    ['New note', () => setCreating({ folder: where, kind: 'note', name: '' })]
  ]

  /** A deck, folder or note being named, to be made inside a folder of the space. */
  const [creating, setCreatingState] = useState<{ folder: string; kind: 'deck' | 'folder' | 'note'; name: string; x: number; y: number } | null>(null)
  /** Where the pointer last was when a menu opened: the name is asked for there. */
  const point = useRef({ x: 0, y: 0 })
  const notePoint = (e: { clientX: number; clientY: number }): void => {
    point.current = { x: e.clientX, y: e.clientY }
  }
  const setCreating = (next: { folder: string; kind: 'deck' | 'folder' | 'note'; name: string } | null): void =>
    setCreatingState(next && { ...next, ...point.current })
  /** Makes a deck, folder or note in `inFolder`; undoing it takes it away again while nothing was put into it. */
  const makeThing = async (kind: 'deck' | 'folder' | 'note', name: string, inFolder: string, also: (step: () => Promise<void>) => void): Promise<SpaceModuleKind> => {
    if (kind === 'deck') {
      const deck = await window.api.createDeck(name, null)
      also(() => unmade(() => removeMadeDeck(deck.id)))
      await window.api.moveDeckToFolder(deck.id, inFolder)
      onCardsChanged()
      return { kind: 'deck', deckId: deck.id }
    }
    const path = kind === 'folder' ? await window.api.createNoteFolder(inFolder, name) : await window.api.createNote(inFolder, name)
    also(() => unmade(() => (kind === 'folder' ? removeMadeFolder(path) : removeMadeNote(path))))
    notesChanged()
    return { kind, path }
  }
  const createIn = async ({ folder: inFolder, kind, name }: { folder: string; kind: 'deck' | 'folder' | 'note'; name: string }): Promise<void> => {
    if (!name.trim()) return
    await asOneStep(
      (made) => (made ? `Made the ${kind} “${name.trim()}”` : null),
      async (also) => {
        try {
          const made = await makeThing(kind, name.trim(), inFolder, also)
          if (inFolder === folder) add(made)
          setCreating(null)
          return true
        } catch (e) {
          notify(e instanceof Error ? e.message : String(e), 'error')
          return false
        }
      }
    )
  }

  /** Makes a folder, a deck or a note in the space's folder, and a module for it. */
  const make = async (kind: 'folder' | 'deck' | 'note', name: string, group?: string): Promise<void> => {
    await asOneStep(
      (made) => (made ? `Made the ${kind} “${name}”` : null),
      async (also) => {
        try {
          add(await makeThing(kind, name, await prepared(homeOf(group)), also), group)
          return true
        } catch (e) {
          notify(e instanceof Error ? e.message : String(e), 'error')
          return false
        }
      }
    )
  }

  const newNote = async (group?: string): Promise<void> => {
    const home = homeOf(group)
    const beside = home ? (findFolderNode(reachable, home.folder)?.children ?? []) : nodes
    const taken = new Set(beside.filter((n) => n.kind === 'note').map((n) => n.entry.name.toLowerCase()))
    let title = 'New note'
    for (let n = 2; taken.has(title.toLowerCase()); n++) title = `New note ${n}`
    await make('note', title, group)
  }

  /** Copies chosen files (slides, PDFs, …) into the space's folder and adds a module for each. */
  const addFiles = async (group?: string): Promise<void> => {
    try {
      const paths = await window.api.addNoteFiles(await prepared(homeOf(group)))
      if (!paths.length) return
      notesChanged()
      setFilesVersion((v) => v + 1)
      await asOneStep(
        () => (paths.length === 1 ? `Added “${nameOf(paths[0])}”` : `Added ${paths.length} files`),
        (also) => {
          also(() => unmade(() => removeCopies(paths)))
          insertModules(
            paths.map((path) => newModule({ kind: 'file', path })),
            { group }
          )
        }
      )
      setFiles((now) => [...(now ?? []), ...paths])
    } catch (e) {
      notify(e instanceof Error ? e.message : String(e), 'error')
    }
  }

  /** A button to study a deck or a folder's decks, when something is due. */
  const studyButton = (n: ContentNode, size: 'icon-xs' | 'icon-sm' = 'icon-xs'): ReactNode => {
    if (n.kind !== 'deck' && n.kind !== 'folder') return <span />
    const list = n.kind === 'deck' ? [n.deck] : decksBelow(n.children)
    const due = n.kind === 'deck' ? dueIn(n.deck.counts) : dueIn(cappedCounts(list, rooms))
    if (!due) return <span />
    const label = `Study ${n.kind === 'deck' ? n.deck.name : n.entry.name} (${due})`
    return (
      <Button
        variant="ghost"
        size={size}
        className={styles.study}
        aria-label={label}
        title={label}
        onClick={() => (n.kind === 'deck' ? onStudyDeck(n.deck.id) : onStudyFolder(n.entry.path, list.map((d) => d.id)))}
      >
        <GraduationCap />
      </Button>
    )
  }

  /** Files dragged in from the computer: written into the space's folder, each a module of the group it landed on. */
  const [dropping, setDropping] = useState(false)
  const carriesFiles = (e: DragEvent): boolean => !dragged && [...e.dataTransfer.types].includes('Files')
  /**
   * Where a drop at the pointer goes: into the folder under it, or into the group under it, before the module the
   * pointer is ahead of (left of the middle of a module in its row, or above a row), else at the group's end.
   */
  const dropPlace = (target: Element, x: number, y: number): { into?: string; group?: string; before?: string } => {
    const into = target.closest<HTMLElement>('[data-folder]')?.dataset.folder
    if (into !== undefined) return { into }
    const groupEl = target.closest<HTMLElement>('[data-group]')
    const group = groupEl?.dataset.group
    if (!groupEl || !group || group === UNSORTED) return {}
    for (const el of groupEl.querySelectorAll<HTMLElement>('[data-module]')) {
      const box = el.getBoundingClientRect()
      if (y < box.top || (y <= box.bottom && x < box.left + box.width / 2)) return { group, before: el.dataset.module }
    }
    return { group }
  }
  /** Where dropped files would go, shown while they are dragged over the space. */
  const [filesAt, setFilesAt] = useState<{ group?: string; before?: string } | null>(null)
  // whichever way a drag ends (dropped anywhere, cancelled, left the window), its marks go
  useEffect(() => {
    const clear = (event: Event): void => {
      if (event.type === 'dragend') {
        setDragged(null)
        setDrop(null)
      }
      setFilesAt(null)
      setDropping(false)
      setOver(null)
      setLifted(null)
    }
    window.addEventListener('dragend', clear, true)
    window.addEventListener('drop', clear, true)
    return () => {
      window.removeEventListener('dragend', clear, true)
      window.removeEventListener('drop', clear, true)
    }
  }, [])

  /** Writes a dropped file into a folder of the notes folder; returns its path. */
  const writeBytes = async (into: string, name: string, bytes: Uint8Array<ArrayBuffer>): Promise<string> =>
    window.api.saveNoteFile(into, name, new Blob([bytes]))
  const writer: Writer = { createFolder: (parent, name) => window.api.createNoteFolder(parent, name), saveFile: (into, name, file) => window.api.saveNoteFile(into, name, file) }
  const { copying, start: startCopy } = useCopyProgress()
  /** Says which files did not come in, after a copy. */
  const reportFailed = (failed: readonly Failed[]): void => {
    if (!failed.length) return
    const first = `${failed[0].name}: ${failed[0].error}`
    notify(failed.length === 1 ? first : `${plural(failed.length, 'file')} could not be copied, e.g. ${first}`, 'error')
  }
  /**
   * What was dropped from the computer: pictures become image modules, folders come in with all that is in them,
   * Markdown files become notes, and other files stay files, each in the space's folder and a module of the group.
   * A bar shows how far the copy is.
   */
  const dropFiles = async (
    all: { file: File | null; entry: FileSystemEntry | null }[],
    place: { group?: string; before?: string; into?: string }
  ): Promise<void> => {
    // deck files, space files and Anki packages are imported, where they were dropped; the rest is copied
    const { imports, rest: dropped } = splitImportable(all)
    if (imports.length) {
      await importDropped(imports, place.into ?? (await prepared(homeOf(place.group))), onImported, notify)
      if (!dropped.length) return
    }
    let items: Dropped[]
    try {
      items = await readDropped(dropped)
    } catch (e) {
      notify(e instanceof Error ? e.message : String(e), 'error')
      return
    }
    if (!items.length) return
    const copy = startCopy(items.length === 1 ? items[0].name : `${items.length} things`, countFiles(items))
    const failed: Failed[] = []
    try {
      // dropped on a folder: everything goes into it, pictures too, and shows there
      if (place.into !== undefined) {
        const made: string[] = []
        for (const item of items) {
          const path = await writeDropped(item, place.into, writer, copy.step, failed)
          if (path !== null) made.push(path)
        }
        reportFailed(failed)
        const added = made.length
        if (!added) return
        await asOneStep(
          () => `Put ${added === 1 ? `“${nameOf(made[0])}”` : `${added} things`} into “${nameOf(place.into!)}”`,
          (also) => also(() => unmade(() => removeCopies(made)))
        )
        setFilesVersion((v) => v + 1)
        notesChanged()
        if (!failed.length) notify(`Put ${added === 1 ? 'it' : `${added} things`} into “${nameOf(place.into)}”`)
        return
      }
      const modules: SpaceModule[] = []
      const copied: string[] = []
      const home = await prepared(homeOf(place.group))
      for (const item of items) {
        if (item.kind === 'file' && item.file.type.startsWith('image/')) {
          try {
            const image = await shrinkImage(await readImage(item.file), 2400)
            modules.push(newModule({ kind: 'image', image: await window.api.saveImage(image.name, image.data), size: 'medium' }))
          } catch (e) {
            failed.push({ name: item.name, error: e instanceof Error ? e.message : String(e) })
          }
          copy.step(1)
          continue
        }
        const path = await writeDropped(item, home, writer, copy.step, failed)
        if (path === null) continue
        copied.push(path)
        const kind = item.kind === 'folder' ? 'folder' : path.toLowerCase().endsWith('.md') ? 'note' : 'file'
        modules.push(newModule({ kind, path }))
      }
      reportFailed(failed)
      if (!modules.length) return
      setFilesVersion((v) => v + 1)
      notesChanged()
      await asOneStep(
        () => (items.length === 1 ? `Added “${items[0].name}”` : `Added ${items.length} things`),
        (also) => {
          if (copied.length) also(() => unmade(() => removeCopies(copied)))
          insertModules(modules, place)
        }
      )
      if (!failed.length) notify(modules.length === 1 ? `Added it to the space` : `Added ${modules.length} things to the space`)
    } finally {
      copy.end()
    }
  }

  useAutoSort({
    folder,
    space,
    nodes,
    files: read,
    loaded: decksLoaded && leaving.length === 0,
    autoSort: defaults.autoSort,
    isBusy: () => batch.current !== null || copying !== null || adding !== null || dragged !== null || lifted !== null,
    onRevise
  })

  const endDrag = (): void => {
    setDragged(null)
    setDrop(null)
  }

  const pointer = useRef<{ x: number; y: number } | null>(null)
  const [pasting, setPasting] = useState<{ url: string | null; files: File[]; place: { into?: string; group?: string; before?: string }; name: string; embed: boolean } | null>(null)
  const pasteAt = useRef<(e: ClipboardEvent) => void>(() => {})
  pasteAt.current = (e) => {
    const at = pointer.current
    if ((e.target as HTMLElement | null)?.closest?.('input, textarea, [contenteditable="true"], .cm-editor')) return
    const files = [...(e.clipboardData?.files ?? [])]
    const text = e.clipboardData?.getData('text/plain').trim() ?? ''
    const joinLink = files.length ? null : findJoinLink(text)
    if (joinLink) {
      e.preventDefault()
      return join(joinLink)
    }
    if (!at) return
    const url = !files.length && /^(https?:\/\/|www\.)\S+$/i.test(text) ? (webAddress(text)?.href ?? null) : null
    if (!files.length && !url) return
    e.preventDefault()
    const under = document.elementFromPoint(at.x, at.y)
    const place = under ? dropPlace(under, at.x, at.y) : {}
    setPasting({ url, files, place, name: url ? suggestedLinkName(url) : '', embed: true })
  }
  useEffect(() => {
    const onPaste = (e: ClipboardEvent): void => pasteAt.current(e)
    document.addEventListener('paste', onPaste)
    return () => document.removeEventListener('paste', onPaste)
  }, [])
  const pasteTarget = (place: { into?: string; group?: string }): string =>
    place.into !== undefined
      ? `into the folder “${nameOf(place.into)}”`
      : `into ${groups.find((g) => g.id === place.group)?.title ? `the group “${groups.find((g) => g.id === place.group)!.title}”` : 'this space'}`
  const confirmPaste = async (): Promise<void> => {
    if (!pasting) return
    const { url, files, place, embed } = pasting
    const name = pasting.name.trim() || (url ? suggestedLinkName(url) : '')
    setPasting(null)
    if (!url) return dropFiles(files.map((file) => ({ file, entry: null })), place)
    if (place.into === undefined) {
      insertModules([newModule({ kind: 'link', url, title: name, embed })], place)
      return
    }
    const into = place.into
    try {
      const path = await window.api.saveNoteFile(into, name + LINK_EXTENSION, new Blob([linkFileText(url)]))
      await asOneStep(
        () => `Put the link “${name}” into “${nameOf(into)}”`,
        (also) => also(() => unmade(() => removeCopies([path])))
      )
      setFilesVersion((v) => v + 1)
      notesChanged()
      notify(`Put the link into “${nameOf(into)}”`)
    } catch (e) {
      notify(e instanceof Error ? e.message : String(e), 'error')
    }
  }

  const moveWidget = async (id: string, place: Placement): Promise<void> => {
    const current = known.current
    const fromLoose = loose.find((m) => m.id === id)
    const kept = fromLoose && { ...fromLoose, id: newId(), collapsed: false }
    const start = kept ? { ...current, groups: current.groups.map((g) => (g.id === place.group ? { ...g, modules: [...g.modules, kept] } : g)) } : current
    const next = moveModule(start, kept?.id ?? id, place)
    if (!kept && (next === current || !changesLayout(current, next))) return
    const apply = (): void => change({ ...next, groups: next.groups.map((g) => g.id === place.group && g.collapsed ? { ...g, collapsed: false } : g) })
    const from = current.groups.find((g) => g.modules.some((m) => m.id === id))
    if (from?.id === place.group) return apply()
    const module = kept ?? from?.modules.find((m) => m.id === id)
    if (!module) return apply()
    if (isHiddenGroup(from)) {
      apply()
      const target = next.groups.find((g) => g.id === place.group)
      if (target && !isOnlyForMe(module, target)) tellChoice(titleOf(module), false)
      return
    }
    await withinGroup([module], place.group, apply)
  }

  const groupDropProps = (group: string) => ({
    onDragOverCapture: (e: DragEvent<HTMLElement>): void => {
      if (!dragged) return
      e.preventDefault()
      e.stopPropagation()
      e.dataTransfer.dropEffect = 'move'
      const place = widgetPlacement(e, group)
      if (place.before === dragged || place.after === dragged) setDrop(null)
      else if (drop?.group !== group || drop.before !== place.before || drop.after !== place.after) setDrop(place)
    },
    onDragLeave: (e: DragEvent<HTMLElement>): void => {
      if (!e.currentTarget.contains(e.relatedTarget as Node)) setDrop(null)
    },
    onDropCapture: (e: DragEvent<HTMLElement>): void => {
      if (!dragged) return
      e.preventDefault()
      e.stopPropagation()
      void moveWidget(dragged, widgetPlacement(e, group))
      endDrag()
    }
  })

  const editable = (m: SpaceModule): boolean => m.kind === 'text' || m.kind === 'image' || m.kind === 'todo' || m.kind === 'link'
  const widgetMenu = (m: SpaceModule, group: SpaceGroup, modules: SpaceModule[], list: boolean) => {
    const index = modules.indexOf(m)
    const previous = modules[index - 1]
    const next = modules[index + 1]
    return (
      <>
        {editable(m) && editingModule !== m.id && (
          <>
            <DropdownMenuItem onSelect={() => setEditingModule(m.id)}>
              <Pencil /> {m.kind === 'text' ? 'Edit text' : m.kind === 'image' ? 'Change picture' : m.kind === 'link' ? 'Edit link' : 'Rename list'}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        )}
        {m.kind === 'stats' && (
          <>
            <DropdownMenuItem disabled={allDecks.every((d) => d.total === d.progress.new)} onSelect={() => setForgetting({ decks: allDecks, what: name })}>
              <RotateCcw /> Forget & relearn…
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuLabel>{list ? 'Show as tiles, this one at' : 'Width'}</DropdownMenuLabel>
        {[1, 2, 3, 4].filter((w) => !list || w !== m.w).map((w) => (
          <DropdownMenuItem key={w} onSelect={() => changeModule(m.id, { w })}>
            {w * 25}% {w === m.w && <Check />}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={!previous} onSelect={() => void moveWidget(m.id, { group: group.id, before: previous.id })}>
          <ArrowUp /> Move earlier
        </DropdownMenuItem>
        <DropdownMenuItem disabled={!next} onSelect={() => void moveWidget(m.id, { group: group.id, after: next.id })}>
          <ArrowDown /> Move later
        </DropdownMenuItem>
        {space.groups.filter((g) => g.id !== group.id).map((g) => (
          <DropdownMenuItem key={g.id} onSelect={() => void moveWidget(m.id, { group: g.id })}>
            Move to {g.title || 'Untitled group'}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        {choiceEntries(placeModule(m))}
        <DropdownMenuItem variant="destructive" onSelect={() => setTrashing({ kind: 'module', id: m.id, title: titleOf(m) })}>
          <Trash2 /> Remove widget
        </DropdownMenuItem>
      </>
    )
  }

  /** What a module of a deck, note, file or folder can do with things dragged around the space. */
  const moduleMoves = (m: SpaceModule) => {
    const classes = (key: string): string => [over === key ? styles.over : '', lifted === m.id ? styles.lifted : ''].join(' ')
    if (m.kind === 'deck') {
      const where = decks.find((d) => d.id === m.deckId)?.folderPath ?? folder
      return { className: classes(`on:d${m.deckId}`), ...carry({ kind: 'deck', id: m.deckId }), ...landing(`on:d${m.deckId}`, (item) => combine(item, { kind: 'deck', id: m.deckId }, where)) }
    }
    if (m.kind === 'note' || m.kind === 'file') {
      const target: Carried = { kind: m.kind, path: m.path }
      return { className: classes(`on:${m.path}`), ...carry(target), ...landing(`on:${m.path}`, (item) => combine(item, target, parentPath(m.path))) }
    }
    // a folder module takes what is dropped on it, header too
    if (m.kind === 'folder') return { className: classes(`in:${m.path}`), ...carry({ kind: 'folder', path: m.path }), ...landing(`in:${m.path}`, (item) => dropInto(item, m.path)) }
    // a picture of the space: carried, or dropped on, it becomes a file in the folder it goes into
    if (m.kind === 'image' && m.image) {
      const picture: Carried = { kind: 'image', id: m.id, image: m.image }
      return { className: classes(`on:${m.id}`), ...carry(picture), ...landing(`on:${m.id}`, (item) => combine(item, picture, folder)) }
    }
    return { className: '' }
  }

  /** The right-click menu of a module, its heading too: what it is about can be opened, and deleted or taken out. */
  const moduleMenu = (m: SpaceModule): MenuItem[] => {
    const takeOut: MenuItem = [`Remove “${titleOf(m)}” from the space…`, () => setTrashing({ kind: 'module', id: m.id, title: titleOf(m) }), true]
    switch (m.kind) {
      case 'note':
        return [['Open', () => onOpenNote(m.path)], ['Show in folder', () => void window.api.revealNote(m.path)], ['Save a copy…', () => saveCopy(m.path)], ...placeModule(m), trashItem(m.path, 'note')]
      case 'file':
        return fileMenu(m.path, placeModule(m))
      case 'folder':
        return [['Open', () => onOpenFolder(m.path)], ...folderMenu(m.path, placeModule(m))]
      case 'deck': {
        const deck = decks.find((d) => d.id === m.deckId)
        return deck
          ? [
              ['Open', () => onOpenDeck(deck.id)],
              ['Study', () => onStudy(deck.id)],
              ['Export deck file (.bsdeck)…', () => onExportDeck(deck)],
              ...placeModule(m),
              ['Remove from the space', () => removeModule(m.id)],
              ['Delete deck…', () => onDeleteDeck(deck), true]
            ]
          : [...placeModule(m), takeOut]
      }
      default:
        return [...placeModule(m), takeOut]
    }
  }

  /** The folders folded open inside folder modules. */
  // kept in the settings, so a space opens as it was left
  const [openFolderList, setOpenFolders] = useSetting('spaceOpenFolders', (stored: unknown): string[] =>
    Array.isArray(stored) ? stored.filter((p): p is string => typeof p === 'string') : []
  )
  const openFolders = new Set(openFolderList)
  const toggleFolder = (path: string): void => setOpenFolders((now) => (now.includes(path) ? now.filter((p) => p !== path) : [...now, path]))
  /** The decks, folders, notes and files of a folder in a folder module; folders fold open in place. */
  const folderList = (list: readonly ContentNode[], inPath: string): ReactNode => (
    <>
              {list.filter((n) => n.kind === 'deck' || !isLeaving(n.entry.path)).map((n) =>
                n.kind === 'pdf' || n.kind === 'file' ? null : n.kind === 'note' ? (
                  <li key={n.entry.path}>
                    <div
                      className={`${styles.folderRow} ${over === `on:${n.entry.path}` ? styles.over : ''}`}
                      {...carry({ kind: 'note', path: n.entry.path })}
                      onContextMenu={(e) => context.show(e, [['Open', () => onOpenNote(n.entry.path)], ...placeItem({ kind: 'note', path: n.entry.path }), trashItem(n.entry.path, 'note')])}
                      {...landing(`on:${n.entry.path}`, (item) => combine(item, { kind: 'note', path: n.entry.path }, inPath))}
                    >
                      <span />
                      <Button variant="ghost" size="sm" className={styles.folderDeck} title={placePath(sharedSpaces, n.entry.path)} onClick={() => onOpenNote(n.entry.path)}>
                        <FileText /> <span>{n.entry.name}</span>
                      </Button>
                      {isKeptItem({ kind: 'note', path: n.entry.path }) && <PrivateMark />}
                      {sharedSpaces.length > 0 && <WorkerMark path={n.entry.path} />}
                    </div>
                  </li>
                ) : (
                  <li key={n.kind === 'deck' ? `d${n.deck.id}` : n.entry.path}>
                    <div
                      className={`${styles.folderRow} ${over === rowKey(n) ? styles.over : ''}`}
                      data-folder={n.kind === 'folder' ? n.entry.path : undefined}
                      {...carry(n.kind === 'deck' ? { kind: 'deck', id: n.deck.id } : { kind: 'folder', path: n.entry.path })}
                      onContextMenu={(e) => {
                        notePoint(e)
                        context.show(
                          e,
                          n.kind === 'deck'
                            ? [
                                ['Open', () => onOpenDeck(n.deck.id)],
                                ['Study', () => onStudy(n.deck.id)],
                                ['Export deck file (.bsdeck)…', () => onExportDeck(n.deck)],
                                ...placeItem({ kind: 'deck', id: n.deck.id }),
                                ['Delete deck…', () => onDeleteDeck(n.deck), true]
                              ]
                            : folderMenu(n.entry.path)
                        )
                      }}
                      {...(n.kind === 'deck'
                        ? landing(rowKey(n), (item) => combine(item, { kind: 'deck', id: n.deck.id }, inPath))
                        : landing(rowKey(n), (item) => dropInto(item, n.entry.path)))}
                    >
                    {n.kind === 'deck' ? (
                      <DeckToggle deck={n.deck} open={openDecks.isOpen(n.deck.id)} onToggle={() => openDecks.toggle(n.deck.id)} />
                    ) : spaceFolders?.has(n.entry.path) ? (
                      <span />
                    ) : (
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        aria-expanded={openFolders.has(n.entry.path)}
                        aria-label={openFolders.has(n.entry.path) ? `Fold ${n.entry.name}` : `Unfold ${n.entry.name}`}
                        onClick={() => toggleFolder(n.entry.path)}
                      >
                        <ChevronRight className={openFolders.has(n.entry.path) ? styles.open : ''} />
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      size="sm"
                      className={styles.folderDeck}
                      title={n.kind === 'deck' ? n.deck.name : placePath(sharedSpaces, n.entry.path)}
                      onClick={() => (n.kind === 'deck' ? onOpenDeck(n.deck.id) : spaceFolders?.has(n.entry.path) ? onOpenFolder(n.entry.path) : toggleFolder(n.entry.path))}
                    >
                      {n.kind === 'deck' ? <Layers /> : spaceFolders?.has(n.entry.path) ? <SpaceIcon path={n.entry.path} /> : <Folder />}
                      <span>{n.kind === 'deck' ? n.deck.name : n.entry.name}</span>
                    </Button>
                    {isKeptItem(n.kind === 'deck' ? { kind: 'deck', id: n.deck.id } : { kind: 'folder', path: n.entry.path }) && <PrivateMark />}
                    {sharedSpaces.length > 0 && n.kind === 'deck' && <WorkerMark deckId={n.deck.id} />}
                    {studyButton(n)}
                    </div>
                    {n.kind === 'deck' && openDecks.isOpen(n.deck.id) && (
                      <DeckCards deck={n.deck} decks={decks} version={version} notify={notify} onChanged={onCardsChanged} />
                    )}
                    {n.kind === 'folder' && !spaceFolders?.has(n.entry.path) && openFolders.has(n.entry.path) && <ul className={`${styles.folderDecks} ${styles.nested}`}>{folderList(n.children, n.entry.path)}</ul>}
                  </li>
                )
              )}
              {files
                .filter((path) => parentPath(path) === inPath && !isLeaving(path))
                .map((path) => (
                  <li key={path}>
                    <div
                      className={`${styles.folderRow} ${over === `on:${path}` ? styles.over : ''}`}
                      {...carry({ kind: 'file', path })}
                      {...landing(`on:${path}`, (item) => combine(item, { kind: 'file', path }, inPath))}
                      onContextMenu={(e) => {
                        notePoint(e)
                        context.show(e, fileMenu(path))
                      }}
                    >
                      <span />
                      <Button
                        variant="ghost"
                        size="sm"
                        className={styles.folderDeck}
                        title={isPdfPath(path) && onOpenPdf ? `${nameOf(path)}: click to open PDF` : `${nameOf(path)}: double-click to open`}
                        onClick={() => (isLinkFile(path) ? openLinkFile(path) : isPicture(path) ? setViewing(path) : isPdfPath(path) && onOpenPdf ? onOpenPdf(path) : undefined)}
                        onDoubleClick={() => (isLinkFile(path) ? undefined : isPdfPath(path) && onOpenPdf ? onOpenPdf(path) : opener.open(path))}
                      >
                        {isLinkFile(path) ? <Link2 className={styles.rowFileIcon} /> : <FileIcon path={path} className={styles.rowFileIcon} />}{' '}
                        <span>{isLinkFile(path) ? nameOf(path).replace(/\.url$/i, '') : path.split('/').at(-1)}</span>
                      </Button>
                      {isKeptItem({ kind: 'file', path }) && <PrivateMark />}
                      {sharedSpaces.length > 0 && <WorkerMark path={path} />}
                    </div>
                  </li>
                ))}
    </>
  )

  /** Moves a note, file or folder to the Trash and takes its modules out of the space; decks in it stay. */
  /**
   * Moves a note, file or folder to the Trash and takes its modules out of the space, as one step of the undo
   * history: undo puts it back out of the Trash with its decks and modules where the system said where it went
   * (macOS and Linux), and on Windows stops there, saying that it is in the Trash, rather than take back something older.
   */
  const trash = async (path: string): Promise<void> => {
    if (!mayRemove(path)) return
    setLeaving((now) => [...now, path])
    const name = path.split('/').at(-1) ?? path
    const decksInside = decks.flatMap((d) => (typeof d.folderPath === 'string' && isWithin(d.folderPath, path) ? [{ id: d.id, folder: d.folderPath }] : []))
    try {
      await asOneStep(
        () => `Moved “${name}” to the Trash`,
        async (also) => {
          const token = await window.api.deleteNote(path)
          also(async () => {
            if (typeof token !== 'number') throw new Error(`“${name}” is in the Trash: put it back from there`)
            onRevise((space) => rememberShown(space, now))
            await window.api.restoreNote(token)
            for (const deck of decksInside) await window.api.moveDeckToFolder(deck.id, deck.folder)
            setLeaving((now) => now.filter((gone) => gone !== path))
            moved()
          })
          const now = known.current
          change({ ...now, groups: now.groups.map((g) => ({ ...g, modules: g.modules.filter((m) => !('path' in m) || !isWithin(m.path, path)) })) })
          onMoved(path, null)
          moved()
          notify(`Moved “${name}” to the Trash`)
        }
      )
    } catch (e) {
      setLeaving((now) => now.filter((gone) => gone !== path))
      notify(e instanceof Error ? e.message : String(e), 'error')
    }
  }
  const trashItem = (path: string, kind: 'note' | 'file' | 'folder'): MenuItem => [`Delete ${kind}…`, () => setTrashing({ path, kind }), true]

  /** A picture file shown large, by its path. */
  const [viewing, setViewing] = useState<string | null>(null)
  const isPicture = (path: string): boolean => /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i.test(path)

  const opener = useOpener((message) => notify(message, 'error'))
  /** A file or folder whose "Open with" menu was asked for from a right-click menu, where the pointer was. */
  const [openingWith, setOpeningWith] = useState<{ path: string; folder: boolean; x: number; y: number } | null>(null)
  const openWithItem = (path: string, folder: boolean): MenuItem => ['Open with…', () => setOpeningWith({ path, folder, ...point.current })]
  /** Copies a file or folder out of the app, into a folder the user picks. */
  const saveCopy = (path: string): void =>
    void window.api.saveNoteCopy(path).then(
      (saved) => saved && notify(`Saved a copy of “${nameOf(path)}” in “${saved.split(/[/\\]/).at(-2) ?? ''}”${withoutPrivate(sharedSpaces, path)}`),
      (e: unknown) => notify(e instanceof Error ? e.message : String(e), 'error')
    )
  const openFile = (path: string): void => (isLinkFile(path) ? openLinkFile(path) : isPdfPath(path) && onOpenPdf ? onOpenPdf(path) : opener.open(path))
  const fileMenu = (path: string, choice = placeItem({ kind: 'file', path })): MenuItem[] => [
    ['Open', () => openFile(path)],
    openWithItem(path, false),
    ['Show in folder', () => void window.api.revealNote(path)],
    ['Save a copy…', () => saveCopy(path)],
    ...choice,
    trashItem(path, 'file')
  ]
  const exportFolder = (path: string): void =>
    void window.api.exportFolder(path).then(
      (done) => done && notify(`Exported “${nameOf(path)}” (${plural(done.decks, 'deck')}, ${plural(done.notes, 'note')}, ${plural(done.files, 'file')})${withoutPrivate(sharedSpaces, path)}`),
      (e: unknown) => notify(e instanceof Error ? e.message : String(e), 'error')
    )
  const importInto = (path: string): void =>
    void window.api.importIntoFolder(path).then(
      (result) => result && onImported(result),
      (e: unknown) => notify(e instanceof Error ? e.message : String(e), 'error')
    )
  const folderMenu = (path: string, choice = placeItem({ kind: 'folder', path })): MenuItem[] => [openWithItem(path, true), ['Import deck file, space or Anki package…', () => importInto(path)], [`Export ${spaceFolders?.has(path) ? 'space' : 'folder'} (.bsspace)…`, () => exportFolder(path)], ['Save a copy…', () => saveCopy(path)], ...newMenu(path), ...choice, trashItem(path, 'folder')]

  const nameOf = (path: string): string => placeName(sharedSpaces, path) ?? path.split('/').at(-1)?.replace(/\.md$/, '') ?? path
  const [calendarEvents] = useSetting(CALENDAR_SETTING, readCalendarEvents)
  const titleOf = (m: SpaceModule): string => {
    switch (m.kind) {
      case 'deck':
        return decks.find((d) => d.id === m.deckId)?.name ?? 'Deck'
      case 'folder':
      case 'note':
      case 'file':
        return nameOf(m.path)
      case 'text':
        return 'Text'
      case 'image':
        return 'Image'
      case 'todo':
        return m.title || 'To-do list'
      case 'link':
        return m.title || 'Link'
      case 'stats':
        return 'Statistics'
      case 'tiles':
        return 'Numbers'
      case 'counts':
        return 'Today'
      case 'progress':
        return 'Progress'
      case 'study':
        return 'Study'
      case 'forget':
        return 'Forget & relearn'
      case 'heatmap':
        return 'Activity'
      case 'bookmarks':
        return 'Bookmarked cards'
      case 'calendar':
        return 'Calendar'
      case 'exam':
        return shownExam(m, folder, calendarEvents, toLocalDate(new Date()))?.event.title || m.title || 'Exam'
      case 'plugin':
        return pluginBlocks.find((b) => b.pluginId === m.pluginId && b.id === m.blockId)?.title ?? 'Plug-in widget'
    }
  }

  const isLoose = (m: SpaceModule): boolean => m.id.startsWith(`${UNSORTED}:`)

  const body = (m: SpaceModule, group: SpaceGroup, list: boolean): ReactNode => {
    switch (m.kind) {
      case 'deck': {
        const deck = decks.find((d) => d.id === m.deckId)
        return deck ? (
          <DeckTile
            deck={deck}
            decks={decks}
            onOpen={onOpenDeck}
            onStudy={onStudy}
            onContextMenu={(e) =>
              context.show(e, [
                ['Open', () => onOpenDeck(deck.id)],
                ['Study', () => onStudy(deck.id)],
                ['Export deck file (.bsdeck)…', () => onExportDeck(deck)],
                ...placeModule(m),
                ['Remove from the space', () => removeModule(m.id)],
                ['Delete deck…', () => onDeleteDeck(deck), true]
              ])
            }
          />
        ) : (
          null
        )
      }
      case 'folder': {
        const here = m.path
        const inner = findFolderNode(reachable, here)
        if (!inner) return null
        const isSpace = spaceFolders?.has(here) === true
        return (
          <div
            className={`${styles.folder} ${over === `in:${here}` ? styles.over : ''}`}
            data-folder={here}
            {...landing(`in:${here}`, (item) => dropInto(item, here))}
            onContextMenu={(e) => {
              notePoint(e)
              context.show(e, folderMenu(here, placeModule(m)))
            }}
          >
            {isSpace && <SpaceLink node={inner} onOpen={onOpenFolder} />}
            {!isSpace && !isLoose(m) && (
              <div className={styles.folderTitle}>
                <button type="button" className={styles.folderName} title={`Open the page of ${inner.entry.name}`} onClick={() => onOpenFolder(here)}>
                  <Folder />
                  <span>{inner.entry.name}</span>
                </button>
                <span className={styles.folderActions}>
                  {studyButton(inner, 'icon-sm')}
                  <MenuButton
                    align="end"
                    trigger={
                      <Button variant="ghost" size="icon-sm" aria-label={`New in ${inner.entry.name}`} title="New deck, folder or note in it" onPointerDown={notePoint}>
                        <Plus />
                      </Button>
                    }
                    // the name is asked for in a popover, which keeps the focus
                    onCloseAutoFocus={(e) => e.preventDefault()}
                  >
                    <DropdownMenuItem onSelect={() => setCreating({ folder: here, kind: 'deck', name: '' })}>
                      <Layers /> New deck
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => setCreating({ folder: here, kind: 'folder', name: '' })}>
                      <Folder /> New folder
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => setCreating({ folder: here, kind: 'note', name: '' })}>
                      <FileText /> New note
                    </DropdownMenuItem>
                  </MenuButton>
                  <OpenWithMenu path={here} folder opener={opener}>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Open ${inner.entry.name} with`}
                      title={`Open in ${opener.chosen(here, true)?.name ?? FILE_MANAGER} or another app`}
                    >
                      <ExternalLink />
                    </Button>
                  </OpenWithMenu>
                </span>
              </div>
            )}
            {!isSpace && <ul className={styles.folderDecks}>{folderList(inner.children, m.path)}</ul>}
          </div>
        )
      }
      case 'file':
        if (isLinkFile(m.path) && files.includes(m.path)) return <LinkFileBlock path={m.path} title={nameOf(m.path).replace(/\.url$/i, '')} />
        return files.includes(m.path) ? (
          <div
            className={styles.file}
            role="button"
            tabIndex={0}
            title={isPdfPath(m.path) && onOpenPdf ? `${m.path.split('/').at(-1)}: click to open PDF` : `${m.path.split('/').at(-1)}: double-click to open`}
            onClick={() => (isPicture(m.path) ? setViewing(m.path) : isPdfPath(m.path) && onOpenPdf ? onOpenPdf(m.path) : undefined)}
            onDoubleClick={() => openFile(m.path)}
            onKeyDown={(e) => e.key === 'Enter' && openFile(m.path)}
            onContextMenu={(e) => {
              notePoint(e)
              context.show(e, fileMenu(m.path, placeModule(m)))
            }}
          >
            <FileIcon path={m.path} className={styles.fileIcon} />
            <span className={styles.fileName}>{m.path.split('/').at(-1)}</span>
          </div>
        ) : null
      case 'note':
        return (
          <div
            className={styles.note}
            role="button"
            tabIndex={0}
            onClick={() => onOpenNote(m.path)}
            onKeyDown={(e) => e.key === 'Enter' && onOpenNote(m.path)}
            onContextMenu={(e) => context.show(e, [['Open', () => onOpenNote(m.path)], ...placeModule(m), trashItem(m.path, 'note')])}
          >
            <NotePreview path={m.path} excerpt={list} />
          </div>
        )
      case 'text':
        return editingModule === m.id ? (
          <FieldInput label="Text" value={m.html} onChange={(html) => changeModule(m.id, { html })} notify={notify} autoFocus />
        ) : (
          <div className="block-text">
            <CardHtml content={m.html} side="back" />
          </div>
        )
      case 'image':
        return <ImageBlock image={m.image} size={m.size} editing={editingModule === m.id} notify={notify} onChange={(patch) => changeModule(m.id, patch)} />
      case 'link':
        return <LinkBlock url={m.url} title={m.title} embed={m.embed} editing={editingModule === m.id} onChange={(patch) => changeModule(m.id, patch)} />
      case 'todo':
        return <TodoList module={m} editing={editingModule === m.id} playful={defaults.playful} onChange={(patch) => changeModule(m.id, patch)} />
      case 'stats':
        return (
          <>
            <FolderStats nodes={nodes} celebrate={defaults.playful} bare />
            <PluginStatsBlocks deckIds={allDecks.map((d) => d.id)} version={version} notify={notify} />
          </>
        )
      case 'tiles':
        return <StatTiles nodes={nodes} />
      case 'counts':
        return <StatCounts nodes={nodes} celebrate={defaults.playful} />
      case 'progress':
        return <StatBar nodes={nodes} />
      case 'study':
      case 'forget': {
        const list = decksOfGroup(group, nodes, decks)
        const due = dueIn(cappedCounts(list, rooms))
        const started = list.reduce((n, d) => n + d.total - d.progress.new, 0)
        return m.kind === 'study' ? (
          <Button disabled={due === 0} onClick={() => onStudyAll(list.map((d) => d.id))} title={`Study the cards due in the decks of ${group.title || 'this group'}`}>
            <GraduationCap /> {due ? `Study (${due})` : list.length ? 'Nothing due' : 'No decks in this group'}
          </Button>
        ) : (
          <Button variant="outline" disabled={started === 0} onClick={() => setForgetting({ decks: list, what: group.title || 'this group' })} title={`Make all cards of the decks of ${group.title || 'this group'} new again`}>
            <RotateCcw /> Forget & relearn…
          </Button>
        )
      }
      case 'calendar':
        return <SpaceCalendar space={folder} notify={notify} />
      case 'exam':
        return <SpaceExam module={m} space={folder} look={{ color: space.color, playful: defaults.playful }} decks={allDecks} allDecks={decks} version={version} notify={notify} onChange={(patch) => changeModule(m.id, patch)} onLimitsChanged={onCardsChanged} onDeleteDeck={onDeleteDeck} />
      case 'bookmarks':
        return <BookmarkedCards decks={allDecks.map((d) => d.id)} allDecks={decks} version={version} notify={notify} onChanged={onCardsChanged} />
      case 'heatmap':
        return <Heatmap deckId={allDecks.map((d) => d.id)} version={version} notify={notify} />
      case 'plugin':
        return pluginBlocks.some((b) => b.pluginId === m.pluginId && b.id === m.blockId) ? (
          <PluginBlock
            pluginId={m.pluginId}
            blockId={m.blockId}
            deck={null}
            version={version}
            deckIds={allDecks.map((d) => d.id)}
            groupDeckIds={decksOfGroup(group, nodes, allDecks).map((d) => d.id)}
          />
        ) : (
          <p className="muted small">Its plug-in is off. The widget comes back when it is on.</p>
        )
    }
  }

  const empty = !nodes.length && read?.length === 0 && groups.every((g) => g.modules.every((m) => m.kind === 'stats'))
  const showGroups = !empty || !onlyStarterGroup(groups)
  const starter = empty && (
    <section className={styles.starter}>
      <h2>Add your first study material</h2>
      <p>Drop files here or choose what to add.</p>
      <div>
        <Button onClick={(event) => {
          const box = event.currentTarget.getBoundingClientRect()
          setCreatingState({ folder, kind: 'deck', name: '', x: box.left, y: box.bottom })
        }}>
          <Layers /> New deck
        </Button>
        <Button variant="outline" onClick={() => void newNote()}><FileText /> New note</Button>
        <Button variant="outline" onClick={() => void addFiles()}><Paperclip /> Add files</Button>
      </div>
      {(!space.groups.length || onlyStarterGroup(space.groups)) && (
        <>
          <p>Or start from a template.</p>
          <SpaceTemplateCards onChoose={(template) => void startFromTemplate(template)} />
        </>
      )}
    </section>
  )
  const toolbar = (
    <div className={styles.toolbar}>
      <Button size="sm" variant="outline" onClick={() => openAdd()}><LayoutGrid /> Add widget</Button>
      <Button
        size="sm"
        variant="ghost"
        disabled={!latestChange}
        title={latestChange ? `Undo: ${latestChange.label} (${acceleratorLabel(undoShortcut, isMac)})` : 'Nothing to undo'}
        onClick={() => void undoLatest(notify)}
      >
        <Undo2 /> Undo
      </Button>

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="icon-sm" variant="ghost" aria-label="More space actions"><Ellipsis /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => setSettings(true)}><Settings2 /> Space settings</DropdownMenuItem>
          <ShareSpaceItem path={folder} />
          <DropdownMenuItem onSelect={() => setGroups((all) => [...all, newGroup('New group')])}><Plus /> New group</DropdownMenuItem>
          <DropdownMenuItem disabled={read === null} onSelect={() => setChoosingTemplate(true)}><LayoutTemplate /> Apply a template…</DropdownMenuItem>
          {showGroups && canFold(true) && <DropdownMenuItem onSelect={() => foldAll(true)}><ChevronsDownUp /> Collapse all</DropdownMenuItem>}
          {showGroups && canFold(false) && <DropdownMenuItem onSelect={() => foldAll(false)}><ChevronsUpDown /> Expand all</DropdownMenuItem>}
          <DropdownMenuItem onSelect={() => importInto(folder)}><Import /> Import</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => exportFolder(folder)}><Upload /> Export</DropdownMenuItem>
          {cards > 1 && (
            <DropdownMenuItem onSelect={() => onGraph(allDecks.map((d) => d.id))}><Network /> Graph</DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )

  return (
    <SharedMenuProvider>
    <div
      className={[styles.space, defaults.playful ? styles.playful : '', dropping ? styles.dropping : ''].join(' ')}
      data-takes-drops
      onPointerMove={(e) => {
        pointer.current = { x: e.clientX, y: e.clientY }
      }}
      onPointerLeave={() => {
        pointer.current = null
      }}
      onContextMenu={(e) => {
        if ((e.target as HTMLElement).closest('input, textarea, [contenteditable]')) return
        notePoint(e)
        context.show(e, newMenu(folder))
      }}
      onDragOver={(e) => {
        const files = carriesFiles(e)
        if (!files && !carrying(e)) return
        e.preventDefault()
        e.dataTransfer.dropEffect = files ? 'copy' : 'move'
        if (files) setDropping(true)
        const place = dropPlace(e.target as HTMLElement, e.clientX, e.clientY)
        const next = place.into !== undefined || !place.group ? null : { group: place.group, before: place.before }
        if (next?.group !== filesAt?.group || next?.before !== filesAt?.before) setFilesAt(next)
      }}
      onDragLeave={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node)) return
        setDropping(false)
        setFilesAt(null)
      }}
      onDrop={(e) => {
        if (carrying(e)) {
          e.preventDefault()
          setFilesAt(null)
          const place = dropPlace(e.target as HTMLElement, e.clientX, e.clientY)
          if (place.into === undefined) void placeInSpace(JSON.parse(e.dataTransfer.getData(CARRY)) as Carried, place)
          return
        }
        if (!carriesFiles(e)) return
        e.preventDefault()
        setDropping(false)
        setFilesAt(null)
        const place = dropPlace(e.target as HTMLElement, e.clientX, e.clientY)
        // the entries can only be read while the drop is handled
        const dropped = [...e.dataTransfer.items]
          .filter((item) => item.kind === 'file')
          .map((item) => ({ file: item.getAsFile(), entry: item.webkitGetAsEntry() }))
        void dropFiles(dropped.length ? dropped : [...e.dataTransfer.files].map((file) => ({ file, entry: null })), place)
      }}
    >
      {dropping && <p className={styles.dropHint}>Drop to put it into this space</p>}
      {copying && <CopyProgress copying={copying} />}
      {context.menu}
      <header className={styles.hero}>
        <div className={styles.identity}>
          <Button variant="ghost" className={styles.badge} aria-label="Change the icon and look" title="Change the icon and look" onClick={() => setSettings(true)}>
            <NamedIcon name={space.icon} />
          </Button>
          <div className="dash-title">
            <div className={styles.heading}>
              <h1>{name}</h1>
              <Button
                size="xs"
                variant="outline"
                aria-pressed={favorite}
                className={favorite ? styles.starred : ''}
                title={favorite ? 'Unstar this space' : 'Keep at the top of the sidebar and on Home'}
                onClick={() => onFavorite(!favorite)}
              >
                <Star /> {favorite ? 'Starred' : 'Star'}
              </Button>
              <SpaceMembers path={folder} />
            </div>
            <p className="muted">{summary}</p>
          </div>
        </div>
        <div className={styles.actions} role="toolbar" aria-label={`Space of ${name}`}>
          {allDecks.length > 0 && cards === 0 && (
            <Button onClick={() => onAddCards(allDecks[0].id)}>
              <Plus /> Add cards
            </Button>
          )}
          {cards > 0 && (
            <Button disabled={!due} onClick={() => onStudyAll(allDecks.map((d) => d.id))}>
              {due ? <><Play /> Study {plural(due, 'card')}</> : <><Check /> All caught up</>}
            </Button>
          )}
          <SpaceContinue folder={folder} nodes={nodes} onOpenDeck={onOpenDeck} onOpenNote={onOpenNote} onOpenPdf={onOpenPdf} />
          {allDecks.length > 0 && (
            <Button variant="outline" onClick={onLimits}>
              <SlidersHorizontal /> Daily limits
            </Button>
          )}
          {!empty && (
            <Button variant="outline" onClick={onSearch} title="Search the cards, notes and PDFs of this space">
              <Search /> Search
            </Button>
          )}
          {!empty && groups.length > 0 && toolbar}
        </div>
      </header>
      {(empty || groups.length === 0) && toolbar}
      {starter}
      {!empty && groups.every((g) => !g.modules.some(present)) && <p className={styles.empty}>Choose “Add widget” to get started.</p>}

      {showGroups && groups.map((group, index) => {
        const stored = group.id !== UNSORTED
        const modules = group.modules.filter(present)
        const list = stored && index > 0 && modules.length > 0 && (
          modules.every((m) => m.kind === 'deck' && m.w === 1) ||
          modules.every((m) => (m.kind === 'note' && m.w === 2) || (m.kind === 'file' && m.w === 1))
        )
        return (
          <Collapsible
            key={group.id}
            open={!group.collapsed}
            onOpenChange={(open) => (stored ? changeGroup(group.id, { collapsed: !open }) : foldLoose(looseGroupKey, !open))}
            className={`${styles.group} ${list ? styles.list : ''}`}
            data-group={group.id}
            data-target={drop?.group === group.id || undefined}
            {...(stored ? groupDropProps(group.id) : {})}
          >
            <div
              className={styles.groupHead}
              onContextMenu={(e) => {
                if (!stored) return
                notePoint(e)
                context.show(e, [
                  ['Add to this group…', () => openAdd(group.id)],
                  ['Rename', () => setRenaming(group.id)],
                  ...groupChoice(group),
                  [`Delete the group “${group.title || 'Untitled group'}”…`, () => setTrashing({ kind: 'group', id: group.id, title: group.title || 'Untitled group' }), true]
                ])
              }}
            >
              <CollapsibleTrigger asChild>
                <Button variant="ghost" size="icon-sm" aria-label={group.collapsed ? `Expand ${group.title}` : `Collapse ${group.title}`}>
                  <ChevronRight className={group.collapsed ? '' : styles.open} />
                </Button>
              </CollapsibleTrigger>
              {renaming === group.id ? (
                <Input
                  autoFocus
                  onBlur={() => setRenaming(null)}
                  onKeyDown={(e) => (e.key === 'Enter' || e.key === 'Escape') && setRenaming(null)}
                  className={styles.groupTitle}
                  placeholder="Group name"
                  value={group.title}
                  aria-label="Group heading"
                  onChange={(e) => changeGroup(group.id, { title: e.target.value })}
                  // a file or a module dragged over the heading is not typed into it
                  onDrop={(e) => e.preventDefault()}
                />
              ) : (
                <h2 className={styles.groupName} onDoubleClick={() => stored && setRenaming(group.id)}>{group.title || 'Untitled group'}</h2>
              )}
              {isHiddenGroup(group) && <PrivateMark />}
              <span className={styles.count}>{plural(modules.length, list && modules[0].kind === 'deck' ? 'deck' : 'item')}</span>
              <span className={styles.spacer} />
              {stored && (
                <span className={styles.groupTools}>
                  <Button variant="ghost" size="icon-sm" title="Add widget to this group" aria-label={`Add to ${group.title}`} onClick={() => openAdd(group.id)}>
                    <Plus />
                  </Button>
                  <MenuButton
                    align="end"
                    trigger={
                      <Button variant="ghost" size="icon-sm" aria-label={`Options for the group ${group.title}`}>
                        <Ellipsis />
                      </Button>
                    }
                    onCloseAutoFocus={(e) => {
                      if (renameAfterMenu.current !== group.id) return
                      e.preventDefault()
                      renameAfterMenu.current = null
                      setRenaming(group.id)
                    }}
                  >
                    <DropdownMenuItem onSelect={() => (renameAfterMenu.current = group.id)}><Pencil /> Rename</DropdownMenuItem>
                    <DropdownMenuItem disabled={index === 0} onSelect={() => moveGroup(group.id, -1)}><ArrowUp /> Move up</DropdownMenuItem>
                    <DropdownMenuItem disabled={index === space.groups.length - 1} onSelect={() => moveGroup(group.id, 1)}><ArrowDown /> Move down</DropdownMenuItem>
                    <DropdownMenuSeparator />
                    {choiceEntries(groupChoice(group))}
                    <DropdownMenuItem variant="destructive" onSelect={() => setTrashing({ kind: 'group', id: group.id, title: group.title })}>
                      <Trash2 /> Delete group
                    </DropdownMenuItem>
                  </MenuButton>
                </span>
              )}
            </div>
            <CollapsibleContent>
              <div className={`dash-grid ${styles.grid}`}>
                {modules.length === 0 && stored && <p className={styles.dropHere}>Empty group. Drag a widget here, or add one with +.</p>}
                {modules.map((m) => {
                  const block: Block = { id: m.id, kind: 'text', w: m.w, collapsed: false, hidden: false }
                  const sortInto = !stored && (
                    <MenuButton
                      align="end"
                      trigger={
                        <Button variant="outline" size="xs" draggable={false}>
                          Sort into…
                        </Button>
                      }
                    >
                      {space.groups.map((g) => (
                        <DropdownMenuItem key={g.id} onSelect={() => keep(m, g.id)}>
                          {g.title || 'Untitled group'}
                        </DropdownMenuItem>
                      ))}
                      <DropdownMenuItem onSelect={() => keep(m, firstGroup().id)}>{space.groups.length ? 'The first group' : 'A new group'}</DropdownMenuItem>
                    </MenuButton>
                  )
                  return (
                    <div
                      key={m.id}
                      data-module={m.id}
                      data-kind={m.kind}
                      {...moduleMoves(m)}
                      className={[styles.module, styles[`w${m.w}`], fresh === m.id ? styles.fresh : '', moduleMoves(m).className].join(' ')}
                      onContextMenu={(e) => {
                        notePoint(e)
                        context.show(e, stored ? moduleMenu(m) : moduleMenu(m).filter(([label]) => !label.startsWith('Remove')))
                      }}
                    >
                      <DashboardBlock
                        block={block}
                        title={titleOf(m)}
                        extra={
                          m.kind === 'stats' ? (
                            <span className="muted small">{counts.new} new · {counts.learning} learning · {plural(counts.review, 'review')}</span>
                          ) : sortInto
                        }
                        headless={stored && (m.kind === 'text' || m.kind === 'folder')}
                        bare={stored && (m.kind === 'image' || m.kind === 'deck' || m.kind === 'file' || m.kind === 'study' || m.kind === 'forget')}
                        dragging={dragged === m.id}
                        drop={
                          drop?.after === m.id ? 'after' : drop?.before === m.id ? 'before'
                            : filesAt?.group === group.id && filesAt.before === m.id
                              ? 'before'
                              : filesAt?.group === group.id && !filesAt.before && m.id === modules.at(-1)?.id
                                ? 'after'
                                : null
                        }
                        foldable={false}
                        onChange={(patch) => stored && changeModule(m.id, patch as Partial<SpaceModule>)}
                        onDragStart={() => setDragged(m.id)}
                        onDragEnd={endDrag}
                        menu={
                          stored ? widgetMenu(m, group, modules, list) : (
                            <>
                              <DropdownMenuLabel>Sort into</DropdownMenuLabel>
                              {space.groups.map((g) => (
                                <DropdownMenuItem key={g.id} onSelect={() => keep(m, g.id)}>{g.title || 'Untitled group'}</DropdownMenuItem>
                              ))}
                              <DropdownMenuItem onSelect={() => keep(m, firstGroup().id)}>{space.groups.length ? 'The first group' : 'A new group'}</DropdownMenuItem>
                            </>
                          )
                        }
                      >
                        {body(m, group, list)}
                        {editingModule === m.id && (
                          <Button size="sm" className="block-done" onClick={() => setEditingModule(null)}>
                            <Check /> Done
                          </Button>
                        )}
                      </DashboardBlock>
                      {isOnlyForMe(m, group) ? <PrivateMark corner /> : isMeantForMe(m, group) && <SharedMark corner />}
                      {sharedSpaces.length > 0 && m.kind === 'deck' && <WorkerMark corner deckId={m.deckId} />}
                      {sharedSpaces.length > 0 && (m.kind === 'note' || m.kind === 'file') && <WorkerMark corner path={m.path} />}
                      {stored && !list && <SpaceResizer title={titleOf(m)} width={m.w} onResize={(w) => changeModule(m.id, { w })} />}
                    </div>
                  )
                })}
              </div>
            </CollapsibleContent>
          </Collapsible>
        )
      })}

      {openingWith && (
        <OpenWithMenu path={openingWith.path} folder={openingWith.folder} opener={opener} open onOpenChange={(open) => !open && setOpeningWith(null)}>
          <span className={styles.anchor} style={{ left: openingWith.x, top: openingWith.y }} />
        </OpenWithMenu>
      )}

      <ImageViewer src={viewing ? noteFileUrl(viewing) : null} title={viewing?.split('/').at(-1) ?? ''} onClose={() => setViewing(null)} />

      <Popover open={creating !== null} onOpenChange={(open) => !open && setCreating(null)}>
        <PopoverAnchor asChild>
          <span className={styles.anchor} style={{ left: creating?.x ?? 0, top: creating?.y ?? 0 }} />
        </PopoverAnchor>
        <PopoverContent side="bottom" align="start">
          {creating && (
            <form
              className={styles.namePop}
              onSubmit={(e) => {
                e.preventDefault()
                void createIn(creating)
              }}
            >
              <span className="small">
                New {creating.kind} in “{nameOf(creating.folder)}”
              </span>
              <Input
                autoFocus
                value={creating.name}
                placeholder={`Name of the ${creating.kind}`}
                aria-label={`Name of the new ${creating.kind}`}
                onChange={(e) => setCreatingState({ ...creating, name: e.target.value })}
              />
              <Button type="submit" size="sm" disabled={!creating.name.trim()}>
                Create
              </Button>
            </form>
          )}
        </PopoverContent>
      </Popover>

      {choosingTemplate && <SpaceTemplateDialog onChoose={(template) => void startFromTemplate(template)} onClose={() => setChoosingTemplate(false)} />}

      {adding && (
        <SpaceAddDialog
          spaceName={name}
          groups={space.groups}
          group={adding.group}
          fromSpace={loose.map((m) => ({
            key: m.id,
            icon: m.kind === 'deck' ? Layers : m.kind === 'folder' ? Folder : m.kind === 'note' ? FileText : Paperclip,
            title: titleOf(m),
            description: m.kind === 'deck' ? 'A deck of this space' : m.kind === 'folder' ? 'A folder of this space' : m.kind === 'note' ? 'A note of this space' : 'A file of this space',
            add: m
          }))}
          plugins={pluginBlocks.map((b) => ({
            key: `${b.pluginId}/${b.id}`,
            icon: Puzzle,
            title: b.title,
            description: 'A widget of a plug-in',
            add: { kind: 'plugin', pluginId: b.pluginId, blockId: b.id }
          }))}
          onGroup={(group) => setAdding({ group })}
          onCreate={(kind, title) => {
            setAdding(null)
            if (kind === 'folder' || kind === 'deck') void make(kind, title, adding.group)
            else if (kind === 'note') void newNote(adding.group)
            else void addFiles(adding.group)
          }}
          onAdd={(widgets) => {
            setAdding(null)
            const modules = widgets.map(newModule)
            void withinGroup(modules, adding.group, () => insertModules(modules, adding))
            const link = modules.find((m) => m.kind === 'link')
            if (link) setEditingModule(link.id)
          }}
          onClose={() => setAdding(null)}
        />
      )}

      <Dialog open={pasting !== null} onOpenChange={(open) => !open && setPasting(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {pasting?.url ? 'Add this link?' : pasting?.files.length === 1 ? `Add “${pasting.files[0].name}”?` : `Add ${plural(pasting?.files.length ?? 0, 'file')}?`}
            </DialogTitle>
            <DialogDescription>
              {pasting &&
                (pasting.url
                  ? `${pasting.url} goes ${pasteTarget(pasting.place)}${pasting.place.into !== undefined ? ' as a link file' : ''}.`
                  : `It is copied ${pasteTarget(pasting.place)}.`)}
            </DialogDescription>
          </DialogHeader>
          {pasting?.url && (
            <div className={styles.pasteForm}>
              <Input
                value={pasting.name}
                aria-label="Name"
                placeholder="Name"
                onChange={(e) => setPasting({ ...pasting, name: e.target.value })}
                onKeyDown={(e) => e.key === 'Enter' && void confirmPaste()}
              />
              {pasting.place.into === undefined && (
                <label className={linkStyles.toggle}>
                  <Switch checked={pasting.embed} onCheckedChange={(embed) => setPasting({ ...pasting, embed })} />
                  Show it in the space
                </label>
              )}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setPasting(null)}>
              Cancel
            </Button>
            <Button autoFocus={!pasting?.url} onClick={() => void confirmPaste()}>
              Add
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={trashing !== null} onOpenChange={(open) => !open && setTrashing(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {trashing?.kind === 'group'
                ? `Delete the group “${trashing.title}”?`
                : trashing?.kind === 'module'
                ? `Remove “${trashing.title}” from the space?`
                : `Delete the ${trashing?.kind ?? 'file'} “${trashing && 'path' in trashing ? (placeName(sharedSpaces, trashing.path) ?? trashing.path.split('/').at(-1)) : ''}”?`}
            </DialogTitle>
            <DialogDescription>
              {trashing?.kind === 'group'
                ? 'The group and its texts, pictures and lists go; its decks, notes, files and folders stay in the space, under “New in this space”.'
                : trashing?.kind === 'module'
                ? 'It is taken out of this space; what it shows stays where it is.'
                : trashing?.kind === 'folder'
                  ? 'The folder goes to the Trash with its notes and files. Its decks stay, with their cards, at the top of the sidebar.'
                  : `The ${trashing?.kind ?? 'file'} goes to the Trash, where you can get it back.`}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setTrashing(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                if (trashing?.kind === 'group') setGroups((all) => all.filter((g) => g.id !== trashing.id))
                else if (trashing?.kind === 'module') removeModule(trashing.id)
                else if (trashing && 'path' in trashing) void trash(trashing.path)
                setTrashing(null)
              }}
            >
              {trashing?.kind === 'module' ? 'Remove' : 'Delete'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={forgetting !== null} onOpenChange={(open) => !open && setForgetting(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Forget & relearn “{forgetting?.what}”?</DialogTitle>
            <DialogDescription>
              All {forgetting?.decks.reduce((n, d) => n + d.total, 0)} cards of its {forgetting?.decks.length} decks start again as new cards. Their review history stays; you can undo this right after.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setForgetting(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                const decksToForget = forgetting?.decks ?? []
                setForgetting(null)
                setSettings(false)
                onForgetAll(decksToForget)
              }}
            >
              Forget & relearn
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <SpaceSettingsDialog
        open={settings}
        path={folder}
        name={name}
        space={space}
        defaults={defaults}
        cards={cards}
        due={due}
        favorite={favorite}
        notify={notify}
        onChange={change}
        onFavorite={onFavorite}
        onStudy={() => onStudyAll(allDecks.map((d) => d.id))}
        onGraph={() => onGraph(allDecks.map((d) => d.id))}
        onForget={() => setForgetting({ decks: allDecks, what: name })}
        onUnspace={onUnspace}
        onDelete={onDelete}
        onSyncSettings={onSyncSettings}
        onShowSharedDeck={onShowSharedDeck}
        onClose={() => setSettings(false)}
      />
    </div>
    </SharedMenuProvider>
  )
}
