import { describe, expect, it } from 'vitest'
import { changesLayout, describeChange, revert, typingKey } from './spaceUndo'
import { moveModule, withLook, type Space, type SpaceGroup, type SpaceModule } from './spaces'

const text = (id: string, html = id): SpaceModule => ({ id, kind: 'text', html, w: 2, collapsed: false })
const group = (id: string, modules: SpaceModule[], title = id): SpaceGroup => ({ id, title, collapsed: false, modules })
const space = (...groups: SpaceGroup[]): Space => ({ color: 'sky', pattern: 'dots', groups })
const layout = (s: Space): string[][] => s.groups.map((g) => [g.id, ...g.modules.map((m) => m.id)])
const title = (m: SpaceModule): string => m.id

describe('revert', () => {
  it('takes back adding, removing and moving modules', () => {
    const before = space(group('g', [text('a'), text('b'), text('c')]), group('h', [text('d')]))
    const added = { ...before, groups: [group('g', [text('a'), text('x'), text('b'), text('c')]), before.groups[1]] }
    expect(layout(revert(added, before, added))).toEqual(layout(before))
    const removed = { ...before, groups: [group('g', [text('a'), text('c')]), before.groups[1]] }
    expect(layout(revert(removed, before, removed))).toEqual(layout(before))
    const moved = moveModule(before, 'a', { group: 'h', after: 'd' })
    expect(layout(revert(moved, before, moved))).toEqual(layout(before))
  })

  it('keeps what changed since: folds, other modules, and paths that followed a rename', () => {
    const before = space(group('g', [text('a'), { id: 'n', kind: 'note', path: 'Course/Old/n.md', w: 2, collapsed: false }]), group('h', []))
    const after = moveModule(before, 'a', { group: 'h' })
    const since: Space = {
      ...after,
      groups: [
        { ...after.groups[0], collapsed: true, modules: [{ ...after.groups[0].modules[0], path: 'Course/New/n.md' } as SpaceModule, text('later')] },
        after.groups[1]
      ]
    }
    const undone = revert(since, before, after)
    expect(layout(undone)).toEqual([
      ['g', 'a', 'n', 'later'],
      ['h']
    ])
    expect(undone.groups[0].collapsed).toBe(true)
    expect(undone.groups[0].modules[1]).toMatchObject({ path: 'Course/New/n.md' })
  })

  it('gives a module its old text, width or title, and leaves the space as it is now alone', () => {
    const before = space(group('g', [text('a', '<p>Hi</p>')], 'Week 1'))
    const after = space(group('g', [{ ...text('a', '<p>Hello</p>'), w: 4 }], 'Week one'))
    const now = { ...after, groups: [{ ...after.groups[0], modules: [{ ...after.groups[0].modules[0], collapsed: true }] }] }
    const frozen = JSON.stringify(now)
    const undone = revert(now, before, after)
    expect(undone.groups[0]).toMatchObject({ title: 'Week 1', modules: [{ html: '<p>Hi</p>', w: 2, collapsed: true }] })
    expect(JSON.stringify(now)).toBe(frozen)
  })

  it('brings a deleted group back with its modules, and takes an added one away', () => {
    const before = space(group('g', [text('a')]), group('h', [text('b'), text('c')]), group('i', []))
    const deleted = space(group('g', [text('a')]), group('i', []))
    expect(layout(revert(deleted, before, deleted))).toEqual(layout(before))
    const added = space(...before.groups, group('new', []))
    expect(layout(revert(added, before, added))).toEqual(layout(before))
    const filledSince = space(...before.groups, group('new', [text('z')]))
    expect(layout(revert(filledSince, before, added)).map(([id]) => id)).toContain('new')
  })

  it('gives the space its old icon back, or none', () => {
    const before = space(group('g', []))
    const picked = { ...before, icon: 'Atom' }
    expect(revert(picked, before, picked)).not.toHaveProperty('icon')
    expect(revert({ ...picked, icon: 'Dna' }, picked, { ...picked, icon: 'Dna' }).icon).toBe('Atom')
    expect(describeChange(before, picked, title)).toBe('Changed the icon of the space')
  })

  it('puts groups back in their order, and the look', () => {
    const before = space(group('g', []), group('h', []), group('i', []))
    const after = { ...space(group('h', []), group('g', []), group('i', [])), color: 'mint' as const }
    const undone = revert(after, before, after)
    expect(undone.groups.map((g) => g.id)).toEqual(['g', 'h', 'i'])
    expect(undone.color).toBe('sky')
  })

  it('does not bring back a module that was removed since, nor a group into an empty space', () => {
    const before = space(group('g', [text('a'), text('b')]))
    const after = space(group('g', [text('b'), text('a')]))
    const since = space(group('g', [text('a')]))
    expect(layout(revert(since, before, after))).toEqual([['g', 'a']])
  })
})

