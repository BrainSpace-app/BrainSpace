import type { Space } from './spaces'

export const groupsToFold = (space: Space, collapsed: boolean): string[] => space.groups.filter((g) => g.collapsed !== collapsed).map((g) => g.id)

export const foldGroups = (space: Space, ids: readonly string[], collapsed: boolean): Space => ({
  ...space,
  groups: space.groups.map((g) => (ids.includes(g.id) ? { ...g, collapsed } : g))
})
