import { FileText, Folder, Layers, Plus } from 'lucide-react'
import styles from '../css/CreateButtons.module.css'
import { Button } from './shadcn/button'

/** Three large buttons at the foot of the sidebar: a new deck, a new note, a new folder. */
export function CreateButtons({ onDeck, onNote, onFolder }: { onDeck: () => void; onNote: () => void; onFolder: () => void }) {
  const items = [
    { label: 'Deck', Icon: Layers, onClick: onDeck, title: 'New deck' },
    { label: 'Note', Icon: FileText, onClick: onNote, title: 'New note' },
    { label: 'Folder', Icon: Folder, onClick: onFolder, title: 'New folder' }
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
