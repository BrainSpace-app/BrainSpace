import type { CardProgress, Counts, DeckInfo, SpaceInfo } from './api'
import type { NoteEntry, NoteFile, NoteFolder } from './notes'

/** A space's color, also the badge with its initials. */
export const SPACE_COLORS = ['#EF7D5F', '#F9C74A', '#8FB3FF', '#6FD3A8', '#C9A2F2', '#F29BBE'] as const
export type SpaceColor = (typeof SPACE_COLORS)[number]

export const isSpaceColor = (value: unknown): value is SpaceColor => SPACE_COLORS.includes(value as SpaceColor)

/** The color the nth space gets, going round the list. */
export const spaceColor = (n: number): SpaceColor => SPACE_COLORS[n % SPACE_COLORS.length]

/** What `updateSpace` can change. `examDate`: 'YYYY-MM-DD', or null for none. */
export interface SpacePatch {
  name?: string
  color?: SpaceColor
  examDate?: string | null
  position?: number
}

export type SpaceNode =
  | { kind: 'deck'; deck: DeckInfo; children: SpaceNode[] }
  | { kind: 'folder'; entry: NoteFolder; children: SpaceNode[] }
  | { kind: 'note'; entry: NoteFile }

/** A space's name as a folder name in the notes folder: without the characters file systems refuse. */
export function folderName(name: string): string {
  const safe = name
    .replace(/[/\\:*?"<>|]/g, '-')
    .replace(/^[\s.]+/, '')
    .trim()
  return safe || 'Space'
}

/** "Organic Chemistry" → "OC", "Spanish" → "SP". */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean)
  const letters = words.length > 1 ? words[0][0] + words[1][0] : (words[0] ?? '?').slice(0, 2)
  return letters.toUpperCase()
}

/** A real day as YYYY-MM-DD: not 2026-02-30, which `Date` would roll over to March. */
export const isExamDate = (value: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
}

/** Whole days from `today` to the exam: 0 on its day, negative once it is over. */
export function daysUntil(examDate: string, today: Date): number {
  const [y, m, d] = examDate.split('-').map(Number)
  const exam = Date.UTC(y, m - 1, d)
  const now = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())
  return Math.round((exam - now) / 86_400_000)
}

export const dueCount = (counts: Counts): number => counts.new + counts.learning + counts.review

/** The share of the cards (suspended ones aside) that have left learning, from 0 to 1. */
export function learnedShare(progress: CardProgress): number {
  const active = progress.new + progress.learning + progress.young + progress.mature
  return active === 0 ? 0 : (progress.young + progress.mature) / active
}

const SECONDS_PER_CARD = 20

/** About how long studying `cards` cards takes, in whole minutes. */
export const studyMinutes = (cards: number): number => Math.ceil((cards * SECONDS_PER_CARD) / 60)

/** Counts, progress and card total of decks that do not contain each other, together. */
export function addUp(decks: readonly DeckInfo[]): { counts: Counts; progress: CardProgress; total: number } {
  const counts: Counts = { new: 0, learning: 0, review: 0 }
  const progress: CardProgress = { new: 0, learning: 0, young: 0, mature: 0, suspended: 0 }
  let total = 0
  for (const d of decks) {
    for (const k of Object.keys(counts) as (keyof Counts)[]) counts[k] += d.counts[k]
    for (const k of Object.keys(progress) as (keyof CardProgress)[]) progress[k] += d.progress[k]
    total += d.total
  }
  return { counts, progress, total }
}

/** The folder at `path` among `entries` and their subfolders. */
export function findFolder(entries: readonly NoteEntry[], path: string): NoteFolder | undefined {
  for (const entry of entries) {
    if (entry.kind !== 'folder') continue
    if (entry.path === path) return entry
    if (path.startsWith(entry.path + '/')) return findFolder(entry.children, path)
  }
  return undefined
}

const noteNodes = (entries: readonly NoteEntry[]): SpaceNode[] =>
  entries.map((entry) =>
    entry.kind === 'folder' ? { kind: 'folder', entry, children: noteNodes(entry.children) } : { kind: 'note', entry }
  )

/**
 * A space's shared folders, notes and decks. Filed decks keep their study subdecks;
 * unfiled decks remain at the top. Missing folders never hide their decks.
 */
export function spaceTree(space: Pick<SpaceInfo, 'id' | 'notesFolder'>, decks: readonly DeckInfo[], notes: readonly NoteEntry[]): SpaceNode[] {
  const childrenOf = (parentId: number): SpaceNode[] =>
    decks.filter((d) => d.parentId === parentId).map((deck) => ({ kind: 'deck', deck, children: childrenOf(deck.id) }))
  const top: SpaceNode[] = decks
    .filter((d) => d.parentId === null && d.spaceId === space.id)
    .map((deck) => ({ kind: 'deck', deck, children: childrenOf(deck.id) }))
  const folders = noteNodes(findFolder(notes, space.notesFolder)?.children ?? [])
  const byPath = new Map<string, Extract<SpaceNode, { kind: 'folder' }>>()
  const index = (nodes: SpaceNode[]): void => {
    for (const node of nodes) if (node.kind === 'folder') {
      byPath.set(node.entry.path, node)
      index(node.children)
    }
  }
  index(folders)
  const unfiled = top.filter((node) => {
    if (node.kind !== 'deck') return true
    const folder = node.deck.folderPath ? byPath.get(node.deck.folderPath) : undefined
    if (!folder) return true // Missing/external folders never hide a deck.
    folder.children.push(node)
    return false
  })
  return [...unfiled, ...folders]
}

/** Top-level decks and notes-folder entries that belong to no space, so the start screen can list them. */
export function outsideSpaces(
  spaces: readonly Pick<SpaceInfo, 'id' | 'notesFolder'>[],
  decks: readonly DeckInfo[],
  notes: readonly NoteEntry[]
): { decks: DeckInfo[]; notes: NoteEntry[] } {
  const ids = new Set(spaces.map((s) => s.id))
  const folders = spaces.map((s) => s.notesFolder)
  return {
    decks: decks.filter((d) => d.parentId === null && (d.spaceId === null || !ids.has(d.spaceId))),
    notes: notes.filter((entry) => !folders.some((f) => f === entry.path || f.startsWith(entry.path + '/')))
  }
}

/** The space a note belongs to: the one whose notes folder holds it. */
export const spaceOfNote = <S extends Pick<SpaceInfo, 'notesFolder'>>(spaces: readonly S[], path: string): S | undefined =>
  spaces.find((s) => path.startsWith(s.notesFolder + '/'))

/** The space's top-level deck with the most cards to study today, or none when nothing is due. */
export function busiestDeck(space: Pick<SpaceInfo, 'deckIds'>, decks: readonly DeckInfo[]): DeckInfo | undefined {
  let best: DeckInfo | undefined
  for (const d of decks)
    if (space.deckIds.includes(d.id) && dueCount(d.counts) > 0 && (!best || dueCount(d.counts) > dueCount(best.counts))) best = d
  return best
}

/** The space with the most cards to study today, or none when nothing is due. */
export function busiestSpace<S extends Pick<SpaceInfo, 'counts'>>(spaces: readonly S[]): S | undefined {
  let best: S | undefined
  for (const s of spaces) if (dueCount(s.counts) > 0 && (!best || dueCount(s.counts) > dueCount(best.counts))) best = s
  return best
}
