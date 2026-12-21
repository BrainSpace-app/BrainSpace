import { CloudDownload, FileDown, Plus } from 'lucide-react'
import type { Counts, DeckInfo } from '../../../src/shared/api'
import { Button } from '../../../src/renderer/src/components/shadcn/button'
import type { Notify } from '../../../src/renderer/src/util'
import { useImport } from './importDeck'
import { Group, Page, Row } from './parts'
import type { StudyTarget } from './Study'
import styles from './css/Learn.module.css'

const due = (c: Counts): number => c.new + c.learning + c.review

const sum = (decks: DeckInfo[]): Counts =>
  decks.reduce((all, d) => ({ new: all.new + d.counts.new, learning: all.learning + d.counts.learning, review: all.review + d.counts.review }), {
    new: 0,
    learning: 0,
    review: 0
  })

/** The new, learning and review cards left today, each in its color, as Anki shows them; with their names where there is room. */
export function CountsLine({ counts, named = false }: { counts: Counts; named?: boolean }) {
  return (
    <span className={styles.counts} aria-label={`${counts.new} new, ${counts.learning} learning, ${counts.review} to review`}>
      <span className={styles.new}>
        {counts.new}
        {named && <span className={styles.countName}> new</span>}
      </span>
      <span className={styles.learning}>
        {counts.learning}
        {named && <span className={styles.countName}> learning</span>}
      </span>
      <span className={styles.review}>
        {counts.review}
        {named && <span className={styles.countName}> review</span>}
      </span>
    </span>
  )
}

/** The Learn tab: what is due today with one button to study it, then every deck to study on its own. */
export function Learn({
  decks,
  onStudy,
  onAdd,
  onImported,
  onSync,
  notify
}: {
  decks: DeckInfo[] | null
  onStudy: (target: StudyTarget) => void
  onAdd: () => void
  onImported: () => Promise<void>
  onSync: () => void
  notify: Notify
}) {
  const { importDeck, dialog } = useImport(decks ?? [], notify, onImported)
  const top = (decks ?? []).filter((d) => d.parentId === null)
  const today = sum(top)
  const hasCards = (decks ?? []).some((d) => d.total > 0)

  return (
    <Page
      title="Learn"
      actions={
        hasCards && (
          <Button variant="ghost" size="icon" className={styles.addButton} aria-label="Add a card" onClick={onAdd}>
            <Plus size={24} />
          </Button>
        )
      }
    >
      {decks === null ? null : !hasCards ? (
        <div className={styles.empty}>
          <h2 className={styles.emptyTitle}>Bring your cards</h2>
          <p className={styles.emptyText}>Sync with BrainSpace on your computer, or open a deck file or an Anki package.</p>
          <Button className={styles.bigButton} onClick={onSync}>
            <CloudDownload size={20} /> Set up sync
          </Button>
          <Button variant="outline" className={styles.bigButton} onClick={importDeck}>
            <FileDown size={20} /> Import a deck
          </Button>
          <Button variant="ghost" className={styles.bigButton} onClick={onAdd}>
            <Plus size={20} /> Write a card
          </Button>
        </div>
      ) : (
        <>
          <section className={styles.today}>
            {due(today) > 0 ? (
              <>
                <div className={styles.todayNumbers}>
                  <span className={styles.todayDue}>{due(today)}</span>
                  <span className={styles.todayLabel}>cards to study today</span>
                </div>
                <CountsLine counts={today} named />
                <Button className={styles.bigButton} onClick={() => onStudy({ ids: top.map((d) => d.id), title: 'All decks' })}>
                  Study now
                </Button>
              </>
            ) : (
              <>
                <span className={styles.doneMark}>✓</span>
                <span className={styles.todayLabel}>All done for today</span>
              </>
            )}
          </section>
          <Group heading="Decks">
            {decks.map((d) => (
              <Row
                key={d.id}
                indent={d.depth}
                icon={d.icon ?? d.name.slice(0, 1).toUpperCase()}
                label={d.name}
                detail={`${d.total} ${d.total === 1 ? 'card' : 'cards'}`}
                end={due(d.counts) > 0 ? <CountsLine counts={d.counts} /> : undefined}
                onClick={() => onStudy({ ids: d.id, title: d.name })}
              />
            ))}
          </Group>
        </>
      )}
      {dialog}
    </Page>
  )
}
