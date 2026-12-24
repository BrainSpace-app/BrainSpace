import { expect, it } from 'vitest'
import { foldGroups, groupsToFold } from './spaceFold'
import type { Space } from './spaces'

const space: Space = {
  color: 'sky',
  pattern: 'dots',
  groups: [
    { id: 'open', title: 'Open', collapsed: false, modules: [{ id: 't', kind: 'text', html: '', w: 2, collapsed: false }] },
    { id: 'shut', title: 'Shut', collapsed: true, modules: [] }
  ]
}

it('names the groups that a fold changes', () => {
  expect(groupsToFold(space, true)).toEqual(['open'])
  expect(groupsToFold(space, false)).toEqual(['shut'])
})

it('folds the named groups only, and never a widget', () => {
  const folded = foldGroups(space, ['open', 'gone'], true)
  expect(folded.groups.map((g) => g.collapsed)).toEqual([true, true])
  expect(folded.groups[0].modules).toBe(space.groups[0].modules)
  expect(foldGroups(folded, ['open'], false)).toEqual(space)
})
