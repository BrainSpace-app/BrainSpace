/** A space as the menu bar needs it: its folder path, its name, and whether it is a favorite. */
export interface MenuSpace {
  path: string
  name: string
  favorite?: boolean
}

/** An item of the Spaces menu: a space to open (`path`), or a submenu of the spaces below one folder. */
export type SpaceMenuItem = { label: string; path: string } | { label: string; submenu: SpaceMenuItem[] }

const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
const parentOf = (path: string): string => path.split('/').slice(0, -1).join('/')

/**
 * The spaces for the menu bar: the favorites first, then the spaces at the top level, then one submenu for each
 * folder that holds spaces, in the order of the folders' paths, with its spaces by name.
 */
export function spaceMenu(spaces: readonly MenuSpace[]): { favorites: SpaceMenuItem[]; others: SpaceMenuItem[] } {
  const item = (s: MenuSpace): SpaceMenuItem => ({ label: s.name, path: s.path })
  const sorted = [...spaces].sort((a, b) => byName.compare(a.name, b.name) || byName.compare(a.path, b.path))
  const favorites = spaces.filter((s) => s.favorite).map(item)
  const top = sorted.filter((s) => parentOf(s.path) === '').map(item)
  const parents = [...new Set(sorted.map((s) => parentOf(s.path)).filter(Boolean))].sort((a, b) => byName.compare(a, b))
  const submenus = parents.map((parent): SpaceMenuItem => ({ label: parent, submenu: sorted.filter((s) => parentOf(s.path) === parent).map(item) }))
  return { favorites, others: [...top, ...submenus] }
}
