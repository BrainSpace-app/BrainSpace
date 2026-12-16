import { ArrowRight, Play, Star } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { DeckInfo } from '../../../shared/api'
import { contentTree, countContent, decksBelow, findFolderNode, type ContentNode } from '../../../shared/folders'
import { isAttachmentPath } from '../dragItem'
import { noteName } from '../../../shared/notes'
import { onNotesChanged } from '../noteSession'
import { plural } from '../util'
import styles from '../css/SpaceTiles.module.css'
import type { Space } from '../../../shared/spaces'
import { cappedCounts, dueIn } from '../../../shared/folderLimits'
import { useFolderRooms } from '../folderRooms'
import { Button } from './shadcn/button'
import { Card, CardFooter, CardHeader, CardTitle } from './shadcn/card'
import { SpaceIcon } from './SpaceIcon'

function useSpaceContents(decks: DeckInfo[]) {
  const [contents, setContents] = useState<ContentNode[] | null>(null)
  useEffect(() => {
    let request = 0
    const reload = async () => {
      const current = ++request
      const [notes, pdfs, files] = await Promise.all([
        window.api.noteTree().catch(() => []),
        window.api.pdfList('').catch(() => []),
        window.api.noteFiles('').catch(() => [])
      ])
      if (current === request) setContents(contentTree(decks, notes, pdfs, files.filter((file) => !isAttachmentPath(file.path))))
    }
    void reload()
    const off = onNotesChanged(() => void reload())
    return () => {
      request++
      off()
    }
  }, [decks])
  return contents
}

/** Spaces as tiles: name, what is in them, today's counts, and a star to keep one among the favorites. */
export function SpaceTiles({
  paths,
  spaces,
  decks,
  favorites,
  onOpen,
  onStudy,
  onFavorite
}: {
  paths: readonly string[]
  spaces?: Record<string, Space>
  decks: DeckInfo[]
  favorites: readonly string[]
  onStudy: (path: string, ids: number[]) => void
  onOpen: (path: string) => void
  onFavorite: (path: string, favorite: boolean) => void
}) {
  const rooms = useFolderRooms()
  const tree = useSpaceContents(decks)
  return (
    <div className={styles.tiles}>
      {paths.map((path) => {
        const folder = findFolderNode(tree ?? [], path)
        const counts = folder ? countContent(folder.children) : null
        const inside = folder ? decksBelow(folder.children) : []
        const due = dueIn(cappedCounts(inside, rooms))
        const favorite = favorites.includes(path)
        const parts = path.split('/')
        const name = noteName(parts.pop() ?? path)
        const widgets = spaces?.[path].groups.flatMap((group) => group.modules)
          .filter((m) => !('path' in m) && m.kind !== 'deck').length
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
            <p>{summary || (tree ? 'Empty' : 'Loading…')}</p>
            <CardFooter className={styles.footer}>
              {due > 0 ? (
                <Button size="sm" variant="ghost" className={styles.due} aria-label={`Study ${name}, ${due} due`}
                  onClick={() => onStudy(path, inside.map((deck) => deck.id))}>
                  <Play /> Study {due}
                </Button>
              ) : inside.length > 0 && <span className={styles.clear}>All caught up</span>}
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
