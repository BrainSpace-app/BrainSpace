import type { DeckInfo } from './api'
import type { NoteEntry, NoteFile, NoteFolder } from './notes'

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

/**
 * Shared folders, notes and decks in one tree. Filed decks keep their study subdecks;
 * unfiled decks stay at the top. Missing folders never hide their decks.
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
  return [...unfiled, ...folders]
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
