import { describe, expect, it } from 'vitest'
import type { ContentNode } from '../../shared/folders'
import { DEFAULT_SPACE_DEFAULTS, withLook, type SpaceDefaults } from '../../shared/spaces'
import { SPACE_TEMPLATES } from '../../shared/spaceTemplates'
import type { NoteContents } from './noteContents'
import { designedSpace, namesIn, plannedSpace, spaceNameProblem, startingDesign, stepsFor, type SpaceDesign } from './spaceOnboarding'

const contents: NoteContents = {
  notes: [
    { kind: 'folder', path: 'Uni', name: 'Uni', children: [{ kind: 'folder', path: 'Uni/Art', name: 'Art', children: [] }] },
    { kind: 'note', path: 'Plan.md', name: 'Plan' }
  ],
  pdfs: [{ path: 'Uni/Guide.pdf', name: 'Guide.pdf' }] as NoteContents['pdfs'],
  files: [{ path: 'Readme', name: 'Readme', bytes: 1 }]
}

const children: ContentNode[] = [
  { kind: 'note', entry: { kind: 'note', path: 'Uni/Plan.md', name: 'Plan' } },
  { kind: 'file', entry: { kind: 'file', path: 'Uni/Slides.pptx', name: 'Slides.pptx' } }
]

const designed = (design: SpaceDesign, inFolder: readonly ContentNode[], defaults: SpaceDefaults) => designedSpace(plannedSpace(design.template, inFolder, defaults), design)

const template = (id: string) => SPACE_TEMPLATES.find((t) => t.id === id)!

describe('the name of a new space', () => {
  it('is checked against everything in its location', () => {
    expect(namesIn(contents, '')).toEqual(['Uni', 'Plan.md', 'Readme'])
    expect(namesIn(contents, 'Uni')).toEqual(['Art', 'Guide.pdf'])
    expect(namesIn(contents, 'Gone')).toEqual([])
  })

  it('must be new there, whatever its case, and allowed on every system', () => {
    expect(spaceNameProblem(' uni ', ['Uni'])).toContain('already exists')
    expect(spaceNameProblem('A/B', [])).toContain('cannot contain')
    expect(spaceNameProblem('  ', [])).toBe('Enter a name')
    expect(spaceNameProblem('NUL', [])).toContain('Windows')
    expect(spaceNameProblem('Biology', ['Uni'])).toBeNull()
  })
})

describe('the design of a new space', () => {
  it('starts with what is set for every space', () => {
    const defaults = { ...DEFAULT_SPACE_DEFAULTS, color: 'mint', pattern: 'grid' } as const
    const space = designed(startingDesign(defaults), [], defaults)
    expect(space).toMatchObject({ color: 'mint', pattern: 'grid', groups: [{ title: 'Overview' }] })
    expect(space).not.toHaveProperty('icon')
  })

  it('takes over the plug-in background of the defaults, and leaves it for a color', () => {
    const defaults = { ...DEFAULT_SPACE_DEFAULTS, background: 'plugin:papers/stars' }
    const design = startingDesign(defaults)
    expect(designed(design, [], defaults).background).toBe('plugin:papers/stars')
    expect(designed(withLook(design, { color: 'rose', pattern: 'waves' }), [], defaults)).not.toHaveProperty('background')
  })

  it('has the groups of the template in place of the standard ones', () => {
    const design = { ...startingDesign(DEFAULT_SPACE_DEFAULTS), icon: 'Atom', template: template('exam') }
    const space = designed(design, [], DEFAULT_SPACE_DEFAULTS)
    expect(space.icon).toBe('Atom')
    expect(space.groups.map((g) => g.title)).toEqual(['Exam', 'Progress', 'To-dos', 'Decks', 'Bookmarks'])
  })

  it('sorts what is in a folder into the groups of the template', () => {
    const space = designed({ ...startingDesign(DEFAULT_SPACE_DEFAULTS), template: template('lecture') }, children, DEFAULT_SPACE_DEFAULTS)
    const pathsOf = (title: string) => space.groups.find((g) => g.title === title)!.modules.map((m) => 'path' in m && m.path)
    expect(pathsOf('Slides')).toEqual(['Uni/Slides.pptx'])
    expect(pathsOf('Notes')).toEqual(['Uni/Plan.md'])
  })
})

it('asks for a name only when the folder is new', () => {
  expect(stepsFor({ kind: 'new', parent: '' }, false).map((s) => s.id)).toEqual(['name', 'icon', 'look', 'start', 'pace'])
  expect(stepsFor({ kind: 'folder', path: 'Uni' }, false).map((s) => s.id)).toEqual(['icon', 'look', 'start', 'pace'])
  expect(stepsFor({ kind: 'folder', path: 'Uni' }, true).map((s) => s.id)).toEqual(['icon', 'look', 'start', 'pace', 'plugins'])
})
