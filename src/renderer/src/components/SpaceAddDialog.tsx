import { BarChart3, Bookmark, Link2, CalendarClock, CalendarDays, FileText, Folder, GraduationCap, Gauge, Hourglass, Hash, Image, Layers, ListTodo, Paperclip, Check, LayoutGrid, Plus, Search, RotateCcw, Type, X, type LucideIcon } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import type { SpaceGroup, SpaceModuleKind } from '../../../shared/spaces'
import { usePlugins } from '../plugins/info'
import { plural } from '../util'
import styles from '../css/SpaceAddDialog.module.css'
import { Button } from './shadcn/button'
import { Input } from './shadcn/input'
import { HoverCard, HoverCardContent, HoverCardTrigger } from './shadcn/hover-card'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from './shadcn/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './shadcn/select'

/** Something to add, as a tile: what it adds, or what it does (a new note, files to choose). */
export interface SpaceElement {
  key: string
  icon: LucideIcon
  title: string
  description: string
  /** A module to add, or something to make first: a note, files, or (after asking its name) a folder or a deck. */
  add: SpaceModuleKind | 'note' | 'files' | 'folder' | 'deck'
  preview?: string
}

export const BUILT_IN: Record<'material' | 'modules', SpaceElement[]> = {
  material: [
    { key: 'files', icon: Paperclip, title: 'Slides and files', description: 'Lecture slides, PDFs, sheets: copied into the space’s folder.', add: 'files' },
    { key: 'note', icon: FileText, title: 'New note', description: 'A Markdown note in the space’s folder.', add: 'note' },
    { key: 'folder', icon: Folder, title: 'New folder', description: 'A folder in the space, for decks, notes and files that belong together.', add: 'folder' },
    { key: 'deck', icon: Layers, title: 'New deck', description: 'An empty deck in the space, to add cards to.', add: 'deck' }
  ],
  modules: [
    { key: 'text', icon: Type, title: 'Text', description: 'Formatted text, as on a dashboard.', add: { kind: 'text', html: '' } },
    { key: 'image', icon: Image, title: 'Image', description: 'A picture, small, medium or large.', add: { kind: 'image', image: null, size: 'medium' } },
    { key: 'link', icon: Link2, title: 'Link or video', description: 'A YouTube or Vimeo video, an article or any web page, shown here or as a link.', add: { kind: 'link', url: '', title: '', embed: true } },
    { key: 'todo', icon: ListTodo, title: 'To-do list', description: 'Things to do for this subject, ticked off one by one.', add: { kind: 'todo', title: '', items: [] } },
    { key: 'stats', icon: BarChart3, title: 'Statistics', description: 'Cards, what is due and how much is well known, for all decks here.', add: { kind: 'stats' } },
    { key: 'tiles', icon: Hash, title: 'Numbers', description: 'The four tiles on their own: decks, cards, due today, well known.', add: { kind: 'tiles' } },
    { key: 'counts', icon: Gauge, title: 'Today', description: 'The new cards, learning cards and reviews left today, on their own.', add: { kind: 'counts' } },
    { key: 'progress', icon: BarChart3, title: 'Progress', description: 'The bar of new, learning, familiar and well known cards, on its own.', add: { kind: 'progress' } },
    { key: 'study', icon: GraduationCap, title: 'Study button', description: 'A button that studies the decks of its group together.', add: { kind: 'study' } },
    { key: 'forget', icon: RotateCcw, title: 'Forget button', description: 'A button that makes the cards of the decks of its group new again, after asking.', add: { kind: 'forget' } },
    { key: 'bookmarks', icon: Bookmark, title: 'Bookmarked cards', description: 'The cards you bookmarked in the decks here, to go through again.', add: { kind: 'bookmarks' } },
    { key: 'calendar', icon: CalendarClock, title: 'Calendar', description: 'The lectures, exams, deadlines and study blocks of this subject, with a countdown to its next exam.', add: { kind: 'calendar' } },
    { key: 'exam', icon: Hourglass, title: 'Exam countdown', description: 'The days until an exam, and how many new cards a day it takes to start them all before it.', add: { kind: 'exam', title: '', date: null } },
    { key: 'heatmap', icon: CalendarDays, title: 'Activity', description: 'The days you studied, as a calendar.', add: { kind: 'heatmap' } }
  ]
}

