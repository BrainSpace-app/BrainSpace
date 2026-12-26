import { readSpaces, type Space, type SpaceGroup, type SpaceModule } from '../shared/spaces'
import { BLOCK, decodeModule, encodeModule, isEntry, localId, objectOf, OWN, parse, SPACE, steadyId, type Json, type Places, type Values } from './libraryValues'

export const OWN_ORDER = 'ownorder/'
const GROUP = 'group'
const LEFT_OVER = 'own'

interface OwnPart {
  key: string
  page: string
  id: string
  round: number
  value: Json
}

type Pages = Record<string, Space>
type StoredValues = ReadonlyMap<string, { local: string | null; remote: string | null }>

const roundIn = (json: string | null | undefined): number => {
  const { round } = objectOf(parse(json ?? undefined))
  return typeof round === 'number' ? round : 0
}

function groupRound(json: string | null | undefined, id: string): number | null {
  const { groups } = objectOf(parse(json ?? undefined))
  const group = (Array.isArray(groups) ? groups : []).map(objectOf).find((one) => one.id === id)
  if (!group) return null
  return typeof group.round === 'number' ? group.round : 0
}

function roundAmong(json: (key: string) => string | null | undefined, page: string, id: string): number | null {
  const block = json(`${BLOCK}${page}/${id}`)
  return typeof block === 'string' ? roundIn(block) : groupRound(json(SPACE + page), id)
}

const ownKey = (space: string, page: string, id: string): string => `${OWN}${space}:${page}/${id}`

export const isOwnKey = (key: string): boolean => key.startsWith(OWN) || key.startsWith(OWN_ORDER)

export const spaceOfOwnKey = (key: string): string => key.slice(key.indexOf('/') + 1).split(':')[0]

export class OwnParts {
  constructor(
    private readonly space: string,
    private readonly places: (settled: boolean) => Places,
    private readonly user: () => Values,
    private readonly shared: () => Values,
    private readonly userBase: StoredValues,
    private readonly sharedBase: StoredValues,
    private readonly isReader: boolean
  ) {}

  private all(): OwnPart[] {
    const prefix = `${OWN}${this.space}:`
    return [...this.user()].flatMap(([key, json]) => {
      if (!key.startsWith(prefix)) return []
      const at = key.indexOf('/', prefix.length)
      const value = parse(json)
      return at < 0 ? [] : [{ key, page: key.slice(prefix.length, at), id: key.slice(at + 1), round: roundIn(json), value: objectOf(value) }]
    })
  }

  private isReleased({ page, id, round }: OwnPart, shared: Values): boolean {
    const there = roundAmong((key) => shared.get(key), page, id)
    return there !== null && there >= round
  }

  private current(): OwnPart[] {
    const shared = this.shared()
    return this.all().filter((part) => !this.isReleased(part, shared))
  }

  private pageOf(path: string, settled: boolean): string | null {
    const ref = this.places(settled).ref(path)
    return isEntry(ref) && ref.startsWith(`${this.space}:`) ? ref.slice(this.space.length + 1) : null
  }

  private idOf(module: SpaceModule, places: Places): string {
    const json = encodeModule(module, places)
    return json === null ? module.id : steadyId(module, json)
  }

  isAside(group: SpaceGroup, module: SpaceModule): boolean {
    return group.private === true || module.private === true || this.places(false).isPrivate?.(module) === true
  }

  roundOf(page: string, id: string, settled: boolean): number {
    const shared = this.shared()
    const there = roundAmong((key) => shared.get(key), page, id)
    if (settled && there !== null) return there
    const known = roundAmong((key) => this.sharedBase.get(key)?.local, page, id)
    if (known !== null) return known
    const own = this.userBase.get(ownKey(this.space, page, id))
    return Math.max(there ?? 0, roundIn(own?.local), roundIn(own?.remote))
  }

