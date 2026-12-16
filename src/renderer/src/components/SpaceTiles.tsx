import { ArrowRight, Star } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import type { DeckInfo } from '../../../shared/api'
import { contentTree, countContent, findFolderNode, folderStats } from '../../../shared/folders'
import { noteName, type NoteEntry } from '../../../shared/notes'
import { onNotesChanged } from '../noteSession'
import { plural } from '../util'
import styles from '../css/SpaceTiles.module.css'
import type { Space } from '../../../shared/spaces'
import { useFolderRooms } from '../folderRooms'
import { Button } from './shadcn/button'
import { Card, CardFooter, CardHeader, CardTitle } from './shadcn/card'
import { SpaceIcon } from './SpaceIcon'

/** The notes folder's tree, read again when notes change. */
export function useNoteTree(): NoteEntry[] | null {
  const [notes, setNotes] = useState<NoteEntry[] | null>(null)
  const reload = useCallback(() => void window.api.noteTree().then(setNotes, () => setNotes([])), [])
  useEffect(() => {
    reload()
    return onNotesChanged(reload)
  }, [reload])
  return notes
}

/** Spaces as tiles: name, what is in them, today's counts, and a star to keep one among the favorites. */
export function SpaceTiles({
  paths,
  spaces,
  decks,
  favorites,
  onOpen,
  onFavorite
}: {
  paths: readonly string[]
  spaces?: Record<string, Space>
  decks: DeckInfo[]
  favorites: readonly string[]
  onOpen: (path: string) => void
  onFavorite: (path: string, favorite: boolean) => void
}) {
  const rooms = useFolderRooms()
  const notes = useNoteTree()
  const tree = notes ? contentTree(decks, notes) : []
  return (
    <div className={styles.tiles}>
      {paths.map((path) => {
        const folder = findFolderNode(tree, path)
        const counts = folder ? countContent(folder.children) : null
        const queues = folder && folderStats(folder.children, rooms).counts
        const due = queues && queues.new + queues.learning + queues.review
        const favorite = favorites.includes(path)
        const parts = path.split('/')
        const name = noteName(parts.pop() ?? path)
        const widgets = spaces?.[path].groups.reduce((sum, group) => sum + group.modules.length, 0)
        const summary = [
          counts?.decks && plural(counts.decks, 'deck'),
          counts?.notes && plural(counts.notes, 'note'),
          counts?.pdfs && plural(counts.pdfs, 'PDF'),
          counts?.files && plural(counts.files, 'file'),
          counts?.folders && plural(counts.folders, 'folder'),
          widgets && plural(widgets, 'widget')
        ].filter(Boolean).join(' · ')
        return (
          <Card key={path} className={styles.tile}>
            <CardHeader className={styles.head}>
              <span className={styles.icon}><SpaceIcon path={path} size={20} /></span>
              <div className={styles.label} title={path}>
                <CardTitle className={styles.title}>{name}</CardTitle>
                {parts.length > 0 && <p>{parts.join(' / ')}</p>}
              </div>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={favorite ? `Remove ${name} from the favorites` : `Add ${name} to the favorites`}
                aria-pressed={favorite}
                className={styles.star}
                onClick={() => onFavorite(path, !favorite)}
              >
                <Star />
              </Button>
            </CardHeader>
            <p>{summary || (notes ? 'Empty' : 'Loading…')}</p>
            <CardFooter className={styles.footer}>
              {due !== undefined && (
                <span className={due ? styles.due : styles.clear}>{due ? `${due} due` : 'All caught up'}</span>
              )}
              <Button variant="link" className={styles.open} aria-label={`Open space ${path}`} onClick={() => onOpen(path)}>
                Open space <ArrowRight />
              </Button>
            </CardFooter>
          </Card>
        )
      })}
    </div>
  )
}