const categories = ['All widgets', 'Study & cards', 'Notes & files', 'Insights', 'From this space', 'Plug-ins'] as const
type Category = (typeof categories)[number]

function categoryOf(element: SpaceElement): Category {
  const { add } = element
  if (typeof add === 'string') return add === 'deck' ? 'Study & cards' : 'Notes & files'
  switch (add.kind) {
    case 'study':
    case 'forget':
    case 'bookmarks':
    case 'exam':
      return 'Study & cards'
    case 'text':
    case 'image':
    case 'link':
    case 'todo':
      return 'Notes & files'
    case 'plugin':
      return 'Plug-ins'
    case 'deck':
    case 'folder':
    case 'note':
    case 'file':
      return 'From this space'
    default:
      return 'Insights'
  }
}

function WidgetPreview({ element, image, children }: { element: SpaceElement; image: string; children: ReactNode }) {
  const [failed, setFailed] = useState(false)
  return (
    <HoverCard openDelay={300} closeDelay={100}>
      <HoverCardTrigger asChild>{children}</HoverCardTrigger>
      {!failed && (
        <HoverCardContent side="right" collisionPadding={12} className={styles.preview}>
          <img src={image} alt={`Preview of ${element.title}`} onError={() => setFailed(true)} />
        </HoverCardContent>
      )}
    </HoverCard>
  )
}

