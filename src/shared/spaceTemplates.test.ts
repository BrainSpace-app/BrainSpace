import { describe, expect, it } from 'vitest'
import { DEFAULT_SPACE_DEFAULTS, generateSpace, newGroup, newModule, readSpaces, type Space, type SpaceModuleKind } from './spaces'
import { applyTemplate, SPACE_TEMPLATES, type SpaceTemplate, type SpaceTemplateId } from './spaceTemplates'
import { revert } from './spaceUndo'

const template = (id: SpaceTemplateId): SpaceTemplate => SPACE_TEMPLATES.find((t) => t.id === id)!
const fresh = (): Space => generateSpace([], DEFAULT_SPACE_DEFAULTS)
const layout = (space: Space): [string, string[]][] => space.groups.map((g) => [g.title, g.modules.map((m) => m.kind)])
const ids = (space: Space): string[] =>
  space.groups.flatMap((g) => [g.id, ...g.modules.flatMap((m) => [m.id, ...(m.kind === 'todo' ? m.items.map((i) => i.id) : [])])])
const own = (...groups: Space['groups']): Space => ({ color: 'mint', pattern: 'grid', icon: 'Globe', groups })

const content: SpaceModuleKind[] = [
  { kind: 'deck', deckId: 1 },
  { kind: 'folder', path: 'Bio/Week 1' },
  { kind: 'note', path: 'Bio/Cells.md' },
  { kind: 'file', path: 'Bio/Slides.pdf' }
]

describe('space templates', () => {
  it('puts the groups of the template in the place of the starter of an empty space', () => {
    expect(layout(applyTemplate(fresh(), template('lecture'), []))).toEqual([
      ['Slides', []],
      ['Decks', []],
      ['Notes', []],
      ['To-dos', ['todo']],
      ['Exam', ['exam', 'calendar']]
    ])
    expect(layout(applyTemplate(fresh(), template('empty'), []))).toEqual([['Things', []]])
  })

  it('puts what is in the folder into the matching groups and leaves the rest out', () => {
    const start = own()
    const space = applyTemplate(start, template('lecture'), content)
    expect(layout(space).slice(0, 3)).toEqual([
      ['Slides', ['file']],
      ['Decks', ['deck']],
      ['Notes', ['note']]
    ])
    expect(space.groups.flatMap((g) => g.modules).some((m) => m.kind === 'folder')).toBe(false)
    expect(space).toMatchObject({ color: 'mint', pattern: 'grid', icon: 'Globe' })
    expect(start.groups).toEqual([])
  })

  it('keeps the statistics of a space whose folder has content', () => {
    expect(layout(applyTemplate(fresh(), template('exam'), content))[0]).toEqual(['Overview', ['stats']])
  })

  it.each(SPACE_TEMPLATES)('changes nothing when $name is applied again', (t) => {
    const once = applyTemplate(fresh(), t, content)
    expect(applyTemplate(once, t, content)).toBe(once)
    const empty = applyTemplate(fresh(), t, [])
    expect(applyTemplate(empty, t, [])).toBe(empty)
  })

  it('adds only the groups that are missing and leaves the widgets of the user alone', () => {
    const decks = { ...newGroup('decks ', [newModule({ kind: 'deck', deckId: 1 }), newModule({ kind: 'text', html: 'Mine' })]), collapsed: true }
    const pdfs = newGroup('PDFs', [newModule({ kind: 'file', path: 'Bio/Slides.pdf' })])
    const space = applyTemplate(own(decks, pdfs), template('lecture'), [...content, { kind: 'deck', deckId: 2 }, { kind: 'deck', deckId: 2 }])
    expect(space.groups.map((g) => g.title)).toEqual(['decks ', 'PDFs', 'Notes', 'To-dos', 'Exam'])
    expect(space.groups[0].modules.slice(0, 2)).toEqual(decks.modules)
    expect(space.groups[0].modules[2]).toMatchObject({ kind: 'deck', deckId: 2 })
    expect(space.groups[0].modules).toHaveLength(3)
    expect(space.groups[0].collapsed).toBe(false)
    expect(space.groups[1]).toBe(pdfs)
  })

  it('does not repeat content that a group of another name shows', () => {
    const mine = newGroup('Week 1', content.map(newModule))
    const space = applyTemplate(own(mine), template('lecture'), content)
    expect(space.groups[0]).toBe(mine)
    expect(space.groups.slice(1, 4).every((g) => g.modules.length === 0)).toBe(true)
  })

  it.each(SPACE_TEMPLATES)('gives everything in $name a new id each time', (t) => {
    const all = [applyTemplate(own(), t, content), applyTemplate(own(), t, content)].flatMap(ids)
    expect(new Set(all).size).toBe(all.length)
  })

  it.each(SPACE_TEMPLATES)('reads $name back as it was stored', (t) => {
    const spaces = { Bio: applyTemplate(own(), t, content), Empty: applyTemplate(fresh(), t, []) }
    const read = readSpaces(JSON.parse(JSON.stringify(spaces)))
    expect(read).toEqual(spaces)
    expect(applyTemplate(read.Bio, t, content)).toBe(read.Bio)
  })

  it.each(SPACE_TEMPLATES)('puts nothing of $name into a private group', (t) => {
    const mine = t.groups.map((wanted) => ({ ...newGroup(wanted.title), private: true as const }))
    expect(applyTemplate(own(...mine), t, content).groups.slice(0, mine.length)).toEqual(mine)
  })

  it.each(SPACE_TEMPLATES)('can take $name back', (t) => {
    const filled = own(newGroup('Decks', [newModule({ kind: 'deck', deckId: 9 })]))
    for (const [before, items] of [[filled, content], [fresh(), []]] as const) {
      const after = applyTemplate(before, t, items)
      expect(revert(after, before, after)).toEqual(before)
    }
  })
})
