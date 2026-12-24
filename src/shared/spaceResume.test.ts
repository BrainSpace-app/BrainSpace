import { describe, expect, it } from 'vitest'
import type { DeckInfo } from './api'
import type { ContentNode } from './folders'
import { findPlace, folderOfPlace, readSpaceResume, relocateSpaceResume, rememberPlace, spacesAround, type SpaceResume } from './spaceResume'

const deck = (id: number, parentId: number | null, folderPath: string | null = null): DeckInfo => ({ id, parentId, folderPath, name: `Deck ${id}` }) as DeckInfo

describe('readSpaceResume', () => {
  it('reads nothing from a broken value', () => {
    for (const broken of [undefined, null, 'text', 3, [], [{ kind: 'deck', id: 1 }]]) expect(readSpaceResume(broken)).toEqual({})
  })

  it('leaves out broken and unknown places and keeps the others', () => {
    expect(
      readSpaceResume({ a: null, b: { kind: 'deck', id: '1' }, c: { kind: 'note' }, d: { kind: 'video', path: 'x' }, e: { kind: 'pdf', path: '' }, f: { kind: 'deck', id: 4 }, g: { kind: 'note', path: 'g/A.md' } })
    ).toEqual({ f: { kind: 'deck', id: 4 }, g: { kind: 'note', path: 'g/A.md' } })
  })
})

describe('the spaces a place belongs to', () => {
  it('are all spaces around it, nested ones too, and no folder that only starts alike', () => {
    const spaces = new Set(['Uni', 'Uni/Math', 'Uni/Ma', 'Other'])
    expect(spacesAround('Uni/Math/Week 1', spaces)).toEqual(['Uni', 'Uni/Math'])
    expect(spacesAround('', spaces)).toEqual([])
  })

  it('follow the folder of the top deck for a subdeck', () => {
    const decks = [deck(1, null, 'Uni/Math'), deck(2, 1), deck(3, 2), deck(4, 5), deck(5, 4)]
    expect(folderOfPlace({ kind: 'deck', id: 3 }, decks)).toBe('Uni/Math')
    expect(folderOfPlace({ kind: 'deck', id: 4 }, decks)).toBe('')
    expect(folderOfPlace({ kind: 'deck', id: 99 }, decks)).toBe('')
    expect(folderOfPlace({ kind: 'pdf', path: 'Uni/A.pdf' }, decks)).toBe('Uni')
  })
})

describe('rememberPlace', () => {
  it('sets every given space and changes nothing when they have the place already', () => {
    const before: SpaceResume = { Other: { kind: 'deck', id: 1 } }
    const next = rememberPlace(before, ['Uni', 'Uni/Math'], { kind: 'note', path: 'Uni/Math/A.md' })
    expect(Object.keys(next)).toEqual(['Other', 'Uni', 'Uni/Math'])
    expect(rememberPlace(next, ['Uni', 'Uni/Math'], { kind: 'note', path: 'Uni/Math/A.md' })).toBe(next)
  })
})

describe('relocateSpaceResume', () => {
  const resume: SpaceResume = {
    Uni: { kind: 'pdf', path: 'Uni/Math/A.pdf' },
    'Uni/Math': { kind: 'deck', id: 1 },
    Other: { kind: 'note', path: 'Other/B.md' }
  }

  it('follows a renamed folder in the spaces and in their places', () => {
    expect(relocateSpaceResume(resume, 'Uni/Math', 'Uni/Maths')).toEqual({
      Uni: { kind: 'pdf', path: 'Uni/Maths/A.pdf' },
      'Uni/Maths': { kind: 'deck', id: 1 },
      Other: resume.Other
    })
  })

  it('forgets what was trashed, and is the same when nothing is affected', () => {
    expect(relocateSpaceResume(resume, 'Uni/Math', null)).toEqual({ Other: resume.Other })
    expect(relocateSpaceResume(resume, 'Else', 'Elsewhere')).toBe(resume)
  })
})

describe('findPlace', () => {
  const nodes: ContentNode[] = [
    { kind: 'deck', deck: deck(1, null), children: [{ kind: 'deck', deck: deck(2, 1), children: [] }] },
    { kind: 'folder', entry: { kind: 'folder', path: 'Uni/W', name: 'W', children: [] }, children: [{ kind: 'pdf', entry: { kind: 'pdf', path: 'Uni/W/A.pdf', name: 'A.pdf' } }] }
  ]

  it('finds subdecks and files in subfolders, and nothing that is gone', () => {
    expect(findPlace(nodes, { kind: 'deck', id: 2 })).toMatchObject({ deck: { id: 2 } })
    expect(findPlace(nodes, { kind: 'pdf', path: 'Uni/W/A.pdf' })).toMatchObject({ kind: 'pdf' })
    expect(findPlace(nodes, { kind: 'deck', id: 3 })).toBeUndefined()
    expect(findPlace(nodes, { kind: 'note', path: 'Uni/W/A.pdf' })).toBeUndefined()
    expect(findPlace(nodes, undefined)).toBeUndefined()
  })
})
