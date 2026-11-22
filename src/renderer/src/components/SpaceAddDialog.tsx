import { BarChart3, CalendarDays, FileText, Folder, Image, Layers, ListTodo, Paperclip, Puzzle, Type, X, type LucideIcon } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import type { SpaceGroup, SpaceModuleKind } from '../../../shared/spaces'
import styles from '../css/SpaceAddDialog.module.css'
import { Button } from './shadcn/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from './shadcn/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './shadcn/select'

/** Something to add, as a tile: what it adds, or what it does (a new note, files to choose). */
export interface SpaceElement {
  key: string
  icon: LucideIcon
  title: string
  description: string
  add: SpaceModuleKind | 'note' | 'files'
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
    { key: 'note', icon: FileText, title: 'New note', description: 'A Markdown note in the space’s folder.', add: 'note' }
  ],
  modules: [
    { key: 'text', icon: Type, title: 'Text', description: 'Formatted text, as on a dashboard.', add: { kind: 'text', html: '' } },
    { key: 'image', icon: Image, title: 'Image', description: 'A picture, small, medium or large.', add: { kind: 'image', image: null, size: 'medium' } },
    { key: 'todo', icon: ListTodo, title: 'To-do list', description: 'Things to do for this subject, ticked off one by one.', add: { kind: 'todo', title: '', items: [] } },
    { key: 'stats', icon: BarChart3, title: 'Statistics', description: 'Cards, what is due and how much is known, for all decks here.', add: { kind: 'stats' } },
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
  onAdd: (element: SpaceElement) => void
  onClose: () => void
}) {
  const [category, setCategory] = useState<Category>('material')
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
            {elements[category].length === 0 ? (
              <p className="muted">{empty[category]}</p>
            ) : (
              <div className={styles.tiles}>
                {elements[category].map((element) => (
                  <Button key={element.key} variant="outline" className={styles.tile} onClick={() => onAdd(element)}>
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
