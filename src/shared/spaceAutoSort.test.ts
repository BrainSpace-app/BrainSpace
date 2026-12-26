import { describe, expect, it } from 'vitest'
import type { DeckInfo } from './api'
import type { ContentNode } from './folders'
import { filesAreRead, groupForKind, reviseSpace, sortNewIn } from './spaceAutoSort'
import { fromFileSpace, toFileSpace } from './spaceFile'
import { hasSeenWithin, rememberShown, withoutAutomatic } from './spaceSeen'
import { changesLayout, revert } from './spaceUndo'
import {
  DEFAULT_SPACE_DEFAULTS,
  generateSpace,
  newGroup,
  newModule,
  onlyStarterGroup,
  readSpaceDefaults,
  readSpaces,
  relocateSpaces,
  unsorted,
  type Space,
  type SpaceGroup
} from './spaces'

const deck = (id: number): ContentNode => ({ kind: 'deck', deck: { id, name: `Deck ${id}` } as DeckInfo, children: [] })
const note = (path: string): ContentNode => ({ kind: 'note', entry: { kind: 'note', path, name: path } })
const folder = (path: string): ContentNode => ({ kind: 'folder', entry: { kind: 'folder', path, name: path, children: [] }, children: [] })
const space = (groups: SpaceGroup[], seen: string[] = []): Space => ({ color: 'sky', pattern: 'dots', seen, groups })
const fresh = (): Space => generateSpace([], DEFAULT_SPACE_DEFAULTS)
const layout = (s: Space): [string, string[]][] =>
  s.groups.map((g) => [g.title, g.modules.map((m) => (m.kind === 'deck' ? `deck ${m.deckId}` : 'path' in m ? m.path : m.kind))])
const without = (s: Space, id: string): Space => ({ ...s, groups: s.groups.map((g) => ({ ...g, modules: g.modules.filter((m) => m.id !== id) })) })
const decks = (...ids: number[]) => ids.map((deckId) => newModule({ kind: 'deck', deckId }))
const stats = () => newModule({ kind: 'stats' })

describe('where a new item goes', () => {
  it('goes to the standard groups, made in their usual order', () => {
    const files = ['S/Slides.pdf', 'S/Data.csv']
    const sorted = sortNewIn(fresh(), [note('S/A.md'), deck(1), folder('S/Week 1')], files, true)
    expect(layout(sorted)).toEqual([
      ['Overview', ['stats']],
      ['Decks', ['deck 1']],
      ['Folders', ['S/Week 1']],
      ['Notes', ['S/A.md']],
      ['PDFs', files]
    ])
  })

  it('prefers the group with the standard title, then the one that mostly holds the kind', () => {
    const titled = newGroup('decks ')
    const words = newGroup('Words', decks(1, 2))
    const mixed = newGroup('Week 1', [...decks(3), newModule({ kind: 'note', path: 'S/A.md' })])
    expect(groupForKind([words, titled], 'deck')).toBe(titled)
    expect(groupForKind([mixed, words], 'deck')).toBe(words)
    expect(groupForKind([mixed], 'deck')).toBeUndefined()
    expect(groupForKind([newGroup('Empty'), newGroup('Numbers', [stats()])], 'deck')).toBeUndefined()
  })

  it('knows the groups of a lecture', () => {
    const lecture = space(['SLIDES', 'Decks', 'Notes', 'To-dos', 'Exam'].map((title) => newGroup(title)))
    expect(layout(sortNewIn(lecture, [deck(1), note('S/A.md')], ['S/1.pdf', 'S/2.pptx'], true))).toEqual([
      ['SLIDES', ['S/1.pdf', 'S/2.pptx']],
      ['Decks', ['deck 1']],
      ['Notes', ['S/A.md']],
      ['To-dos', []],
      ['Exam', []]
    ])
  })

  it('knows the groups of a language', () => {
    const language = space([newGroup('vocabulary'), newGroup('Grammar'), newGroup('Statistics', [stats()])])
    expect(layout(sortNewIn(language, [deck(1), note('S/A.md')], [], true))).toEqual([
      ['vocabulary', ['deck 1']],
      ['Grammar', ['S/A.md']],
      ['Statistics', ['stats']]
    ])
  })

  it('puts an exact standard title before a template one, which must not hold only other things', () => {
    const slides = newGroup('Slides')
    const pdfs = newGroup('PDFs')
    expect(groupForKind([slides, pdfs], 'file')).toBe(pdfs)
    expect(groupForKind([newGroup('Grammar', decks(1))], 'note')).toBeUndefined()
  })

  it('leaves the arrangement as it is and keeps a folded group folded', () => {
    const group = { ...newGroup('Decks', decks(2, 1)), collapsed: true }
    const [sorted] = sortNewIn(space([group]), [deck(1), deck(2), deck(3)], [], true).groups
    expect(sorted.collapsed).toBe(true)
    expect(sorted.modules.slice(0, 2)).toEqual(group.modules)
    expect(sorted.modules).toHaveLength(3)
  })

  it('ends the starter of an empty space with the first deck', () => {
    expect(onlyStarterGroup(sortNewIn(fresh(), [], [], true).groups)).toBe(true)
    const sorted = sortNewIn(fresh(), [deck(1)], [], true)
    expect(onlyStarterGroup(sorted.groups)).toBe(false)
    expect(layout(sorted)).toEqual([['Overview', ['stats']], ['Decks', ['deck 1']]])
  })
})

