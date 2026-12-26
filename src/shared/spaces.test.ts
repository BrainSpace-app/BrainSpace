import { describe, expect, it } from 'vitest'
import type { DeckInfo } from './api'
import { contentTree } from './folders'
import type { NoteEntry } from './notes'
import { COLUMNS, DEFAULT_SPACE_DEFAULTS, decksOfGroup, generateSpace, moveModule, nameOfPluginId, newGroup, newModule, onlyStarterGroup, readSpaceDefaults, readSpaces, relocateSpaces, unsorted, type Space } from './spaces'

const deck = (id: number, name: string, folderPath: string | null): DeckInfo => ({
  id,
  name,
  parentId: null,
  folderPath,
  path: name,
  depth: 0,
  showQuestionWithAnswer: true,
  icon: null,
  cover: null,
  description: '',
  dashboard: null,
  progress: { new: 0, learning: 0, young: 0, mature: 0, suspended: 0 },
  counts: { new: 0, learning: 0, review: 0 },
  total: 0
})

const notes: NoteEntry[] = [
  {
    kind: 'folder',
    path: 'Spanish',
    name: 'Spanish',
    children: [
      { kind: 'folder', path: 'Spanish/Week 1', name: 'Week 1', children: [] },
      { kind: 'note', path: 'Spanish/Verbs.md', name: 'Verbs' }
    ]
  }
]
const [spanish] = contentTree([deck(1, 'Grammar', 'Spanish'), deck(2, 'Vocabulary', 'Spanish')], notes)
const children = spanish.kind === 'folder' ? spanish.children : []

