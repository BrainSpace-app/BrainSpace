import { expect, it } from 'vitest'
import type { DeckInfo } from '../../shared/api'
import { between, outermost, toggled, type Chosen } from './treeSelection'

const decks = [
  { id: 1, parentId: null, folderPath: 'Uni/Week 1' },
  { id: 2, parentId: 1, folderPath: null },
  { id: 3, parentId: null, folderPath: null }
] as DeckInfo[]

it('adds and takes away one item, and selects from one item to another in both directions', () => {
  expect([...toggled(new Set(['a']), 'b')]).toEqual(['a', 'b'])
  expect([...toggled(new Set(['a', 'b']), 'a')]).toEqual(['b'])
  expect([...between(['a', 'b', 'c', 'd'], 'c', 'a')]).toEqual(['a', 'b', 'c'])
  expect([...between(['a', 'b'], null, 'b')]).toEqual(['b'])
  expect([...between(['a', 'b'], 'gone', 'b')]).toEqual(['b'])
})

it('moves what is in a selected folder or deck only with it', () => {
  const folder: Chosen = { kind: 'folder', path: 'Uni/Week 1' }
  const note: Chosen = { kind: 'note', path: 'Uni/Week 1/A.md' }
  const other: Chosen = { kind: 'note', path: 'Uni/Week 10/A.md' }
  const deck = (id: number): Chosen => ({ kind: 'deck', id })
  expect(outermost([folder, note, other, deck(1), deck(2), deck(3)], decks)).toEqual([folder, other, deck(3)])
  expect(outermost([deck(1), deck(2)], decks)).toEqual([deck(1)])
})
