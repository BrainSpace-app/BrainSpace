import { BarChart3, Bookmark, CalendarClock, CalendarDays, FileText, Folder, GraduationCap, Gauge, Hash, Image, Layers, ListTodo, Paperclip, Puzzle, RotateCcw, Type, X, type LucideIcon } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import type { SpaceGroup, SpaceModuleKind } from '../../../shared/spaces'
import styles from '../css/SpaceAddDialog.module.css'
import { Button } from './shadcn/button'
import { Input } from './shadcn/input'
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
}

const CATEGORIES = [
  { id: 'material', label: 'Learning material', icon: Paperclip },
  { id: 'folder', label: 'From this space', icon: Folder },
  { id: 'modules', label: 'Modules', icon: Layers },
  { id: 'plugins', label: 'Plug-ins', icon: Puzzle }
] as const
type Category = (typeof CATEGORIES)[number]['id']

/** The modules every space can have, by category. */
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
    { key: 'todo', icon: ListTodo, title: 'To-do list', description: 'Things to do for this subject, ticked off one by one.', add: { kind: 'todo', title: '', items: [] } },
    { key: 'stats', icon: BarChart3, title: 'Statistics', description: 'Cards, what is due and how much is known, for all decks here.', add: { kind: 'stats' } },
    { key: 'tiles', icon: Hash, title: 'Numbers', description: 'The four tiles on their own: decks, cards, due today, known.', add: { kind: 'tiles' } },
    { key: 'counts', icon: Gauge, title: 'Today', description: 'How many cards are new, learning and due, on their own.', add: { kind: 'counts' } },
    { key: 'progress', icon: BarChart3, title: 'Progress', description: 'The bar of new, learning, young and mature cards, on its own.', add: { kind: 'progress' } },
    { key: 'study', icon: GraduationCap, title: 'Study button', description: 'A button that studies the decks of its group together.', add: { kind: 'study' } },
    { key: 'forget', icon: RotateCcw, title: 'Forget button', description: 'A button that makes the cards of the decks of its group new again, after asking.', add: { kind: 'forget' } },
    { key: 'bookmarks', icon: Bookmark, title: 'Bookmarked cards', description: 'The cards you bookmarked in the decks here, to go through again.', add: { kind: 'bookmarks' } },
    { key: 'calendar', icon: CalendarClock, title: 'Calendar', description: 'The lectures, exams, deadlines and study blocks of this subject, with a countdown to its next exam.', add: { kind: 'calendar' } },
    { key: 'heatmap', icon: CalendarDays, title: 'Activity', description: 'The days you studied, as a calendar.', add: { kind: 'heatmap' } }
  ]
}

/**
 * The overlay for adding to a space, like the settings: categories on the left, the elements as tiles on the right,
 * and the group they go into on top.
 */
export function SpaceAddDialog({
  open,
  groups,
  group,
  fromSpace,
  plugins,
  onGroup,
  onAdd,
  onClose
}: {
  open: boolean
  groups: SpaceGroup[]
  /** The group new elements go into. */
  group: string
  /** The decks, folders, notes and files of the space that are in no group yet. */
  fromSpace: SpaceElement[]
  plugins: SpaceElement[]
  onGroup: (group: string) => void
  /** `name`: what a new folder or deck is called. */
  onAdd: (element: SpaceElement, name?: string) => void
  onClose: () => void
}) {
  const [category, setCategory] = useState<Category>('material')
  /** A folder or deck being named before it is made. */
  const [naming, setNaming] = useState<SpaceElement | null>(null)
  const [name, setName] = useState('')
  const elements: Record<Category, SpaceElement[]> = { ...BUILT_IN, folder: fromSpace, plugins }
  const empty: Record<Category, ReactNode> = {
    material: null,
    modules: null,
    folder: 'Everything in this space’s folder is in a group already.',
    plugins: 'No plug-in adds blocks. Plug-ins are managed in Settings › Plug-ins.'
  }
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className={styles.dialog}>
        <header className={styles.header}>
          <div>
            <DialogTitle className={styles.title}>Add to the space</DialogTitle>
            <DialogDescription className="muted small">Choose what to add. It goes into the group below; drag it elsewhere in the edit mode.</DialogDescription>
          </div>
          <DialogClose asChild>
            <Button variant="ghost" size="icon-sm" aria-label="Close">
              <X />
            </Button>
          </DialogClose>
        </header>
        <div className={styles.layout}>
          <nav className={styles.nav} aria-label="Kinds">
            {CATEGORIES.map(({ id, label, icon: Icon }) => (
              <Button key={id} variant="ghost" className={category === id ? styles.active : styles.navItem} aria-pressed={category === id} onClick={() => setCategory(id)}>
                <Icon /> {label}
                {elements[id].length > 0 && id !== 'material' && id !== 'modules' && <span className={styles.count}>{elements[id].length}</span>}
              </Button>
            ))}
          </nav>
          <div className={styles.body}>
            {groups.length > 0 && (
              <label className={styles.target}>
                <span className="muted small">Add to the group</span>
                <Select value={group} onValueChange={onGroup}>
                  <SelectTrigger className={styles.select}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {groups.map((g) => (
                      <SelectItem key={g.id} value={g.id}>
                        {g.title || 'Untitled group'}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </label>
            )}
            {naming && (
              <form
                className={styles.naming}
                onSubmit={(e) => {
                  e.preventDefault()
                  if (!name.trim()) return
                  onAdd(naming, name.trim())
                  setNaming(null)
                }}
              >
                <Input autoFocus value={name} placeholder={naming.add === 'deck' ? 'Name of the deck' : 'Name of the folder'} aria-label={naming.title} onChange={(e) => setName(e.target.value)} />
                <Button type="submit" disabled={!name.trim()}>
                  Create
                </Button>
                <Button type="button" variant="ghost" onClick={() => setNaming(null)}>
                  Cancel
                </Button>
              </form>
            )}
            {elements[category].length === 0 ? (
              <p className="muted">{empty[category]}</p>
            ) : (
              <div className={styles.tiles}>
                {elements[category].map((element) => (
                  <Button
                    key={element.key}
                    variant="outline"
                    className={styles.tile}
                    onClick={() => {
                      if (element.add === 'folder' || element.add === 'deck') {
                        setNaming(element)
                        setName('')
                      } else onAdd(element)
                    }}
                  >
                    <element.icon className={styles.tileIcon} />
                    <span className={styles.tileTitle}>{element.title}</span>
                    <span className={styles.tileText}>{element.description}</span>
                  </Button>
                ))}
              </div>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
