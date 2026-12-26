import { useSyncExternalStore } from 'react'
import type { ExtensionPoint } from '../../../shared/plugins'
import type {
  PluginButtonKind,
  PluginCardMenuItem,
  PluginCardType,
  PluginCardRenderer,
  PluginDashboardBlock,
  PluginDeckAction,
  PluginDeckMenuItem,
  PluginEditorTool,
  PluginGraphView,
  PluginMenuItemHandler,
  PluginNav,
  PluginNoteTool,
  PluginPage,
  PluginPanel,
  PluginRegistrations,
  PluginSettingsSection,
  PluginStatsBlock
} from '../../../shared/pluginUi'

/** The shared interfaces declare functions as methods; here they are properties, so that they can be passed around. */
type Bound<T> = { [K in keyof T]: T[K] }

/** What each kind of registration holds. */
export interface ContributionTypes {
  page: Bound<PluginPage>
  nav: Bound<PluginNav>
  panel: Bound<PluginPanel>
  dashboardBlock: Bound<PluginDashboardBlock>
  deckAction: Bound<PluginDeckAction>
  deckMenu: Bound<PluginDeckMenuItem>
  cardMenu: Bound<PluginCardMenuItem>
  editorTool: Bound<PluginEditorTool>
  noteTool: Bound<PluginNoteTool>
  cardRenderer: { render: PluginCardRenderer }
  settings: Bound<PluginSettingsSection>
  menuItem: Bound<PluginMenuItemHandler>
  cardType: Bound<PluginCardType>
  graphView: Bound<PluginGraphView>
  statsBlock: Bound<PluginStatsBlock>
}

export type ContributionKind = keyof ContributionTypes

/** The extension point a plug-in must declare to register each kind. */
export const POINT_OF: Record<ContributionKind, ExtensionPoint> = {
  page: 'page',
  nav: 'nav',
  panel: 'panel',
  dashboardBlock: 'dashboard.block',
  deckAction: 'deck.action',
  deckMenu: 'deck.menu',
  cardMenu: 'card.menu',
  editorTool: 'editor.toolbar',
  noteTool: 'note.toolbar',
  cardRenderer: 'card.render',
  settings: 'settings',
  menuItem: 'menu.item',
  cardType: 'card.type',
  graphView: 'graph.view',
  statsBlock: 'stats.block'
}

export interface Contribution<K extends ContributionKind> {
  pluginId: string
  item: ContributionTypes[K]
}

const EMPTY: readonly never[] = []

const BUTTON_KINDS: readonly PluginButtonKind[] = ['nav', 'panel', 'deckAction', 'deckMenu', 'cardMenu', 'editorTool', 'noteTool']

/** What the window's plug-in parts have registered, by kind; each change makes new arrays, for `useSyncExternalStore`. */
export class Registry {
  private contributions = new Map<ContributionKind, readonly Contribution<ContributionKind>[]>()
  private listeners = new Set<() => void>()
  private loadedAt = new Map<string, number>()
  private hidden = new Map<string, Set<string>>()
  private visibleLists = new Map<ContributionKind, readonly Contribution<ContributionKind>[]>()

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private emit(): void {
    this.visibleLists.clear()
    for (const listener of [...this.listeners]) listener()
  }

  get<K extends ContributionKind>(kind: K): readonly Contribution<K>[] {
    return (this.contributions.get(kind) ?? EMPTY) as readonly Contribution<K>[]
  }

  visible<K extends ContributionKind>(kind: K): readonly Contribution<K>[] {
    let list = this.visibleLists.get(kind)
    if (!list) {
      list = this.get(kind).filter((c) => !this.hiddenIn(c.pluginId).has(JSON.stringify([kind, idOf(c.item)])))
      this.visibleLists.set(kind, list)
    }
    return list as readonly Contribution<K>[]
  }

  private hiddenIn(pluginId: string): Set<string> {
    return this.hidden.get(pluginId) ?? new Set()
  }

  setVisible(pluginId: string, kind: PluginButtonKind, id: string, visible: boolean): void {
    if (!BUTTON_KINDS.includes(kind)) throw new Error(`“${kind}” is not a kind of button a plug-in can show or hide`)
    if (!this.get(kind).some((c) => c.pluginId === pluginId && idOf(c.item) === id)) {
      throw new Error(`The plug-in has no ${kind} “${id}” to show or hide`)
    }
    const key = JSON.stringify([kind, id])
    if (this.hiddenIn(pluginId).has(key) === !visible) return
    const hiddenKeys = this.hidden.get(pluginId) ?? new Set<string>()
    if (visible) hiddenKeys.delete(key)
    else hiddenKeys.add(key)
    if (hiddenKeys.size > 0) this.hidden.set(pluginId, hiddenKeys)
    else this.hidden.delete(pluginId)
    this.emit()
  }

  add<K extends ContributionKind>(pluginId: string, kind: K, item: ContributionTypes[K]): void {
    this.contributions.set(kind, [...this.get(kind), { pluginId, item }] as readonly Contribution<ContributionKind>[])
    this.emit()
  }

  has(pluginId: string): boolean {
    return [...this.contributions.values()].some((list) => list.some((c) => c.pluginId === pluginId))
  }

  removePlugin(pluginId: string): void {
    let changed = false
    for (const [kind, list] of this.contributions) {
      const kept = list.filter((c) => c.pluginId !== pluginId)
      if (kept.length === list.length) continue
      changed = true
      this.contributions.set(kind, kept)
    }
    this.loadedAt.delete(pluginId)
    if (this.hidden.delete(pluginId)) changed = true
    if (changed) this.emit()
  }

  markLoaded(pluginId: string, at = Date.now()): void {
    this.loadedAt.set(pluginId, at)
  }

