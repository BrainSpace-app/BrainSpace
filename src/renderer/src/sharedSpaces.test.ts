import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { DeckInfo } from '../../shared/api'
import type { NoteEntry } from '../../shared/notes'
import type { SharedSpaceSummary } from '../../shared/sharedSpaces'
import { crossingMessage, isPrivateFolder, placeItems, placeOf, placePath, placeSeveral, sharedLabel, spaceToShare, withoutPrivate, withPlaceNames, type PlacedItem } from './sharedSpaces'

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
  expect(labels(note('Uni/Algebra/Week 1.md'))).toEqual(['Only for me'])
  expect(labels({ kind: 'deck', folder: 'Uni/Algebra' })).toEqual(['Only for me'])
  expect(labels(note('Uni/Algebra/Private/Week 1.md'))).toEqual(['Share with everyone here'])
  expect(labels({ kind: 'deck', folder: 'Uni/Algebra/Private' })).toEqual(['Share with everyone here'])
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

it('treats a private folder the same however it is written', async () => {
  const path = 'Uni/Algebra/private'
  noteTree.mockResolvedValue([folder('Uni', [folder('Uni/Algebra', [folder('Uni/Algebra/Week 1'), folder(path)])])])
  const moveTo = vi.fn()
  await choose(note('Uni/Algebra/Week 1.md'), moveTo)
  expect(createNoteFolder).not.toHaveBeenCalled()
  expect(moveTo).toHaveBeenCalledWith(path)
  expect(isPrivateFolder([space()], path)).toBe(true)
  expect(isPrivateFolder([space()], `${path}/Week 1`)).toBe(false)
  expect(isPrivateFolder([space()], 'Uni/Algebra/Week 1/private')).toBe(false)
  expect(labels({ kind: 'folder', path })).toEqual([])
  expect(placePath([space()], `${path}/Week 1/Plan.md`)).toBe('Uni/Algebra/Only for me/Week 1/Plan.md')
})

it('shares a deck that has people of its own on its own, also inside a shared space', async () => {
  const syncDeckSharedAlone = vi.fn(() => Promise.resolve(true))
  vi.stubGlobal('window', { api: { syncDeckSharedAlone } })
  const deck = { id: 7, folderPath: 'Uni/Algebra/Week 1' }
  expect(await spaceToShare([space()], deck)).toBeNull()
  expect(syncDeckSharedAlone).toHaveBeenCalledWith(7)
  syncDeckSharedAlone.mockResolvedValue(false)
  expect(await spaceToShare([space()], deck)).toBe('Uni/Algebra')
  syncDeckSharedAlone.mockClear()
  expect(await spaceToShare([space()], { id: 7, folderPath: 'Uni/Algebra/Private' })).toBeNull()
  expect(syncDeckSharedAlone).not.toHaveBeenCalled()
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

it('shows “Only for me” in paths of a shared space only', () => {
  const paths = ['Uni/Algebra/Private', 'Uni/Algebra/Private/Week 1/Plan.md', 'Uni/Algebra/Week 1/Private', 'Uni/Private/Plan.md']
  expect(paths.map((path) => placePath([space()], path))).toEqual(['Uni/Algebra/Only for me', 'Uni/Algebra/Only for me/Week 1/Plan.md', 'Uni/Algebra/Week 1/Private', 'Uni/Private/Plan.md'])
})

it('finds where a deck is through the decks above it', () => {
  const decks = [
    { id: 1, parentId: null, folderPath: 'Uni/Algebra/Private' },
    { id: 2, parentId: 1, folderPath: null },
    { id: 3, parentId: 2, folderPath: null }
  ] as DeckInfo[]
  expect(placeOf(decks, { kind: 'deck', id: 3 })).toBe('Uni/Algebra/Private')
  expect(placeOf(decks, { kind: 'note', path: 'Plan.md' })).toBe('Plan.md')
  expect(placeOf(decks, { kind: 'deck', id: 9 })).toBeNull()
})

it('says what an export leaves out, except for a folder without a shared space', () => {
  expect(withoutPrivate([space()], 'Uni')).toBe(', without “Only for me”')
  expect(withoutPrivate([space()], 'Uni/Algebra')).toBe(', without “Only for me”')
  expect(withoutPrivate([space()], 'Uni/Algebra/Private')).toBe('')
  expect(withoutPrivate([space()], 'Uni/Physics')).toBe('')
})

it('says in one line what the others lose or get, and nothing when neither changes', () => {
  const here = 'Uni/Algebra/Week 1.md'
  const kept = 'Uni/Algebra/Private/Week 1.md'
  const say = (what: string | number, from: (string | null)[], to: string, role?: SharedSpaceSummary['role']): string | null => crossingMessage([space(role)], what, from, to)
  expect(say('Week 1', [here], 'Uni/Algebra/Private')).toBe('“Week 1” is only for you now. The others no longer have it.')
  expect(say(2, [here, here], 'Uni/Algebra/Private')).toBe('2 items are only for you now. The others no longer have them.')
  expect(say('Week 1', [here], 'Uni/Algebra/Private', 'read')).toBe('“Week 1” is only for you now')
  expect(say('Week 1', [kept], 'Uni/Algebra/Week 2')).toBe('“Week 1” is shared with everyone here')
  expect(say('Week 1', [kept], 'Uni/Algebra', 'read')).toBeNull()
  expect(say('Week 1', [here], 'Uni/Algebra/Week 2')).toBeNull()
  expect(say('Plan', ['Uni/Plan.md'], 'Uni/Algebra/Private')).toBeNull()
  expect(say(2, [here, kept], 'Uni/Algebra/Private')).toBeNull()
  expect(say('Deck', [null], '')).toBeNull()
})

it('names the space for several items only when they are of more than one', () => {
  const other = { ...space(), doc: 's-11111111', path: 'Uni/Physics' }
  const several = (...paths: string[]): string[] => placeSeveral([space(), other], paths.map((path) => ({ item: note(path), is: path })), notify, () => {}).map(([label]) => label)
  expect(several('Uni/Algebra/a.md', 'Uni/Algebra/b.md', 'Uni/Algebra/Private/c.md')).toEqual(['Keep 2 items only for me', 'Share 1 item with everyone here'])
  expect(several('Uni/Algebra/a.md', 'Uni/Physics/b.md')).toEqual(['Keep 1 item only for me in “Algebra”', 'Keep 1 item only for me in “Physics”'])
})
