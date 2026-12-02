import { FileText, Folder, Layers, Plus, SquareDashedMousePointer } from 'lucide-react'
import styles from '../css/CreateButtons.module.css'
import { Button } from './shadcn/button'

/** Large buttons at the foot of the sidebar: a new deck, note, folder or space. */
export function CreateButtons({
  onDeck,
  onNote,
  onFolder,
  onSpace
}: {
  onDeck: () => void
  onNote?: () => void
  onFolder?: () => void
  onSpace?: () => void
}) {
  const items = [
    ...(onSpace ? [{ label: 'Space', Icon: SquareDashedMousePointer, onClick: onSpace, title: 'New space' }] : []),
    { label: 'Deck', Icon: Layers, onClick: onDeck, title: 'New deck' },
    ...(onNote ? [{ label: 'Note', Icon: FileText, onClick: onNote, title: 'New note' }] : []),
    ...(onFolder ? [{ label: 'Folder', Icon: Folder, onClick: onFolder, title: 'New folder' }] : [])
  ]
  return (
    <div className={styles.bar} role="group" aria-label="Create">
      {items.map(({ label, Icon, onClick, title }) => (
        <Button key={label} type="button" variant="outline" className={styles.button} title={title} aria-label={title} onClick={onClick}>
          <span className={styles.icon}>
            <Icon />
            <Plus className={styles.plus} />
          </span>
          <span className={styles.label}>{label}</span>
        </Button>
      ))}
    </div>
  )
}
