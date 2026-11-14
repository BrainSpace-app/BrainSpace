import { describe, expect, it } from 'vitest'
import type { DeckInfo } from './api'
import type { NoteEntry } from './notes'
import { busiestDeck, busiestSpace, daysUntil, folderName, initials, learnedShare, outsideSpaces, spaceOfNote, spaceTree, studyMinutes, type SpaceNode } from './spaces'

const deck = (id: number, name: string, parentId: number | null, spaceId: number | null, depth = parentId === null ? 0 : 1): DeckInfo => ({
  id,
  name,
  parentId,
  spaceId,
  path: name,
  depth,
  showQuestionWithAnswer: true,
  icon: null,
  cover: null,
  description: '',
  dashboard: null,
  progress: { new: 0, learning: 0, young: 0, mature: 0, suspended: 0 },
  counts: { new: 0, learning: 0, review: 0 },
  total: 0
})

// tree order, as decks() lists them
const decks: DeckInfo[] = [
  deck(1, 'Bonding', null, 10),
  deck(2, 'Reactions', null, 10),
  deck(3, 'Substitution', 2, 10),
  deck(4, 'SN2', 3, 10, 2),
  deck(5, 'Verbs', null, 20),
  deck(6, 'Imported', null, null)
]

const notes: NoteEntry[] = [
  {
    kind: 'folder',
    path: 'Organic Chemistry',
    name: 'Organic Chemistry',
    children: [
      { kind: 'folder', path: 'Organic Chemistry/Week 1', name: 'Week 1', children: [{ kind: 'note', path: 'Organic Chemistry/Week 1/Atoms.md', name: 'Atoms', modified: 1 }] },
      { kind: 'note', path: 'Organic Chemistry/Cheat sheet.md', name: 'Cheat sheet', modified: 2 }
    ]
  },
  { kind: 'folder', path: 'Spanish', name: 'Spanish', children: [] },
  { kind: 'folder', path: 'School', name: 'School', children: [{ kind: 'folder', path: 'School/Law', name: 'Law', children: [] }] },
  { kind: 'note', path: 'Inbox.md', name: 'Inbox', modified: 3 }
]

/** The tree as names, with the kind of each node, to compare at a glance. */
const shape = (nodes: SpaceNode[]): unknown[] =>
  nodes.map((n) => (n.kind === 'deck' ? [`deck ${n.deck.name}`, shape(n.children)] : n.kind === 'folder' ? [`folder ${n.entry.name}`, shape(n.children)] : `note ${n.entry.name}`))

const chemistry = { id: 10, notesFolder: 'Organic Chemistry' }
const spanish = { id: 20, notesFolder: 'Spanish' }
const law = { id: 30, notesFolder: 'School/Law' }

describe('spaceTree', () => {
  it('lists the space’s decks with their subdecks, then what is in its notes folder', () => {
    expect(shape(spaceTree(chemistry, decks, notes))).toEqual([
      ['deck Bonding', []],
      ['deck Reactions', [['deck Substitution', [['deck SN2', []]]]]],
      ['folder Week 1', ['note Atoms']],
      'note Cheat sheet'
    ])
  })

  it('mixes decks and notes in shared folders, preserving subdecks', () => {
    const filed = decks.map((d) => d.id === 2 ? { ...d, folderPath: 'Organic Chemistry/Week 1' } : d)
    expect(shape(spaceTree(chemistry, filed, notes))).toEqual([
      ['deck Bonding', []],
      ['folder Week 1', ['note Atoms', ['deck Reactions', [['deck Substitution', [['deck SN2', []]]]]]]],
      'note Cheat sheet'
    ])
    expect(notes[0].kind === 'folder' && notes[0].children).toHaveLength(2)
  })

  it('keeps decks visible when their folder is missing or belongs to another space', () => {
    for (const folderPath of ['Missing', 'Spanish']) {
      expect(shape(spaceTree(chemistry, decks.map((d) => ({ ...d, folderPath })), notes)))
        .toEqual(shape(spaceTree(chemistry, decks, notes)))
    }
  })

  it('finds a notes folder inside another folder, and is empty for a space with nothing in it', () => {
    expect(shape(spaceTree(spanish, decks, notes))).toEqual([['deck Verbs', []]])
    expect(spaceTree(law, decks, notes)).toEqual([])
    expect(spaceTree({ id: 99, notesFolder: 'Missing' }, decks, notes)).toEqual([])
  })
})

describe('outsideSpaces', () => {
  it('keeps the top-level decks and notes-folder entries no space holds', () => {
    const outside = outsideSpaces([chemistry, spanish, law], decks, notes)
    expect(outside.decks.map((d) => d.name)).toEqual(['Imported'])
    expect(outside.notes.map((n) => n.path)).toEqual(['Inbox.md'])
  })

  it('counts a deck whose space is gone as outside', () => {
    expect(outsideSpaces([spanish], decks, []).decks.map((d) => d.name)).toEqual(['Bonding', 'Reactions', 'Imported'])
  })
})

describe('space helpers', () => {
  it('makes a folder name the file system takes', () => {
    expect(folderName('Bio/Chem: Part 1?')).toBe('Bio-Chem- Part 1-')
    expect(folderName('..hidden')).toBe('hidden')
    expect(folderName(' / ')).toBe('-')
    expect(folderName('...')).toBe('Space')
  })

  it('takes two initials', () => {
    expect([initials('Organic Chemistry'), initials('spanish'), initials('Constitutional Law of Europe')]).toEqual(['OC', 'SP', 'CL'])
  })

  it('counts whole days to the exam', () => {
    const today = new Date(2026, 10, 14, 23, 30)
    expect([daysUntil('2026-11-14', today), daysUntil('2026-12-13', today), daysUntil('2026-11-10', today)]).toEqual([0, 29, -4])
  })

  it('shares learned cards among the active ones, and estimates minutes', () => {
    expect(learnedShare({ new: 2, learning: 1, young: 3, mature: 4, suspended: 50 })).toBe(0.7)
    expect(learnedShare({ new: 0, learning: 0, young: 0, mature: 0, suspended: 3 })).toBe(0)
    expect([studyMinutes(0), studyMinutes(1), studyMinutes(18)]).toEqual([0, 1, 6])
  })

  it('picks the space with the most cards due, and the space of a note', () => {
    const a = { name: 'a', counts: { new: 1, learning: 0, review: 2 } }
    const b = { name: 'b', counts: { new: 0, learning: 4, review: 0 } }
    const none = { name: 'none', counts: { new: 0, learning: 0, review: 0 } }
    expect(busiestSpace([a, b, none])?.name).toBe('b')
    expect(busiestSpace([none])).toBeUndefined()
    const due = (d: DeckInfo, review: number): DeckInfo => ({ ...d, counts: { new: 0, learning: 0, review } })
    const withDue = [due(decks[0], 2), due(decks[1], 5), due(decks[2], 9), due(decks[4], 7)]
    expect(busiestDeck({ deckIds: [1, 2] }, withDue)?.name).toBe('Reactions')
    expect(busiestDeck({ deckIds: [6] }, withDue)).toBeUndefined()
    expect(spaceOfNote([chemistry, spanish], 'Spanish/Verbs.md')).toBe(spanish)
    expect(spaceOfNote([chemistry, spanish], 'Spanish.md')).toBeUndefined()
  })
})