export function SpaceAddDialog({
  spaceName,
  groups,
  group,
  fromSpace,
  plugins,
  onGroup,
  onCreate,
  onAdd,
  onClose
}: {
  spaceName: string
  groups: SpaceGroup[]
  group: string
  fromSpace: SpaceElement[]
  plugins: SpaceElement[]
  onGroup: (group: string) => void
  onCreate: (kind: 'note' | 'files' | 'folder' | 'deck', name: string) => void
  onAdd: (widgets: SpaceModuleKind[]) => void
  onClose: () => void
}) {
  const plugIns = usePlugins()
  const pluginOf = ({ add }: SpaceElement): { name: string; icon: string | null } | null =>
    typeof add !== 'string' && add.kind === 'plugin' ? (plugIns.find((p) => p.id === add.pluginId) ?? { name: add.pluginId, icon: null }) : null
  const [category, setCategory] = useState<Category>('All widgets')
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<string[]>([])
  const [naming, setNaming] = useState<'deck' | 'folder' | null>(null)
  const [name, setName] = useState('')
  const elements = [...BUILT_IN.modules, ...fromSpace, ...plugins, ...BUILT_IN.material]
  const current = groups.flatMap((g) => g.modules)
  const selection = selected.flatMap((key) => {
    const element = elements.find((item) => item.key === key)
    if (!element || typeof element.add === 'string') return []
    return [{ key, title: element.title, add: element.add }]
  })
  const toggle = (key: string) => setSelected((keys) => keys.includes(key) ? keys.filter((item) => item !== key) : [...keys, key])
  const search = query.trim().toLowerCase()
  const visible = elements.filter((element) =>
    (category === 'All widgets' || categoryOf(element) === category) &&
    `${element.title} ${element.description} ${pluginOf(element)?.name ?? ''}`.toLowerCase().includes(search)
  )
  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className={styles.dialog}>
        <header className={styles.header}>
          <span className={styles.icon}><LayoutGrid /></span>
          <div>
            <DialogTitle className={styles.title}>Add widget to {spaceName}</DialogTitle>
            <DialogDescription className="muted small">Choose cards, statistics or learning materials for your space.</DialogDescription>
          </div>
          <DialogClose asChild>
            <Button variant="outline" size="icon-sm" aria-label="Close"><X /></Button>
          </DialogClose>
        </header>
        {naming ? (
          <form
            className={styles.controls}
            onSubmit={(event) => {
              event.preventDefault()
              if (name.trim()) onCreate(naming, name.trim())
            }}
          >
            <Input autoFocus value={name} placeholder={`Name of the ${naming}`} aria-label={`New ${naming}`} onChange={(e) => setName(e.target.value)} />
            <Button type="submit" disabled={!name.trim()}>Create</Button>
            <Button type="button" variant="ghost" onClick={() => setNaming(null)}>Cancel</Button>
          </form>
        ) : (
          <>
            <div className={styles.controls}>
              <label className={styles.search}>
                <Search size={16} />
                <Input type="search" value={query} placeholder="Search widgets…" aria-label="Search widgets" onChange={(event) => setQuery(event.target.value)} />
              </label>
              {groups.length > 1 && (
                <Select value={group} onValueChange={onGroup}>
                  <SelectTrigger aria-label="Add to group" className={styles.select}><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {groups.map((g) => <SelectItem key={g.id} value={g.id}>{g.title || 'Untitled group'}</SelectItem>)}
                  </SelectContent>
                </Select>
              )}
              <nav className={styles.nav} aria-label="Categories">
                {categories.map((label) => (label === 'All widgets' || elements.some((el) => categoryOf(el) === label)) && (
                  <Button key={label} size="sm" variant={label === category ? 'default' : 'outline'} aria-pressed={label === category} onClick={() => setCategory(label)}>
                    {label}
                  </Button>
                ))}
              </nav>
            </div>
            {selection.length > 0 && (
              <div role="group" aria-label="Selected widgets" className={styles.selection}>
                {selection.map(({ key, title }) => (
                  <Button key={key} variant="outline" size="xs" aria-label={`Deselect ${title}`} onClick={() => toggle(key)}>
                    <span>{title}</span> <X />
                  </Button>
                ))}
              </div>
            )}
            <div className={styles.tiles}>
              {!visible.length && <p className="muted">No matching widgets.</p>}
              {visible.map((element) => {
                const { key, add } = element
                const plugin = pluginOf(element)
                const chosen = selected.includes(key)
                const create = typeof add === 'string'
                const existing = !create && categoryOf(element) !== 'From this space' && current.some((m) =>
                  m.kind === add.kind && (m.kind !== 'plugin' || (add.kind === 'plugin' && add.pluginId === m.pluginId && add.blockId === m.blockId))
                )
                const tile = (
                  <Button
                    key={key}
                    variant="outline"
                    className={styles.tile}
                    aria-pressed={create ? undefined : chosen}
                    disabled={create && selection.length > 0}
                    onClick={() => {
                      if (add === 'folder' || add === 'deck') {
                        setNaming(add)
                        setName('')
                      } else if (typeof add === 'string') onCreate(add, '')
                      else toggle(key)
                    }}
                  >
                    <span className={styles.icon}>
                      {plugin?.icon ? <img src={plugin.icon} alt="" /> : <element.icon />}
                    </span>
                    <span className={styles.label}>
                      <strong>{element.title}</strong>
                      <small>{plugin ? `Plug-in: ${plugin.name}` : categoryOf(element)}</small>
                    </span>
                    <span className={styles.pill}>
                      {chosen ? <><Check /> Selected</> : <><Plus /> {existing ? 'Add another' : create ? 'Create' : 'Add'}</>}
                    </span>
                    <span className={styles.description}>
                      {create && selection.length ? 'Add or deselect the selected widgets first.' : element.description}
                    </span>
                  </Button>
                )
                return element.preview ? <WidgetPreview key={key} element={element} image={element.preview}>{tile}</WidgetPreview> : tile
              })}
            </div>
            <footer className={styles.footer}>
              <span className="muted small" aria-live="polite">{plural(selection.length, 'widget')} selected</span>
              <DialogClose asChild><Button variant="outline">Cancel</Button></DialogClose>
              <Button disabled={!selection.length} onClick={() => onAdd(selection.map((item) => item.add))}><Plus /> Add {selection.length ? plural(selection.length, 'widget') : 'widgets'}</Button>
            </footer>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