  private ownRound(page: string, id: string): number {
    const key = ownKey(this.space, page, id)
    const shared = this.shared()
    const known = Math.max(roundIn(this.userBase.get(key)?.local), roundIn(this.user().get(key)))
    const open = Math.max(roundAmong((one) => this.sharedBase.get(one)?.local, page, id) ?? 0, roundAmong((one) => shared.get(one), page, id) ?? 0)
    return known > open ? known : open + 1
  }

  wasOwn(key: string): boolean {
    return key.startsWith(BLOCK) && typeof this.userBase.get(`${OWN}${this.space}:${key.slice(BLOCK.length)}`)?.local === 'string'
  }

  marked(pages: Pages): Pages {
    const parts = new Map(this.current().map((part) => [part.key, part]))
    if (!parts.size) return pages
    const places = this.places(false)
    const isNews = (page: string, id: string, isGroup: boolean): boolean => {
      const key = ownKey(this.space, page, id)
      const part = parts.get(key)
      const base = this.userBase.get(key)
      return part !== undefined && (part.value.kind === GROUP) === isGroup && (this.isReader || typeof base?.local !== 'string' || base.remote !== this.user().get(key))
    }
    return Object.fromEntries(
      Object.entries(pages).map(([path, space]): [string, Space] => {
        const page = this.pageOf(path, false)
        if (page === null) return [path, space]
        const groups = space.groups.map((group): SpaceGroup => {
          const held: SpaceGroup = isNews(page, group.id, true) ? { ...group, private: true } : group
          return { ...held, modules: group.modules.map((module) => (!this.isAside(held, module) && isNews(page, this.idOf(module, places), false) ? { ...module, private: true } : module)) }
        })
        return [path, { ...space, groups }]
      })
    )
  }

  private sharedElsewhere(key: string, page: string, id: string, shared: Values): string | null {
    const known = this.userBase.get(key)?.local
    const there = roundAmong((one) => shared.get(one), page, id)
    return typeof known === 'string' && there !== null && there >= roundIn(known) ? known : null
  }

  encode(pages: Pages, settled: boolean): Values {
    const out: Values = new Map()
    const shared = this.shared()
    const places = this.places(settled)
    for (const [path, { groups }] of Object.entries(pages)) {
      const page = this.pageOf(path, settled)
      if (page === null || !groups.some((group) => group.private || group.modules.some((module) => this.isAside(group, module)))) continue
      const put = (id: string, value: Json): void => {
        const key = ownKey(this.space, page, id)
        out.set(key, this.sharedElsewhere(key, page, id, shared) ?? JSON.stringify({ ...value, round: this.ownRound(page, id) }))
      }
      const order = groups.map((group) => {
        if (group.private) put(group.id, { kind: GROUP, title: group.title })
        const modules = group.modules.map((module) => {
          const json = encodeModule(module, places)
          if (json === null) return module.id
          const id = steadyId(module, json)
          const { collapsed: _, ...value } = objectOf(parse(json))
          if (this.isAside(group, module)) put(id, { ...value, group: group.id })
          return id
        })
        return { id: group.id, modules }
      })
      out.set(`${OWN_ORDER}${this.space}:${page}`, JSON.stringify(order))
    }
    return out
  }

  without(pages: Pages, settled: boolean): Pages {
    const shared = this.shared()
    const own = new Set(this.current().map((part) => part.key))
    const places = this.places(false)
    return Object.fromEntries(
      Object.entries(pages).map(([path, space]): [string, Space] => {
        const page = this.pageOf(path, false)
        const isOwn = (id: string): boolean => {
          if (page === null) return false
          const key = ownKey(this.space, page, id)
          return own.has(key) || (!settled && this.sharedElsewhere(key, page, id, shared) !== null)
        }
        const groups = space.groups
          .filter((group) => !group.private && !isOwn(group.id))
          .map((group) => ({ ...group, modules: group.modules.filter((module) => !this.isAside(group, module) && !isOwn(this.idOf(module, places))) }))
        return [path, { ...space, groups }]
      })
    )
  }

