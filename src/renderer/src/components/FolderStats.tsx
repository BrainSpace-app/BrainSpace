import { PartyPopper, RotateCcw } from 'lucide-react'
import { countContent, folderStats, type ContentNode } from '../../../shared/folders'
import styles from '../css/FolderPage.module.css'
import { knownShare, ProgressBar, Tile } from './Charts'
import { CountChips } from './CountChips'
import { Button } from './shadcn/button'

/** The numbers of all the decks below a folder: tiles, today's counts and the progress bar. */
export function FolderStats({
  nodes,
  celebrate,
  bare,
  onForget
}: {
  nodes: readonly ContentNode[]
  celebrate?: boolean
  /** Without its frame and heading, inside a module that has them. */
  bare?: boolean
  /** Asks to make all these cards new again. */
  onForget?: () => void
}) {
  const counts = countContent(nodes)
  const stats = folderStats(nodes)
  const due = stats.counts.new + stats.counts.learning + stats.counts.review
  return (
    <section className={bare ? styles.bareStats : styles.stats} aria-label="Statistics">
      {!bare && <h2>Statistics</h2>}
      <div className="tiles">
        <Tile label="Decks" value={counts.decks} />
        <Tile label="Cards" value={stats.cards} />
        <Tile label="Due today" value={due} hint="new, learning and due cards together" />
        <Tile label="Known" value={`${knownShare(stats.progress)}%`} tone="review" hint="share of cards that are young or mature" />
      </div>
      {celebrate && due === 0 && stats.cards > 0 ? (
        <p className={styles.cheer}>
          <PartyPopper size={18} /> Nothing due here. Well done!
        </p>
      ) : (
        <CountChips counts={stats.counts} />
      )}
      <ProgressBar progress={stats.progress} legend />
      {onForget && stats.cards > stats.progress.new && (
        <div>
          <Button variant="outline" size="sm" onClick={onForget} title="Make all cards of these decks new again">
            <RotateCcw /> Forget & relearn…
          </Button>
        </div>
      )}
    </section>
  )
}