  /** When the plug-in's module finished loading (epoch ms), or undefined. */
  loaded(pluginId: string): number | undefined {
    return this.loadedAt.get(pluginId)
  }

  clear(): void {
    this.contributions.clear()
    this.loadedAt.clear()
    this.hidden.clear()
    this.emit()
  }
}

export const registry = new Registry()

export function useContributions<K extends ContributionKind>(kind: K): readonly Contribution<K>[] {
  return useSyncExternalStore(registry.subscribe, () => registry.get(kind))
}

export function useVisibleContributions<K extends ContributionKind>(kind: K): readonly Contribution<K>[] {
  return useSyncExternalStore(registry.subscribe, () => registry.visible(kind))
}

const idOf = (item: object): string | undefined => ('id' in item && typeof item.id === 'string' ? item.id : undefined)

const isText = (value: unknown): boolean => typeof value === 'string' && value.length > 0

/** What a registration of this kind must have; the message names what is missing. */
const need = (item: unknown, what: string, texts: string[], functions: string[]): string | null => {
  const fields = (item ?? {}) as Record<string, unknown>
  const complete = texts.every((key) => isText(fields[key])) && functions.every((key) => typeof fields[key] === 'function')
  return complete ? null : `${what} needs ${[...texts, ...functions].join(', ')}`
}

const SHAPES: Record<ContributionKind, (item: unknown) => string | null> = {
  page: (p) => need(p, 'a page', ['id', 'title'], ['render']),
  nav: (n) => need(n, 'a sidebar entry', ['id', 'label', 'pageId'], []),
  panel: (p) => need(p, 'a panel', ['id', 'title'], ['render']),
  dashboardBlock: (b) => need(b, 'a dashboard block', ['id', 'title'], ['render']),
  deckAction: (a) => need(a, 'a deck action', ['id', 'label'], ['onClick']),
  deckMenu: (m) => need(m, 'a deck menu item', ['id', 'label'], ['onClick']),
  cardMenu: (m) => need(m, 'a card menu item', ['id', 'label'], ['onClick']),
  editorTool: (t) => need(t, 'an editor tool', ['id', 'label'], ['run']),
  noteTool: (t) => need(t, 'a notes editor tool', ['id', 'label'], ['run']),
  cardRenderer: (r) => need(r, 'a card renderer', [], ['render']),
  settings: (s) => need(s, 'a settings section', ['id', 'title'], ['render']),
  menuItem: (m) => need(m, 'a menu item', ['id'], ['run']),
  cardType: (t) =>
    need(t, 'a card type', ['id', 'label'], ['render']) ??
    (['function', 'undefined'].includes(typeof (t as PluginCardType).edit) ? null : 'a card type’s edit must be a function'),
  graphView: (v) => need(v, 'a graph view', ['id', 'label'], ['render']),
  statsBlock: (b) => need(b, 'a statistics block', ['id', 'title'], ['render'])
}

/**
 * The `register` object a plug-in's module gets. A registration for a part of the app the manifest does not declare in
 * `extends`, or a malformed one, throws: the plug-in then fails to load. So does a menu item whose id is not in the
 * manifest's `menuItems` (`menuItemIds`); likewise a card type not in `cardTypes` (`cardTypeIds`).
 */
export function registrationsFor(
  pluginId: string,
  declared: readonly ExtensionPoint[],
  target: Registry = registry,
  menuItemIds: readonly string[] = [],
  cardTypeIds: readonly string[] = [],
  statsBlockIds: readonly string[] = [],
  graphViewIds: readonly string[] = []
): PluginRegistrations {
  const make =
    <K extends ContributionKind>(kind: K, wrap: (value: never) => ContributionTypes[K] = (value) => value) =>
    (value: never): void => {
      const point = POINT_OF[kind]
      if (!declared.includes(point)) throw new Error(`The plug-in registers ${point} but does not declare it in "extends" of plugin.json`)
      const item = wrap(value)
      const problem = SHAPES[kind](item)
      if (problem) throw new Error(`Invalid registration: ${problem}`)
      const id = idOf(item)
      if (kind === 'menuItem' && !menuItemIds.includes(id!)) {
        throw new Error(`The plug-in registers the menu item “${id}” but does not declare it in "menuItems" of plugin.json`)
      }
      if (kind === 'cardType' && !cardTypeIds.includes(id!)) {
        throw new Error(`The plug-in registers the card type “${id}” but does not declare it in "cardTypes" of plugin.json`)
      }
      if (kind === 'graphView' && !graphViewIds.includes(id!)) {
        throw new Error(`The plug-in registers the graph view “${id}” but does not declare it in "graphViews" of plugin.json`)
      }
      if (kind === 'statsBlock' && !statsBlockIds.includes(id!)) {
        throw new Error(`The plug-in registers the statistics block “${id}” but does not declare it in "statsBlocks" of plugin.json`)
      }
      if (id !== undefined && target.get(kind).some((c) => c.pluginId === pluginId && idOf(c.item) === id)) {
        throw new Error(`The plug-in registers ${point} “${id}” twice`)
      }
      target.add(pluginId, kind, item)
    }
  return {
    page: make('page'),
    nav: make('nav'),
    panel: make('panel'),
    dashboardBlock: make('dashboardBlock'),
    deckAction: make('deckAction'),
    deckMenu: make('deckMenu'),
    cardMenu: make('cardMenu'),
    editorTool: make('editorTool'),
    noteTool: make('noteTool'),
    cardRenderer: make('cardRenderer', (render) => ({ render })),
    settings: make('settings'),
    menuItem: make('menuItem'),
    cardType: make('cardType'),
    graphView: make('graphView'),
    statsBlock: make('statsBlock')
  }
}