describe('what counts as new', () => {
  it('leaves what already waited in a space from before, and sorts in what comes after', () => {
    const old = readSpaces({ S: { color: 'sky', pattern: 'dots', groups: [newGroup('Mine', decks(1))] } }).S
    expect(old.seen).toBeUndefined()
    const first = sortNewIn(old, [deck(1), deck(2)], ['S/A.pdf'], true)
    expect(first.groups).toEqual(old.groups)
    expect(unsorted(first, [deck(1), deck(2)], ['S/A.pdf'])).toHaveLength(2)
    expect(layout(sortNewIn(first, [deck(1), deck(2), deck(3)], ['S/A.pdf'], true))).toEqual([['Mine', ['deck 1', 'deck 3']]])
  })

  it('does not bring back what was removed, also when it was removed right after it was added', () => {
    const before = space([newGroup('Decks', decks(1))])
    const removed = rememberShown(without(before, before.groups[0].modules[0].id), before)
    expect(sortNewIn(removed, [deck(1)], [], true)).toBe(removed)
    expect(unsorted(removed, [deck(1)])).toHaveLength(1)
  })

  it('keeps the place of an item that is missing for a while, placed or removed', () => {
    const sorted = sortNewIn(space([]), [deck(1), note('S/A.md')], [], true)
    const removed = without(sorted, 'auto:note:S/A.md')
    expect(sortNewIn(removed, [], [], true)).toBe(removed)
    expect(sortNewIn(removed, [deck(1), note('S/A.md')], [], true)).toBe(removed)
  })

  it('remembers what comes while it is off, so turning it on moves nothing', () => {
    const off = sortNewIn(space([]), [deck(1)], [], false)
    expect(off.groups).toEqual([])
    expect(sortNewIn(off, [deck(1)], [], true)).toBe(off)
  })

  it('reads the setting as on unless it was turned off, and broken memories without failing', () => {
    expect(readSpaceDefaults({ color: 'sky' }).autoSort).toBe(true)
    expect(readSpaceDefaults({ autoSort: 'no' }).autoSort).toBe(true)
    expect(readSpaceDefaults({ autoSort: false }).autoSort).toBe(false)
    const read = readSpaces({ A: { groups: [], seen: {} }, B: { groups: [], seen: ['deck:2', 3, null, 'deck:2', 'deck:1'] } })
    expect(read.A.seen).toBeUndefined()
    expect(read.B.seen).toEqual(['deck:1', 'deck:2'])
    expect(readSpaces(JSON.parse(JSON.stringify(read)))).toEqual(read)
  })
})

describe('no duplicates', () => {
  it('gives the same result on two devices, and changes nothing the second time', () => {
    const children = [deck(1), note('S/A.md')]
    const start = fresh()
    const one = sortNewIn(start, children, [], true)
    expect(sortNewIn(start, children, [], true)).toEqual(one)
    expect(sortNewIn(one, children, [], true)).toBe(one)
  })

  it('drops a second copy of an automatic widget when it is read', () => {
    const sorted = sortNewIn(space([newGroup('Decks')]), [deck(1)], [], true)
    const doubled = { ...sorted, groups: [...sorted.groups, { ...newGroup('More'), modules: sorted.groups[0].modules }] }
    expect(layout(readSpaces({ S: doubled }).S)).toEqual([['Decks', ['deck 1']], ['More', []]])
  })

  it('gives a new file at the old path of a renamed one an id of its own', () => {
    const renamed = relocateSpaces({ S: sortNewIn(space([]), [note('S/A.md')], [], true) }, 'S/A.md', 'S/B.md').S
    const [group] = sortNewIn(renamed, [note('S/A.md'), note('S/B.md')], [], true).groups
    expect(group.modules.map((m) => m.id)).toEqual(['auto:note:S/A.md', 'auto:note:S/A.md#2'])
  })

  it('makes a group of its own when an automatic one was renamed and holds other things now', () => {
    const [group] = sortNewIn(space([]), [deck(1)], [], true).groups
    const reused = { ...group, title: 'Reading', modules: [newModule({ kind: 'note', path: 'S/A.md' })] }
    const sorted = sortNewIn(space([reused]), [deck(2)], [], true)
    expect(sorted.groups.map((g) => g.id)).toEqual(['auto:group:Decks', 'auto:group:Decks#2'])
  })

  it('takes the automatic widget away for one added by hand, with the group it leaves empty', () => {
    const sorted = sortNewIn(space([newGroup('Mine')]), [deck(1)], [], true)
    expect(layout(withoutAutomatic(sorted, { kind: 'deck', deckId: 1 }))).toEqual([['Mine', []]])
    expect(layout(withoutAutomatic(sorted, { kind: 'deck', deckId: 1 }, 'auto:group:Decks'))).toEqual([['Mine', []], ['Decks', []]])
    expect(withoutAutomatic(sorted, { kind: 'deck', deckId: 2 })).toBe(sorted)
  })
})