describe('spaces', () => {
  it('starts a space with an overview and a group each for the decks, folders and notes', () => {
    const space = generateSpace(children, DEFAULT_SPACE_DEFAULTS)
    expect(space.groups.map((g) => [g.title, g.modules.map((m) => m.kind)])).toEqual([
      ['Overview', ['stats']],
      ['Decks', ['deck', 'deck']],
      ['Folders', ['folder']],
      ['Notes', ['note']]
    ])
    expect(space.groups[2].modules[0].w).toBe(COLUMNS)
    expect(space).toMatchObject({ color: 'sky', pattern: 'dots' })
    expect(unsorted(space, children)).toEqual([])
  })

  it('lists what is in the folder but in no group, to be sorted in', () => {
    const space: Space = { color: 'plain', pattern: 'none', groups: [newGroup('Mine', [newModule({ kind: 'deck', deckId: 1 })])] }
    expect(unsorted(space, children)).toEqual([
      { kind: 'deck', deckId: 2 },
      { kind: 'folder', path: 'Spanish/Week 1' },
      { kind: 'note', path: 'Spanish/Verbs.md' }
    ])
  })

  it('reads only what it understands, and keeps a plug-in block whose plug-in is off', () => {
    const spaces = readSpaces({
      Spanish: {
        color: 'mint',
        pattern: 'grid',
        groups: [
          {
            id: 'g',
            title: 'Week 1',
            collapsed: true,
            modules: [
              { id: 'a', kind: 'deck', deckId: 3, w: 9 },
              { id: 'b', kind: 'plugin', pluginId: 'p', blockId: 'q' },
              { id: 'c', kind: 'todo', title: 'Read', items: [{ id: 'x', text: 'Chapter 1', done: true }, 'junk'] },
              { id: 'd', kind: 'video' },
              'junk'
            ]
          },
          'junk'
        ]
      },
      Broken: 5
    })
    expect(Object.keys(spaces)).toEqual(['Spanish'])
    const [group] = spaces.Spanish.groups
    expect(group).toMatchObject({ title: 'Week 1', collapsed: true })
    expect(group.modules.map((m) => m.id)).toEqual(['a', 'b', 'c'])
    expect(group.modules[0]).toMatchObject({ w: 4, collapsed: false })
    expect(group.modules[2]).toMatchObject({ items: [{ id: 'x', text: 'Chapter 1', done: true }] })
    expect(readSpaceDefaults({ color: 'neon', playful: false })).toEqual({ ...DEFAULT_SPACE_DEFAULTS, playful: false })
  })

  it('reads a link, embedded unless it says otherwise', () => {
    const spaces = readSpaces({
      Math: {
        groups: [
          {
            id: 'g',
            modules: [
              { id: 'a', kind: 'link', url: 'https://youtu.be/abcdefgh', title: 'Lecture 1' },
              { id: 'b', kind: 'link', url: 'https://example.org', embed: false }
            ]
          }
        ]
      }
    })
    expect(spaces.Math.groups[0].modules).toMatchObject([
      { kind: 'link', url: 'https://youtu.be/abcdefgh', title: 'Lecture 1', embed: true, w: 2 },
      { kind: 'link', url: 'https://example.org', title: '', embed: false }
    ])
  })

  it('follows a renamed folder with the space and what is in it, and drops the space of a trashed one', () => {
    const spaces: Record<string, Space> = {
      Spanish: { color: 'sky', pattern: 'dots', groups: [newGroup('Notes', [{ ...newModule({ kind: 'note', path: 'Spanish/Verbs.md' }), id: 'n' }])] },
      Other: { color: 'sun', pattern: 'none', groups: [] }
    }
    const moved = relocateSpaces(spaces, 'Spanish', 'Languages/Spanish')
    expect(Object.keys(moved).sort()).toEqual(['Languages/Spanish', 'Other'])
    expect(moved['Languages/Spanish'].groups[0].modules[0]).toMatchObject({ path: 'Languages/Spanish/Verbs.md' })
    expect(Object.keys(relocateSpaces(spaces, 'Spanish', null))).toEqual(['Other'])
  })

  it('moves a module before or after another one, and into another group', () => {
    const [a, b, c] = ['a', 'b', 'c'].map((id) => ({ ...newModule({ kind: 'stats' }), id }))
    const space: Space = { color: 'plain', pattern: 'none', groups: [{ ...newGroup('One', [a, b]), id: 'one' }, { ...newGroup('Two', [c]), id: 'two' }] }
    const ids = (s: Space): string[][] => s.groups.map((g) => g.modules.map((m) => m.id))
    expect(ids(moveModule(space, 'b', { group: 'one', before: 'a' }))).toEqual([['b', 'a'], ['c']])
    expect(ids(moveModule(space, 'a', { group: 'two', after: 'c' }))).toEqual([['b'], ['c', 'a']])
    expect(ids(moveModule(space, 'c', { group: 'one' }))).toEqual([['a', 'b', 'c'], []])
  })

  it('keeps a module when the target group is missing, and does not jump it to the top for a missing target', () => {
    const [a, b, c] = ['a', 'b', 'c'].map((id) => ({ ...newModule({ kind: 'stats' }), id }))
    const space: Space = { color: 'plain', pattern: 'none', groups: [{ ...newGroup('One', [a, b, c]), id: 'one' }] }
    const ids = (s: Space): string[][] => s.groups.map((g) => g.modules.map((m) => m.id))
    expect(moveModule(space, 'c', { group: 'gone' })).toBe(space)
    expect(moveModule(space, 'c', { group: 'one', before: 'c' })).toBe(space)
    expect(moveModule(space, 'c', { group: 'one', after: 'c' })).toBe(space)
    expect(ids(moveModule(space, 'a', { group: 'one', before: 'missing' }))).toEqual([['b', 'c', 'a']])
    expect(ids(moveModule(space, 'a', { group: 'one', after: 'missing' }))).toEqual([['b', 'c', 'a']])
  })
})

it('keeps the icon of a space by its name in Lucide, and leaves out one that is not a name', async () => {
  const { readSpaces } = await import('./spaces')
  const read = readSpaces({ A: { color: 'sky', pattern: 'dots', icon: 'FlaskConical', groups: [] }, B: { icon: '<svg>', groups: [] } })
  expect(read.A.icon).toBe('FlaskConical')
  expect(read.B).not.toHaveProperty('icon')
})

