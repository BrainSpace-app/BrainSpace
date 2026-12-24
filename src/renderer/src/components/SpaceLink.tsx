import { ArrowRight } from 'lucide-react'
import { cappedCounts, dueIn } from '../../../shared/folderLimits'
import { decksBelow, type ContentNode } from '../../../shared/folders'
import styles from '../css/SpaceLink.module.css'
import { useFolderRooms } from '../folderRooms'
import { plural } from '../util'
import { Button } from './shadcn/button'
import { SpaceIcon } from './SpaceIcon'

type FolderNode = Extract<ContentNode, { kind: 'folder' }>

export function SpaceLink({ node, onOpen }: { node: FolderNode; onOpen: (path: string) => void }) {
  const decks = decksBelow(node.children)
  const due = dueIn(cappedCounts(decks, useFolderRooms()))
  const { name, path } = node.entry
  return (
    <Button variant="ghost" className={styles.link} aria-label={`Open the space ${name}`} onClick={() => onOpen(path)}>
      <SpaceIcon path={path} size={20} />
      <span className={styles.text}>
        <strong>{name}</strong>
        <small>
          {plural(decks.length, 'deck')} · {due > 0 ? `${due} due` : 'nothing due'}
        </small>
      </span>
      <ArrowRight />
    </Button>
  )
}