  withdraw(target: { get(key: string): unknown; set(key: string, value: string): void; delete(key: string): void }): void {
    for (const { page, id, value } of this.current()) {
      if (value.kind !== GROUP) {
        if (target.get(`${BLOCK}${page}/${id}`) !== undefined) target.delete(`${BLOCK}${page}/${id}`)
        continue
      }
      const json = target.get(SPACE + page)
      if (typeof json !== 'string' || groupRound(json, id) === null) continue
      const stored = objectOf(parse(json))
      target.set(SPACE + page, JSON.stringify({ ...stored, groups: (stored.groups as unknown[]).filter((group) => objectOf(group).id !== id) }))
    }
  }

  restored(pages: Pages, before: Pages): Pages {
    const places = this.places(false)
    const parts = new Map<string, OwnPart[]>()
    for (const part of this.current()) parts.set(part.page, [...(parts.get(part.page) ?? []), part])
    const out = { ...pages }
    for (const path of new Set([...Object.keys(pages), ...Object.keys(before)])) {
      const page = this.pageOf(path, false)
      const own = page === null ? undefined : parts.get(page)
      if (page === null || !own || (!pages[path] && places.path(`${this.space}:${page}`) !== path)) continue
      const shown = pages[path] ?? { ...before[path], groups: [] }
      const order = parse(this.user().get(`${OWN_ORDER}${this.space}:${page}`))
      out[path] = this.merged(shown, before[path], own, (Array.isArray(order) ? order : []).map(objectOf), places)
    }
    return out
  }

  private merged(page: Space, before: Space | undefined, parts: OwnPart[], order: Json[], places: Places): Space {
    const folded = new Set((before?.groups ?? []).flatMap((group) => [group, ...group.modules]).filter((one) => one.collapsed).map((one) => one.id))
    const groups: SpaceGroup[] = page.groups.map((group) => ({ ...group, modules: [...group.modules] }))
    const sorted = (list: OwnPart[], ids: readonly unknown[]): OwnPart[] => {
      const rank = (id: string): number => (ids.includes(id) ? ids.indexOf(id) : ids.length)
      return [...list].sort((a, b) => rank(a.id) - rank(b.id) || (a.id < b.id ? -1 : 1))
    }
    const insert = <T>(list: T[], item: T, id: string, ids: readonly unknown[], idOf: (one: T) => string): void => {
      const at = ids.indexOf(id)
      const earlier = new Set(ids.slice(0, Math.max(at, 0)))
      list.splice(at < 0 ? list.length : list.findLastIndex((one) => earlier.has(idOf(one))) + 1, 0, item)
    }
    const groupIds = order.map((group) => group.id)
    for (const { id, value } of sorted(parts.filter((part) => part.value.kind === GROUP), groupIds)) {
      const group: SpaceGroup = { id, title: typeof value.title === 'string' ? value.title : '', collapsed: folded.has(id), private: true, modules: [] }
      insert(groups, group, id, groupIds, (one) => one.id)
    }
    const homeOf = (id: unknown): SpaceGroup => {
      const home = groups.find((group) => group.id === id) ?? groups.findLast((group) => !group.private) ?? groups.at(-1)
      if (home) return home
      const made: SpaceGroup = { id: LEFT_OVER, title: '', collapsed: false, private: true, modules: [] }
      groups.push(made)
      return made
    }
    const moduleIds = order.flatMap((group) => (Array.isArray(group.modules) ? (group.modules as unknown[]) : []))
    for (const { id, value } of sorted(parts.filter((part) => part.value.kind !== GROUP), moduleIds)) {
      const { group: into, ...stored } = value
      const decoded = decodeModule(id, JSON.stringify(stored), places)
      if (!decoded) continue
      const module = localId(decoded) as unknown as SpaceModule
      const home = homeOf(into)
      const isSafe = home.private || module.private || places.isPrivate?.(module)
      insert(home.modules, { ...module, collapsed: folded.has(module.id), ...(!isSafe && { private: true as const }) }, id, moduleIds, (one) => this.idOf(one, places))
    }
    return { ...page, groups: readSpaces({ page: { ...page, groups } }).page.groups }
  }
}