describe('moves and renames', () => {
  it('keeps one widget when the new path was sorted in before the rename was known', () => {
    const mine = space([newGroup('Mine', [newModule({ kind: 'note', path: 'S/A.md' })])], ['note:S/A.md'])
    const early = sortNewIn(mine, [note('S/B.md')], [], true)
    expect(early.groups.flatMap((g) => g.modules)).toHaveLength(2)
    const renamed = relocateSpaces({ S: early }, 'S/A.md', 'S/B.md').S
    expect(layout(renamed)).toEqual([['Mine', ['S/B.md']]])
    expect(renamed.groups[0].modules[0].id).toBe(mine.groups[0].modules[0].id)
  })

  it('keeps a removed item removed when it is renamed or its space moves', () => {
    const removed = space([newGroup('Mine')], ['deck:1', 'file:S/a.pdf', 'folder:S/Week'])
    const early = sortNewIn(removed, [], ['S/b.pdf'], true)
    expect(layout(relocateSpaces({ S: early }, 'S/a.pdf', 'S/b.pdf').S)).toEqual([['Mine', []]])
    const moved = relocateSpaces({ S: removed }, 'S', 'Uni/S')['Uni/S']
    expect(moved.seen).toEqual(['deck:1', 'file:Uni/S/a.pdf', 'folder:Uni/S/Week'])
    expect(sortNewIn(moved, [deck(1), folder('Uni/S/Week')], ['Uni/S/a.pdf'], true)).toBe(moved)
  })

  it('forgets what went to the Trash, so that a new file of that name is new', () => {
    const after = relocateSpaces({ S: space([], ['file:S/a.pdf', 'file:S/ab.pdf']) }, 'S/a.pdf', null).S
    expect(after.seen).toEqual(['file:S/ab.pdf'])
    expect(hasSeenWithin(after, 'S/ab.pdf')).toBe(true)
    expect(hasSeenWithin(after, 'S/a.pdf')).toBe(false)
  })
})

describe('undo, files and saving', () => {
  it('is no change of the layout to remember something, and undo keeps what was sorted in', () => {
    const before = space([newGroup('Mine', [...decks(1), stats()])])
    expect(changesLayout(before, { ...before, seen: ['deck:1'] })).toBe(false)
    const after = without(before, before.groups[0].modules[0].id)
    const sorted = sortNewIn(rememberShown(after, before), [deck(1), deck(2)], [], true)
    const undone = revert(sorted, before, after)
    expect(layout(undone)).toEqual([['Mine', ['deck 1', 'stats']], ['Decks', ['deck 2']]])
    expect(undone.seen).toEqual(['deck:1', 'deck:2'])
  })

  it('leaves the memory out of a space file and does not take one from it', () => {
    const file = toFileSpace(space([], ['deck:1', 'file:S/a.pdf']), 'S', new Map(), () => null)
    expect('seen' in file).toBe(false)
    expect(fromFileSpace({ ...file, seen: ['deck:5'] }, () => null, () => null, () => null)?.seen).toBeUndefined()
  })

  it('waits until the files are read, and writes only what changed', () => {
    const pdf: ContentNode = { kind: 'pdf', entry: { kind: 'pdf', path: 'S/a.pdf', name: 'a' } }
    expect(filesAreRead([deck(1), pdf], [])).toBe(false)
    expect(filesAreRead([deck(1), pdf], ['S/a.pdf'])).toBe(true)
    const spaces = { S: space([]) }
    expect(reviseSpace(spaces, 'S', (s) => s)).toBe(spaces)
    expect(reviseSpace(spaces, 'Gone', () => space([]))).toBe(spaces)
    expect(reviseSpace(spaces, 'S', (s) => ({ ...s, color: 'mint' })).S.color).toBe('mint')
  })
})

it('never sorts something new into a private group', () => {
  const mine: SpaceGroup = { ...newGroup('Decks', decks(1)), private: true }
  const sorted = sortNewIn(space([mine], ['deck:1']), [deck(1), deck(2)], [], true)
  expect(sorted.groups[0]).toEqual(mine)
  expect(layout(sorted)).toEqual([['Decks', ['deck 1']], ['Decks', ['deck 2']]])
})
