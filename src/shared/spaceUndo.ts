import { newGroup, withLook, withPrivate, type Space, type SpaceGroup, type SpaceModule } from './spaces'

// Undoing a change of a space's layout. A change is kept as the space before and after it; undoing it changes back
// only what the change itself changed, on the space as it is now, so what changed since (a group folded, a module
// moved in another way, a path that followed a rename) stays. Folding is not a change of its own.

interface Placed {
  module: SpaceModule
  group: string
  /** The module before it in its group, if any. */
  after: string | null
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

function placed(space: Space): Map<string, Placed> {
  const out = new Map<string, Placed>()
  for (const g of space.groups) g.modules.forEach((m, i) => out.set(m.id, { module: m, group: g.id, after: i > 0 ? g.modules[i - 1].id : null }))
  return out
}

/** The fields of a module that a change can change; folding is not one. */
const changedFields = (a: SpaceModule, b: SpaceModule): string[] =>
  [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => k !== 'id' && k !== 'collapsed' && !same(a[k as keyof SpaceModule], b[k as keyof SpaceModule]))

const sameLook = (a: Space, b: Space): boolean => a.color === b.color && a.pattern === b.pattern && a.background === b.background

const unfolded = (space: Space): unknown => ({
  ...withLook(space, space),
  seen: undefined,
  groups: space.groups.map((g) => ({ ...g, collapsed: false, modules: g.modules.map((m) => ({ ...m, collapsed: false })) }))
})

/** Whether a change did more than fold or unfold groups and modules. */
export const changesLayout = (before: Space, after: Space): boolean => !same(unfolded(before), unfolded(after))

/** Takes back the change from `before` to `after` on the space as it is now. */
export function revert(current: Space, before: Space, after: Space): Space {
  const groups: SpaceGroup[] = current.groups.map((g) => ({ ...g, modules: [...g.modules] }))
  const group = (id: string): SpaceGroup | undefined => groups.find((g) => g.id === id)
  const was = placed(before)
  const now = placed(after)
  const holds = (id: string): boolean => groups.some((g) => g.modules.some((m) => m.id === id))
  const take = (id: string): SpaceModule | undefined => {
    for (const g of groups) {
      const at = g.modules.findIndex((m) => m.id === id)
      if (at >= 0) return g.modules.splice(at, 1)[0]
    }
    return undefined
  }
  /** Puts a module back behind the one it followed, else first in its group. */
  const put = (module: SpaceModule, where: Placed): void => {
    const original = group(where.group)
    const wasHidden = !original && before.groups.some((g) => g.id === where.group && g.private)
    let target = original ?? groups[0]
    if (!target) {
      target = newGroup('Things')
      groups.push(target)
    }
    const behind = where.after === null ? -1 : target.modules.findIndex((m) => m.id === where.after)
    target.modules.splice(behind + 1, 0, wasHidden ? withPrivate(module, true) : module)
  }

  // groups the change took away come back where they were; their modules follow below
  before.groups.forEach((g, i) => {
    if (!after.groups.some((a) => a.id === g.id) && !group(g.id)) groups.splice(Math.min(i, groups.length), 0, { ...g, modules: [] })
  })
  for (const g of before.groups) {
    const changed = after.groups.find((a) => a.id === g.id)
    const here = group(g.id)
    if (changed && here && changed.title !== g.title) here.title = g.title
  }

  for (const g of before.groups) {
    const changed = after.groups.find((a) => a.id === g.id)
    const at = groups.findIndex((one) => one.id === g.id)
    if (changed && at >= 0 && changed.private !== g.private) groups[at] = withPrivate(groups[at], g.private === true)
  }

  for (const id of now.keys()) if (!was.has(id)) take(id)
  for (const g of before.groups) {
    for (const m of g.modules) {
      const old = was.get(m.id)!
      const changed = now.get(m.id)
      if (!changed) {
        if (!holds(m.id)) put(m, old)
        continue
      }
      if (!holds(m.id)) continue
      if (changed.group !== old.group || changed.after !== old.after) put(take(m.id)!, old)
      const fields = changedFields(m, changed.module)
      if (fields.length) {
        const old = Object.fromEntries(fields.map((k) => [k, m[k as keyof SpaceModule]]))
        const isPrivate = (here: SpaceModule): boolean => (fields.includes('private') ? m.private : here.private) === true
        for (const x of groups) x.modules = x.modules.map((here) => (here.id === m.id ? withPrivate({ ...here, ...old } as SpaceModule, isPrivate(here)) : here))
      }
    }
  }

  // groups the change added go again, unless something was put into them since
  const added = after.groups.filter((a) => !before.groups.some((g) => g.id === a.id)).map((a) => a.id)
  const kept = groups.filter((g) => !added.includes(g.id) || g.modules.length > 0)
  const order = (space: Space): string[] => space.groups.map((g) => g.id).filter((id) => before.groups.some((g) => g.id === id) && after.groups.some((g) => g.id === id))
  if (!same(order(before), order(after))) {
    const rank = (g: SpaceGroup): number => {
      const at = before.groups.findIndex((b) => b.id === g.id)
      return at < 0 ? Infinity : at
    }
    kept.sort((a, b) => rank(a) - rank(b))
  }

  const { icon: _icon, ...rest } = current
  const icon = before.icon !== after.icon ? before.icon : current.icon
  const look = {
    color: before.color !== after.color ? before.color : current.color,
    pattern: before.pattern !== after.pattern ? before.pattern : current.pattern,
    background: before.background !== after.background ? before.background : current.background
  }
  return {
    ...withLook(rest, look),
    ...(icon !== undefined && { icon }),
    groups: kept
  }
}

/**
 * What a run of typing changes, so that the keys pressed one after another are undone together: the text or title
 * of one module, or the heading of one group. Null for any other change.
 */
export function typingKey(before: Space, after: Space): string | null {
  if (!sameLook(before, after) || before.icon !== after.icon || before.groups.length !== after.groups.length) return null
  const keys: string[] = []
  for (let i = 0; i < before.groups.length; i++) {
    const [b, a] = [before.groups[i], after.groups[i]]
    if (b.id !== a.id || b.modules.length !== a.modules.length) return null
    if (b.title !== a.title) keys.push(`group:${b.id}`)
    for (let j = 0; j < b.modules.length; j++) {
      if (b.modules[j].id !== a.modules[j].id) return null
      const fields = changedFields(b.modules[j], a.modules[j])
      if (fields.length) keys.push(`module:${b.modules[j].id}:${fields.join(',')}`)
    }
  }
  return keys.length === 1 && /^(group:|module:[^:]+:(html|title)$)/.test(keys[0]) ? keys[0] : null
}

/** A change in a few words, past tense, as in "Moved “Verbs”". `title` names a module. */
export function describeChange(before: Space, after: Space, title: (m: SpaceModule) => string): string {
  const was = placed(before)
  const now = placed(after)
  const named = (m: SpaceModule): string => `“${title(m)}”`
  const removedGroups = before.groups.filter((g) => !after.groups.some((a) => a.id === g.id))
  if (removedGroups.length) return `Deleted the group “${removedGroups[0].title || 'Untitled group'}”`
  if (after.groups.some((a) => !before.groups.some((g) => g.id === a.id))) return 'Added a group'
  const added = [...now.values()].filter((p) => !was.has(p.module.id))
  if (added.length) return added.length === 1 ? `Added ${named(added[0].module)}` : `Added ${added.length} widgets`
  const removed = [...was.values()].filter((p) => !now.has(p.module.id))
  if (removed.length) return removed.length === 1 ? `Removed ${named(removed[0].module)} from the space` : `Removed ${removed.length} widgets`
  const moved = [...was.values()].find((p) => {
    const q = now.get(p.module.id)!
    return q.group !== p.group || q.after !== p.after
  })
  if (moved) return `Moved ${named(moved.module)}`
  const privacy = (isPrivate: boolean): string => (isPrivate ? 'only for me' : 'shared')
  const marked = before.groups.flatMap((g) => after.groups.filter((a) => a.id === g.id && a.private !== g.private))[0]
  if (marked) return `Made the group “${marked.title || 'Untitled group'}” ${privacy(marked.private === true)}`
  const renamed = before.groups.find((g) => after.groups.find((a) => a.id === g.id)!.title !== g.title)
  if (renamed) return `Renamed the group “${renamed.title || 'Untitled group'}”`
  if (!same(before.groups.map((g) => g.id), after.groups.map((g) => g.id))) return 'Moved a group'
  const edited = [...was.values()].find((p) => changedFields(p.module, now.get(p.module.id)!.module).length)
  if (edited) {
    const next = now.get(edited.module.id)!.module
    const fields = changedFields(edited.module, next).join()
    if (fields === 'private') return `Made ${named(edited.module)} ${privacy(next.private === true)}`
    return fields === 'w' ? `Resized ${named(edited.module)}` : `Changed ${named(edited.module)}`
  }
  if (before.icon !== after.icon) return 'Changed the icon of the space'
  if (!sameLook(before, after)) return 'Changed the look of the space'
  return 'Changed the space'
}
