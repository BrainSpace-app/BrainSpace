import { Star } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import type { DeckInfo } from '../../../shared/api'
import { contentTree, countContent, findFolderNode, folderStats } from '../../../shared/folders'
import { noteName, type NoteEntry } from '../../../shared/notes'
import { onNotesChanged } from '../noteSession'
import { plural } from '../util'
import styles from '../css/SpaceTiles.module.css'
import { QueueCounts } from './CountChips'
import { Button } from './shadcn/button'
import { Card, CardContent, CardHeader, CardTitle } from './shadcn/card'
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
  decks,
  favorites,
  onOpen,
  onFavorite
}: {
  paths: readonly string[]
  decks: DeckInfo[]
  favorites: readonly string[]
  onOpen: (path: string) => void
  onFavorite: (path: string, favorite: boolean) => void
}) {
  const notes = useNoteTree()
  const tree = notes ? contentTree(decks, notes) : []
  return (
    <div className={styles.tiles}>
      {paths.map((path) => {
        const folder = findFolderNode(tree, path)
        const counts = folder ? countContent(folder.children) : null
        const favorite = favorites.includes(path)
        const name = noteName(path.split('/').at(-1) ?? path)
        return (
          <Card key={path} className={styles.tile} role="button" tabIndex={0} onClick={() => onOpen(path)} onKeyDown={(e) => e.key === 'Enter' && onOpen(path)}>
            <CardHeader className={styles.head}>
              <CardTitle className={styles.title}>
                <SpaceIcon path={path} size={18} /> {name}
              </CardTitle>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={favorite ? `Remove ${name} from the favorites` : `Add ${name} to the favorites`}
                aria-pressed={favorite}
                className={favorite ? styles.starred : ''}
                onClick={(e) => {
                  e.stopPropagation()
                  onFavorite(path, !favorite)
                }}
              >
                <Star />
              </Button>
            </CardHeader>
            <CardContent className={styles.body}>
              <span className="muted small">
                {counts
                  ? [counts.decks && plural(counts.decks, 'deck'), counts.notes && plural(counts.notes, 'note'), counts.folders && plural(counts.folders, 'folder')]
                      .filter(Boolean)
                      .join(' · ') || 'Empty'
                  : path}
              </span>
              {folder && counts && counts.decks > 0 && <QueueCounts counts={folderStats(folder.children).counts} />}
            </CardContent>
          </Card>
        )
      })}
    </div>
  )
}
