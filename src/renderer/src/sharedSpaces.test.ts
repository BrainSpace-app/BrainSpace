import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { NoteEntry } from '../../shared/notes'
import type { SharedSpaceSummary } from '../../shared/sharedSpaces'
import { placeItems, sharedLabel, withPlaceNames, type PlacedItem } from './sharedSpaces'

const space = (role: SharedSpaceSummary['role'] = 'write'): SharedSpaceSummary => ({
  doc: 's-00000000',
  path: 'Uni/Algebra',
  role,
  owner: 'ada',
  members: [
    { name: 'ada', role: 'owner', state: 'member', me: false, here: true },
    { name: 'bob', role, state: 'member', me: true, here: true },
    { name: 'cleo', role: 'read', state: 'invited', me: false, here: false }
  ]
})
const folder = (path: string, children: NoteEntry[] = []): NoteEntry => ({ kind: 'folder', path, name: path.split('/').at(-1)!, children })
const note = (path: string): PlacedItem => ({ kind: 'note', path })
const notify = vi.fn()
const createNoteFolder = vi.fn()
const noteTree = vi.fn()
const labels = (item: PlacedItem, role?: SharedSpaceSummary['role']): string[] => placeItems([space(role)], item, notify, () => {}).map(([label]) => label)

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('window', { api: { createNoteFolder, noteTree } })
})
afterEach(() => vi.unstubAllGlobals())

const choose = async (item: PlacedItem, moveTo: (folder: string) => void): Promise<void> => {
  placeItems([space()], item, notify, moveTo)[0][1]()
  await new Promise((resolve) => setTimeout(resolve))
}

it('offers to keep what is shared and to share what is kept', () => {
  expect(labels(note('Uni/Algebra/Week 1.md'))).toEqual(['Move to “Only for me”'])
  expect(labels({ kind: 'deck', folder: 'Uni/Algebra' })).toEqual(['Move to “Only for me”'])
  expect(labels(note('Uni/Algebra/Private/Week 1.md'))).toEqual(['Share with this space'])
  expect(labels({ kind: 'deck', folder: 'Uni/Algebra/Private' })).toEqual(['Share with this space'])
})

it('offers nothing for the space, its private folder, what is outside, and sharing by a reader', () => {
  expect(labels({ kind: 'folder', path: 'Uni/Algebra' })).toEqual([])
  expect(labels({ kind: 'folder', path: 'Uni/Algebra/Private' })).toEqual([])
  expect(labels(note('Uni/Physics/Plan.md'))).toEqual([])
  expect(labels({ kind: 'deck', folder: null })).toEqual([])
  expect(labels(note('Uni/Algebra/Private/Week 1.md'), 'read')).toEqual([])
})

it('makes the private folder before the first item goes into it', async () => {
  noteTree.mockResolvedValue([folder('Uni', [folder('Uni/Algebra')])])
  createNoteFolder.mockResolvedValue('Uni/Algebra/Private')
  const moveTo = vi.fn()
  await choose(note('Uni/Algebra/Week 1.md'), moveTo)
  expect(createNoteFolder).toHaveBeenCalledWith('Uni/Algebra', 'Private')
  expect(moveTo).toHaveBeenCalledWith('Uni/Algebra/Private')
})

it('uses the private folder that is there', async () => {
  noteTree.mockResolvedValue([folder('Uni', [folder('Uni/Algebra', [folder('Uni/Algebra/Private')])])])
  const moveTo = vi.fn()
  await choose(note('Uni/Algebra/Week 1.md'), moveTo)
  expect(createNoteFolder).not.toHaveBeenCalled()
  expect(moveTo).toHaveBeenCalledWith('Uni/Algebra/Private')
})

it('moves nothing when the private folder cannot be made', async () => {
  noteTree.mockResolvedValue([])
  createNoteFolder.mockRejectedValue(new Error('“Private” already exists'))
  const moveTo = vi.fn()
  await choose(note('Uni/Algebra/Week 1.md'), moveTo)
  expect(moveTo).not.toHaveBeenCalled()
  expect(notify).toHaveBeenCalledWith('“Private” already exists', 'error')
})

it('names only the private folder of a shared space “Only for me”', () => {
  const [uni] = withPlaceNames([folder('Uni', [folder('Uni/Algebra', [folder('Uni/Algebra/Private')]), folder('Uni/Private')])], [space()])
  const names = uni.kind === 'folder' ? uni.children.map((entry) => (entry.kind === 'folder' && entry.children[0]?.name) || entry.name) : []
  expect(names).toEqual(['Only for me', 'Private'])
})

it('counts the others, without those who did not answer yet', () => {
  expect(sharedLabel(space())).toBe('Shared with 1 person')
})
