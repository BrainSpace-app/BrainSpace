import type { CardProgress, Counts, DeckInfo } from './api'
import { isWithin, movedPath, type NoteEntry, type NoteFile, type NoteFolder } from './notes'

export type ContentNode =
  | { kind: 'deck'; deck: DeckInfo; children: ContentNode[] }
  | { kind: 'folder'; entry: NoteFolder; children: ContentNode[] }
  | { kind: 'note'; entry: NoteFile }

export function findFolder(entries: readonly NoteEntry[], path: string): NoteFolder | undefined {
  for (const entry of entries) {
    if (entry.kind !== 'folder') continue
    if (entry.path === path) return entry
    const deeper = findFolder(entry.children, path)
    if (deeper) return deeper
  }
  return undefined
}

const noteNodes = (entries: readonly NoteEntry[]): ContentNode[] =>
  entries.map((entry): ContentNode =>
    entry.kind === 'folder' ? { kind: 'folder', entry, children: noteNodes(entry.children) } : { kind: 'note', entry }
  )

const GROUP = { deck: 0, folder: 1, note: 2 } as const
const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
const nameOf = (node: ContentNode): string => (node.kind === 'deck' ? node.deck.name : node.entry.name)

/** Decks, then folders, then notes, each group by name (case-blind, "2" before "10"), at every level. */
function arranged(nodes: ContentNode[]): ContentNode[] {
  return nodes
    .map((node): ContentNode => (node.kind === 'note' ? node : { ...node, children: arranged(node.children) }))
    .sort((a, b) => GROUP[a.kind] - GROUP[b.kind] || byName.compare(nameOf(a), nameOf(b)))
}

/**
 * Shared folders, notes and decks in one tree. Filed decks keep their study subdecks;
 * unfiled decks stay at the top. Missing folders never hide their decks. Everywhere the decks are listed first,
 * then the folders, then the notes, each group alphabetically.
 */
export function contentTree(decks: readonly DeckInfo[], notes: readonly NoteEntry[]): ContentNode[] {
  const childrenOf = (parentId: number): ContentNode[] =>
    decks.filter((d) => d.parentId === parentId).map((deck) => ({ kind: 'deck', deck, children: childrenOf(deck.id) }))
  const top: ContentNode[] = decks
    .filter((d) => d.parentId === null)
    .map((deck) => ({ kind: 'deck', deck, children: childrenOf(deck.id) }))
  const folders = noteNodes(notes)
  const byPath = new Map<string, Extract<ContentNode, { kind: 'folder' }>>()
  const index = (nodes: ContentNode[]): void => {
    for (const node of nodes) {
      if (node.kind === 'folder') {
        byPath.set(node.entry.path, node)
        index(node.children)
      }
    }
  }
  index(folders)
  const unfiled = top.filter((node) => {
    if (node.kind !== 'deck') return true
    const folder = node.deck.folderPath ? byPath.get(node.deck.folderPath) : undefined
    if (!folder) return true
    folder.children.push(node)
    return false
  })
  return arranged([...unfiled, ...folders])
}

/** The folder at `path` in a content tree, with the decks filed in it. */
export function findFolderNode(nodes: readonly ContentNode[], path: string): Extract<ContentNode, { kind: 'folder' }> | undefined {
  for (const node of nodes) {
    if (node.kind !== 'folder') continue
    if (node.entry.path === path) return node
    const deeper = findFolderNode(node.children, path)
    if (deeper) return deeper
  }
  return undefined
}

export interface ContentCounts {
  decks: number
  notes: number
  folders: number
}

/** How many decks (subdecks too), notes and folders are below the nodes. */
export function countContent(nodes: readonly ContentNode[]): ContentCounts {
  const total: ContentCounts = { decks: 0, notes: 0, folders: 0 }
  for (const node of nodes) {
    if (node.kind === 'note') total.notes++
    else {
      total[node.kind === 'deck' ? 'decks' : 'folders']++
      const inner = countContent(node.children)
      total.decks += inner.decks
      total.notes += inner.notes
      total.folders += inner.folders
    }
  }
  return total
}

export interface FolderStats {
  counts: Counts
  progress: CardProgress
  /** Cards in all the decks below. */
  cards: number
}

/** The study numbers of the decks below the nodes; a deck's own numbers already include its subdecks. */
export function folderStats(nodes: readonly ContentNode[]): FolderStats {
  const stats: FolderStats = {
    counts: { new: 0, learning: 0, review: 0 },
    progress: { new: 0, learning: 0, young: 0, mature: 0, suspended: 0 },
    cards: 0
  }
  const add = (list: readonly ContentNode[]): void => {
    for (const node of list) {
      if (node.kind === 'folder') add(node.children)
      else if (node.kind === 'deck') {
        for (const k of Object.keys(stats.counts) as (keyof Counts)[]) stats.counts[k] += node.deck.counts[k]
        for (const k of Object.keys(stats.progress) as (keyof CardProgress)[]) stats.progress[k] += node.deck.progress[k]
        stats.cards += node.deck.total
      }
    }
  }
  add(nodes)
  return stats
}

/** The decks below the nodes, in folders too; a deck's own subdecks are left out, its numbers include them. */
export function decksBelow(nodes: readonly ContentNode[]): DeckInfo[] {
  return nodes.flatMap((node) => (node.kind === 'deck' ? [node.deck] : node.kind === 'folder' ? decksBelow(node.children) : []))
}

/** The setting `folderDescriptions`: what each folder is about, by folder path. */
export function readFolderDescriptions(stored: unknown): Record<string, string> {
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return {}
  return Object.fromEntries(Object.entries(stored).filter((e): e is [string, string] => typeof e[1] === 'string' && e[1] !== ''))
}

/** Keeps the descriptions with their folders when a folder is moved or renamed; a trashed folder's goes with it. */
export function relocateDescriptions(descriptions: Record<string, string>, from: string, to: string | null): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [path, text] of Object.entries(descriptions)) {
    if (!isWithin(path, from)) out[path] = text
    else if (to !== null) out[movedPath(path, from, to)] = text
  }
  return out
}
