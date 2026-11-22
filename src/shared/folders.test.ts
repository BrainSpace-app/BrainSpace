import { describe, expect, it } from 'vitest'
import type { DeckInfo } from './api'
import { contentTree, countContent, findFolder, findFolderNode, type ContentNode } from './folders'
import type { NoteEntry } from './notes'

const deck = (id: number, name: string, parentId: number | null = null, folderPath: string | null = null): DeckInfo => ({
  id,
  name,
  parentId,
  folderPath,
  path: name,
  depth: parentId === null ? 0 : 1,
  showQuestionWithAnswer: true,
  icon: null,
  cover: null,
  description: '',
  dashboard: null,
  progress: { new: 0, learning: 0, young: 0, mature: 0, suspended: 0 },
  counts: { new: 0, learning: 0, review: 0 },
  total: 0
})

const shape = (nodes: ContentNode[]): unknown[] =>
  nodes.map((node) =>
    node.kind === 'deck'
      ? [`deck ${node.deck.name}`, shape(node.children)]
      : node.kind === 'folder'
        ? [`folder ${node.entry.name}`, shape(node.children)]
        : `note ${node.entry.name}`
  )

describe('folders', () => {
  const notes: NoteEntry[] = [
    {
      kind: 'folder',
      path: 'Chemistry',
      name: 'Chemistry',
      children: [
        {
          kind: 'folder',
          path: 'Chemistry/Week 1',
          name: 'Week 1',
          children: [{ kind: 'note', path: 'Chemistry/Week 1/Atoms.md', name: 'Atoms' }]
        },
        { kind: 'note', path: 'Chemistry/Cheat sheet.md', name: 'Cheat sheet' }
      ]
    },
    { kind: 'note', path: 'Inbox.md', name: 'Inbox' }
  ]

  const decks: DeckInfo[] = [
    deck(1, 'Bonding'),
    deck(2, 'Reactions'),
    deck(3, 'Substitution', 2),
    deck(4, 'SN2', 3)
  ]

  it('finds nested folders by path', () => {
    expect(findFolder(notes, 'Chemistry/Week 1')?.name).toBe('Week 1')
    expect(findFolder(notes, 'Missing')).toBeUndefined()
  })

  it('finds a folder in the tree with the decks filed in it, and counts what is below', () => {
    const filed = decks.map((d) => (d.id === 2 ? { ...d, folderPath: 'Chemistry/Week 1' } : d))
    const tree = contentTree(filed, notes)
    expect(findFolderNode(tree, 'Missing')).toBeUndefined()
    const week = findFolderNode(tree, 'Chemistry/Week 1')!
    expect(shape(week.children)).toEqual(['note Atoms', ['deck Reactions', [['deck Substitution', [['deck SN2', []]]]]]])
    expect(countContent(week.children)).toEqual({ decks: 3, notes: 1, folders: 0 })
    expect(countContent(findFolderNode(tree, 'Chemistry')!.children)).toEqual({ decks: 3, notes: 2, folders: 1 })
  })

  it('lists unfiled decks with subdecks before folders and notes', () => {
    expect(shape(contentTree(decks, notes))).toEqual([
      ['deck Bonding', []],
      ['deck Reactions', [['deck Substitution', [['deck SN2', []]]]]],
      ['folder Chemistry', [['folder Week 1', ['note Atoms']], 'note Cheat sheet']],
      'note Inbox'
    ])
  })

  it('mixes decks and notes in shared folders without mutating input notes', () => {
    const filed = decks.map((d) => (d.id === 2 ? { ...d, folderPath: 'Chemistry/Week 1' } : d))
    expect(shape(contentTree(filed, notes))).toEqual([
      ['deck Bonding', []],
      [
        'folder Chemistry',
        [
          ['folder Week 1', ['note Atoms', ['deck Reactions', [['deck Substitution', [['deck SN2', []]]]]]]],
          'note Cheat sheet'
        ]
      ],
      'note Inbox'
    ])
    expect(notes[0].kind === 'folder' && notes[0].children[0].kind === 'folder' && notes[0].children[0].children).toHaveLength(1)
  })

  it('keeps decks visible at the top when their folder is missing', () => {
    const orphaned = decks.map((d) => (d.id === 1 ? { ...d, folderPath: 'Missing/Folder' } : d))
    expect(shape(contentTree(orphaned, notes))).toEqual(shape(contentTree(decks, notes)))
  })
})
