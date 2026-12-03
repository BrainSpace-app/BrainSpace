import { describe, expect, it } from 'vitest'
import type { DeckInfo } from './api'
import { contentTree, countContent, findFolder, findFolderNode, folderStats, type ContentNode } from './folders'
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
    expect(shape(week.children)).toEqual([['deck Reactions', [['deck Substitution', [['deck SN2', []]]]]], 'note Atoms'])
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
          ['folder Week 1', [['deck Reactions', [['deck Substitution', [['deck SN2', []]]]]], 'note Atoms']],
          'note Cheat sheet'
        ]
      ],
      'note Inbox'
    ])
    expect(notes[0].kind === 'folder' && notes[0].children[0].kind === 'folder' && notes[0].children[0].children).toHaveLength(1)
  })

  it('adds up the numbers of the decks below a folder, subdecks counted once through their deck', () => {
    const counted = decks.map((d) => ({
      ...d,
      folderPath: d.id <= 2 ? 'Chemistry' : null,
      total: d.id * 10,
      counts: { new: d.id, learning: 1, review: 2 },
      progress: { new: d.id, learning: 0, young: 1, mature: 0, suspended: 0 }
    }))
    const folder = findFolderNode(contentTree(counted, notes), 'Chemistry')!
    expect(folderStats(folder.children)).toEqual({
      cards: 30,
      counts: { new: 3, learning: 2, review: 4 },
      progress: { new: 3, learning: 0, young: 2, mature: 0, suspended: 0 }
    })
  })

  it('counts what is left to study within the room the folders’ daily limits leave', () => {
    const counted = decks.map((d) => ({
      ...d,
      folderPath: d.id <= 2 ? 'Chemistry' : null,
      counts: { new: d.id * 2, learning: 1, review: 2 }
    }))
    const folder = findFolderNode(contentTree(counted, notes), 'Chemistry')!
    expect(folderStats(folder.children).counts).toEqual({ new: 6, learning: 2, review: 4 })
    expect(folderStats(folder.children, { Chemistry: { new: 3, review: 5 } }).counts).toEqual({ new: 1, learning: 2, review: 4 })
    expect(folderStats(folder.children, { Elsewhere: { new: 0, review: 0 } }).counts).toEqual({ new: 6, learning: 2, review: 4 })
  })

  it('lists decks, folders and notes in groups, each alphabetically, at every level', () => {
    const many: DeckInfo[] = [deck(1, 'zebra'), deck(2, 'Apple'), deck(3, 'deck 10'), deck(4, 'deck 2'), deck(5, 'sub b', 2), deck(6, 'Sub a', 2)]
    const mixed: NoteEntry[] = [
      { kind: 'note', path: 'b.md', name: 'b' },
      { kind: 'folder', path: 'Y', name: 'Y', children: [{ kind: 'note', path: 'Y/z.md', name: 'z' }, { kind: 'note', path: 'Y/A.md', name: 'A' }] },
      { kind: 'note', path: 'A.md', name: 'A' },
      { kind: 'folder', path: 'x', name: 'x', children: [] }
    ]
    expect(shape(contentTree(many, mixed))).toEqual([
      ['deck Apple', [['deck Sub a', []], ['deck sub b', []]]],
      ['deck deck 2', []],
      ['deck deck 10', []],
      ['deck zebra', []],
      ['folder x', []],
      ['folder Y', ['note A', 'note z']],
      'note A',
      'note b'
    ])
  })

  it('keeps decks visible at the top when their folder is missing', () => {
    const orphaned = decks.map((d) => (d.id === 1 ? { ...d, folderPath: 'Missing/Folder' } : d))
    expect(shape(contentTree(orphaned, notes))).toEqual(shape(contentTree(decks, notes)))
  })

  it('places other files in their folders and does not duplicate PDFs', () => {
    const pdfs = [{ kind: 'pdf' as const, path: 'Chemistry/Lecture.pdf', name: 'Lecture' }]
    const otherFiles = [
      { path: 'Chemistry/Lecture.pdf', name: 'Lecture.pdf' },
      { path: 'Chemistry/Diagram.png', name: 'Diagram.png' },
      { path: 'Syllabus.pptx', name: 'Syllabus.pptx' }
    ]
    const tree = contentTree(decks, notes, pdfs, otherFiles)
    const chem = findFolderNode(tree, 'Chemistry')!
    expect(chem.children.map((n) => `${n.kind}:${n.kind === 'deck' ? n.deck.name : n.entry.name}`)).toEqual([
      'folder:Week 1',
      'note:Cheat sheet',
      'pdf:Lecture',
      'file:Diagram.png'
    ])
    expect(tree.at(-1)).toEqual({ kind: 'file', entry: { kind: 'file', path: 'Syllabus.pptx', name: 'Syllabus.pptx' } })
    expect(countContent(chem.children)).toEqual({ decks: 0, notes: 2, folders: 1, pdfs: 1, files: 1 })
  })
})
