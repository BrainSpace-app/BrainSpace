import { Import, Package, PlayIcon, PlusIcon } from 'lucide-react'
import styles from '../css/Welcome.module.css'
import { Button } from './shadcn/button'

/** The start page of a new library: the three ways to get the first cards in. */
export function Welcome({
  onNewDeck,
  onImportAnki,
  onImportFile,
  onIntroduction
}: {
  onNewDeck: () => void
  onImportAnki: () => void
  onImportFile: () => void
  onIntroduction?: () => void
}) {
  return (
    <section className={styles.welcome} aria-labelledby="welcome-title">
      <h2 id="welcome-title" className={styles.title}>
        Welcome to BrainSpace
      </h2>
      <p className={styles.lead}>Start with a deck for one of your subjects, or bring the cards you already have.</p>
      <div className={styles.choices}>
        <Button onClick={onNewDeck}>
          <PlusIcon /> New deck
        </Button>
        <Button variant="outline" onClick={onImportAnki}>
          <Package /> Import from Anki
        </Button>
        <Button variant="outline" onClick={onImportFile}>
          <Import /> Open a deck file
        </Button>
        {onIntroduction && (
          <Button variant="ghost" onClick={onIntroduction}>
            <PlayIcon /> Watch the introduction
          </Button>
        )}
      </div>
    </section>
  )
}