it('tells a change of the layout from folding', () => {
  const before = space(group('g', [text('a')]))
  expect(changesLayout(before, { ...before, groups: [{ ...before.groups[0], collapsed: true }] })).toBe(false)
  expect(changesLayout(before, space(group('g', [{ ...text('a'), collapsed: true }])))).toBe(false)
  expect(changesLayout(before, space(group('g', [text('a', 'other')])))).toBe(true)
})

it('keeps typing in one text or heading together', () => {
  const before = space(group('g', [text('a', '<p>H</p>'), text('b')]))
  expect(typingKey(before, space(group('g', [text('a', '<p>Hi</p>'), text('b')])))).toBe('module:a:html')
  expect(typingKey(before, space(group('g', [text('a', '<p>H</p>'), text('b')], 'Week')))).toBe('group:g')
  expect(typingKey(before, space(group('g', [{ ...text('a', '<p>H</p>'), w: 4 }, text('b')])))).toBeNull()
  expect(typingKey(before, space(group('g', [text('b'), text('a', '<p>H</p>')])))).toBeNull()
})

it('describes a change in a few words', () => {
  const before = space(group('g', [text('a'), text('b')], 'Week 1'), group('h', []))
  expect(describeChange(before, space(group('g', [text('a'), text('b'), text('c')], 'Week 1'), group('h', [])), title)).toBe('Added “c”')
  expect(describeChange(before, space(group('g', [text('b')], 'Week 1'), group('h', [])), title)).toBe('Removed “a” from the space')
  expect(describeChange(before, moveModule(before, 'a', { group: 'h' }), title)).toBe('Moved “a”')
  expect(describeChange(before, space(group('h', [])), title)).toBe('Deleted the group “Week 1”')
  expect(describeChange(before, space(group('g', [{ ...text('a'), w: 4 }, text('b')], 'Week 1'), group('h', [])), title)).toBe('Resized “a”')
  expect(describeChange(before, { ...before, pattern: 'grid' }, title)).toBe('Changed the look of the space')
})

describe('a background of a plug-in', () => {
  const plain = space(group('g', [text('a')]))
  const own: Space = { ...plain, background: 'plugin:nature/hills' }

  it('comes and goes with undo', () => {
    expect(revert(own, plain, own)).not.toHaveProperty('background')
    const recolored: Space = { ...plain, color: 'mint' }
    expect(revert(recolored, own, recolored)).toMatchObject({ color: 'sky', background: 'plugin:nature/hills' })
    const other: Space = { ...own, background: 'plugin:nature/evening' }
    expect(revert(other, own, other).background).toBe('plugin:nature/hills')
  })

  it('stays when another change is taken back', () => {
    const renamed: Space = { ...plain, groups: [group('g', [text('a')], 'Week 1')] }
    expect(revert({ ...renamed, background: 'plugin:nature/hills' }, plain, renamed)).toMatchObject({ background: 'plugin:nature/hills', groups: [{ title: 'g' }] })
  })

  it('is a change of the look, not of typing', () => {
    expect(changesLayout(plain, own)).toBe(true)
    expect(describeChange(plain, own, title)).toBe('Changed the look of the space')
    expect(typingKey(plain, { ...own, groups: [group('g', [text('a', 'typed')])] })).toBeNull()
  })

  it('is no change when only the order of the fields differs', () => {
    expect(changesLayout(own, withLook(own, own))).toBe(false)
  })
})

describe('what is only for me', () => {
  it('takes back marking a widget and a group, and says so', () => {
    const before = space(group('g', [text('a')]), group('h', []))
    const widget: Space = { ...before, groups: [{ ...before.groups[0], modules: [{ ...text('a'), private: true }] }, before.groups[1]] }
    expect(describeChange(before, widget, title)).toBe('Made “a” only for me')
    expect(describeChange(widget, before, title)).toBe('Made “a” shared')
    expect(revert(widget, before, widget)).toEqual(before)
    expect(revert(before, widget, before)).toEqual(widget)
    const marked: Space = { ...before, groups: [before.groups[0], { ...before.groups[1], private: true }] }
    expect(describeChange(before, marked, title)).toBe('Made the group “h” only for me')
    expect(revert(marked, before, marked)).toEqual(before)
    expect(revert(before, marked, before)).toEqual(marked)
  })

  it('keeps a widget private that comes back after its private group is gone', () => {
    const before: Space = space(group('g', []), { ...group('mine', [text('a')]), private: true })
    const after: Space = { ...before, groups: [before.groups[0], { ...before.groups[1], modules: [] }] }
    const undone = revert(space(group('g', [])), before, after)
    expect(undone.groups).toEqual([group('g', [{ ...text('a'), private: true }])])
  })
})
