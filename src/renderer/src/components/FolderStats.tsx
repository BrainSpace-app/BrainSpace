import { PartyPopper } from 'lucide-react'
import { countContent, folderStats, type ContentNode } from '../../../shared/folders'
import { wellKnownShare } from '../../../shared/progress'
import styles from '../css/FolderPage.module.css'
import { ProgressBar, Tile } from './Charts'
import { CountChips } from './CountChips'
import { dueIn, type FolderRoom } from '../../../shared/folderLimits'
import { useFolderRooms } from '../folderRooms'

const numbersOf = (nodes: readonly ContentNode[], rooms: Record<string, FolderRoom>) => {
  const stats = folderStats(nodes, rooms)
  return { counts: countContent(nodes), stats, due: dueIn(stats.counts) }
}

/** The four tiles: decks, cards, due today and how much is known. */
export function StatTiles({ nodes }: { nodes: readonly ContentNode[] }) {
  const { counts, stats, due } = numbersOf(nodes, useFolderRooms())
  return (
    <div className="tiles">
      <Tile label="Decks" value={counts.decks} />
      <Tile label="Cards" value={stats.cards} />
      <Tile label="Due today" value={due} hint="new cards, learning cards and reviews together" />
      <Tile label="Well known" value={`${wellKnownShare(stats.progress)}%`} tone="review" hint="Share of cards with 21 days or more between reviews, without suspended cards" />
    </div>
  )
}

/** Today's new cards, learning cards and reviews, or a cheer when nothing is due. */
export function StatCounts({ nodes, celebrate }: { nodes: readonly ContentNode[]; celebrate?: boolean }) {
  const { stats, due } = numbersOf(nodes, useFolderRooms())
  return celebrate && due === 0 && stats.cards > 0 ? (
    <p className={styles.cheer}>
      <PartyPopper size={18} /> Nothing due here. Well done!
    </p>
  ) : (
    <CountChips counts={stats.counts} />
  )
}

/** How the cards are spread over new, learning, young and mature. */
export function StatBar({ nodes }: { nodes: readonly ContentNode[] }) {
  return <ProgressBar progress={numbersOf(nodes, useFolderRooms()).stats.progress} legend />
}

/** The numbers of all the decks below a folder: tiles, today's counts and the progress bar. */
export function FolderStats({
  nodes,
  celebrate,
  bare
}: {
  nodes: readonly ContentNode[]
  celebrate?: boolean
  /** Without its frame and heading, inside a module that has them. */
  bare?: boolean
}) {
  const { stats, due } = numbersOf(nodes, useFolderRooms())
  return (
    <section className={bare ? styles.bareStats : styles.stats} aria-label="Statistics">
      {!bare && <h2>Statistics</h2>}
      <StatTiles nodes={nodes} />
      {(!bare || (celebrate && stats.cards > 0 && due === 0)) && <StatCounts nodes={nodes} celebrate={celebrate} />}
      <StatBar nodes={nodes} />
    </section>
  )
}