describe('the new modules', () => {
  it('reads the parts of the statistics and the buttons back, at their usual widths', () => {
    const made = ['tiles', 'counts', 'progress', 'study', 'forget'].map((kind) => newModule({ kind } as never))
    const space = readSpaces({ A: { color: 'sky', pattern: 'dots', groups: [{ id: 'g', title: 'G', collapsed: false, modules: made }] } }).A
    expect(space.groups[0].modules.map((m) => [m.kind, m.w])).toEqual([['tiles', 4], ['counts', 2], ['progress', 4], ['study', 1], ['forget', 1]])
  })

  it('reads the bookmarked cards module back, at the width of the space', () => {
    const made = [newModule({ kind: 'bookmarks' })]
    const space = readSpaces({ A: { color: 'sky', pattern: 'dots', groups: [{ id: 'g', title: 'G', collapsed: false, modules: made }] } }).A
    expect(space.groups[0].modules.map((m) => [m.kind, m.w])).toEqual([['bookmarks', 4]])
  })

  it('reads a calendar back at half the width, without events of its own', () => {
    const stored = { ...newModule({ kind: 'calendar' }), events: [{ id: 'e', kind: 'exam', title: 'Old', date: '2027-01-20', time: null }] }
    const space = readSpaces({ A: { color: 'sky', pattern: 'dots', groups: [{ id: 'g', title: 'G', collapsed: false, modules: [stored] }] } }).A
    expect(space.groups[0].modules).toEqual([{ id: stored.id, kind: 'calendar', w: 2, collapsed: false }])
  })

  it('finds the decks of a group: its deck modules and what is below its folder modules, each once', () => {
    const decks = [deck(1, 'A', 'Spanish'), deck(2, 'B', 'Spanish/Week 1'), deck(3, 'C', null)]
    const nodes = contentTree(decks, notes)
    const group = newGroup('Study', [newModule({ kind: 'deck', deckId: 3 }), newModule({ kind: 'folder', path: 'Spanish' }), newModule({ kind: 'deck', deckId: 1 }), newModule({ kind: 'stats' })])
    expect(decksOfGroup(group, nodes, decks).map((d) => d.id).sort()).toEqual([1, 2, 3])
    expect(decksOfGroup(newGroup('Empty'), nodes, decks)).toEqual([])
  })
})

it('marks the statistics a new space starts with, and nothing the learner added', () => {
  const fresh = generateSpace([], DEFAULT_SPACE_DEFAULTS)
  expect(onlyStarterGroup(fresh.groups)).toBe(true)
  expect(onlyStarterGroup([{ ...fresh.groups[0], id: 'own' }])).toBe(false)
  expect(onlyStarterGroup([...fresh.groups, newGroup('Plan')])).toBe(false)
  expect(onlyStarterGroup([{ ...fresh.groups[0], modules: [...fresh.groups[0].modules, newModule({ kind: 'stats' })] }])).toBe(false)
})

it('keeps the names of a plug-in widget, so that others see which plug-in they lack', () => {
  const named = { id: 'b', kind: 'plugin', pluginId: 'word-cloud', blockId: 'cloud', title: 'Words', pluginName: 'Cloud of words', w: 2, collapsed: false }
  const read = (module: object): unknown => readSpaces({ A: { color: 'sky', pattern: 'dots', groups: [{ id: 'g', title: '', collapsed: false, modules: [module] }] } }).A.groups[0].modules[0]
  expect(read(named)).toEqual(named)
  expect(read({ ...named, title: 7, pluginName: '' })).not.toHaveProperty('title')
  expect(read({ ...named, title: 7, pluginName: '' })).not.toHaveProperty('pluginName')
  expect(nameOfPluginId('word-cloud')).toBe('Word cloud')
})
