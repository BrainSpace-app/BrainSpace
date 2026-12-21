import type { CardProgress, Counts, DeckInfo } from './api'
import { cappedCounts, type FolderRoom } from './folderLimits'
import { parentPath, type NoteEntry, type NoteFile, type NoteFolder } from './notes'
import { isPdfPath, type PdfFile } from './pdfs'

export interface TreeFile {
  kind: 'file'
  path: string
  name: string
}

export type ContentNode =
  | { kind: 'deck'; deck: DeckInfo; children: ContentNode[] }
  | { kind: 'folder'; entry: NoteFolder; children: ContentNode[] }
  | { kind: 'note'; entry: NoteFile }
  | { kind: 'pdf'; entry: PdfFile }
  | { kind: 'file'; entry: TreeFile }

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

const GROUP = { deck: 0, folder: 1, note: 2, pdf: 3, file: 4 } as const
const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
const nameOf = (node: ContentNode): string => (node.kind === 'deck' ? node.deck.name : node.entry.name)

/** Decks, then folders, then notes, then PDFs, then other files, each group by name (case-blind, "2" before "10"), at every level. */
function arranged(nodes: ContentNode[]): ContentNode[] {
  return nodes
    .map((node): ContentNode => (node.kind === 'deck' || node.kind === 'folder' ? { ...node, children: arranged(node.children) } : node))
    .sort((a, b) => GROUP[a.kind] - GROUP[b.kind] || byName.compare(nameOf(a), nameOf(b)))
}

/**
 * Shared folders, notes, PDFs, other files and decks in one tree. Filed decks keep their study subdecks;
 * unfiled decks stay at the top. Missing folders never hide their decks.
 */
export function contentTree(
  decks: readonly DeckInfo[],
  notes: readonly NoteEntry[],
  pdfs: readonly PdfFile[] = [],
  files: readonly { path: string; name: string }[] = []
): ContentNode[] {
  const byParent = new Map<number | null, DeckInfo[]>()
  for (const deck of decks) {
    const siblings = byParent.get(deck.parentId)
    if (siblings) siblings.push(deck)
    else byParent.set(deck.parentId, [deck])
  }
  const childrenOf = (parentId: number | null): ContentNode[] =>
    (byParent.get(parentId) ?? []).map((deck) => ({ kind: 'deck', deck, children: childrenOf(deck.id) }))
  const top = childrenOf(null)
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
  const topPdfs: ContentNode[] = []
  const pdfPaths = new Set<string>()
  for (const pdf of pdfs) {
    pdfPaths.add(pdf.path)
    const dir = parentPath(pdf.path)
    const folder = dir ? byPath.get(dir) : undefined
    const node: ContentNode = { kind: 'pdf', entry: pdf }
    if (folder) folder.children.push(node)
    else topPdfs.push(node)
  }
  const topFiles: ContentNode[] = []
  for (const file of files) {
    if (pdfPaths.has(file.path) || isPdfPath(file.path)) continue
    const dir = parentPath(file.path)
    const folder = dir ? byPath.get(dir) : undefined
    const node: ContentNode = { kind: 'file', entry: { kind: 'file', path: file.path, name: file.name } }
    if (folder) folder.children.push(node)
    else topFiles.push(node)
  }
  return arranged([...unfiled, ...folders, ...topPdfs, ...topFiles])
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
  pdfs?: number
  files?: number
}

/** How many decks (subdecks too), notes and folders are below the nodes. */
export function countContent(nodes: readonly ContentNode[]): ContentCounts {
  const total: ContentCounts = { decks: 0, notes: 0, folders: 0 }
  for (const node of nodes) {
    if (node.kind === 'note') total.notes++
    else if (node.kind === 'pdf') total.pdfs = (total.pdfs ?? 0) + 1
    else if (node.kind === 'file') total.files = (total.files ?? 0) + 1
    else {
      total[node.kind === 'deck' ? 'decks' : 'folders']++
      const inner = countContent(node.children)
      total.decks += inner.decks
      total.notes += inner.notes
      total.folders += inner.folders
      if (inner.pdfs) total.pdfs = (total.pdfs ?? 0) + inner.pdfs
      if (inner.files) total.files = (total.files ?? 0) + inner.files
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

/**
 * The study numbers of the decks below the nodes; a deck's own numbers already include its subdecks. With `rooms`,
 * the counts are those studying the folder gives, within the daily limits of the folders around the decks.
 */
export function folderStats(nodes: readonly ContentNode[], rooms: Readonly<Record<string, FolderRoom>> = {}): FolderStats {
  const stats: FolderStats = {
    counts: { new: 0, learning: 0, review: 0 },
    progress: { new: 0, learning: 0, young: 0, mature: 0, suspended: 0 },
    cards: 0
  }
  const add = (list: readonly ContentNode[]): void => {
    for (const node of list) {
      if (node.kind === 'folder') add(node.children)
      else if (node.kind === 'deck') {
        for (const k of Object.keys(stats.progress) as (keyof CardProgress)[]) stats.progress[k] += node.deck.progress[k]
        stats.cards += node.deck.total
      }
    }
  }
  add(nodes)
  stats.counts = cappedCounts(decksBelow(nodes), rooms)
  return stats
}

/** The decks below the nodes, in folders too; a deck's own subdecks are left out, its numbers include them. */
export function decksBelow(nodes: readonly ContentNode[]): DeckInfo[] {
  return nodes.flatMap((node) => (node.kind === 'deck' ? [node.deck] : node.kind === 'folder' ? decksBelow(node.children) : []))
}
