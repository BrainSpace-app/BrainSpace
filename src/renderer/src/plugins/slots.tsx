import { useEffect, useMemo, type ReactNode } from 'react'
import type { CardRecord, DeckInfo } from '../../../shared/api'
import type { OfferedPluginBlock } from '../../../shared/plugins'
import type { PluginCardRenderer } from '../../../shared/pluginUi'
import { CompanionPanel } from '../components/CompanionPanel'
import type { MenuItem } from '../components/RowMenu'
import { Button } from '../components/shadcn/button'
import styles from '../css/PluginSlots.module.css'
import { useLoad } from '../hooks'
import { errorMessage, type Notify } from '../util'
import { useHostFor } from './host'
import { PluginNode, PluginView } from './PluginBoundary'
import { registry, useContributions, type Contribution } from './registry'
import { pluginName, reportPartError } from './report'

/** Runs what a plug-in's menu item or button does; an error becomes a toast instead of an unhandled rejection. */
export function attempt(pluginId: string, notify: Notify, action: () => unknown): void {
  const fail = (e: unknown): void => {
    console.error(`Plug-in ${pluginId} failed`, e)
    notify(`${pluginName(pluginId)}: ${errorMessage(e)}`, 'error')
  }
  try {
    Promise.resolve(action()).catch(fail)
  } catch (e) {
    fail(e)
  }
}

/** A plug-in's `visible` or `disabled` check: an error counts as the default. */
function ask(check: () => boolean | undefined, otherwise: boolean): boolean {
  try {
    return check() ?? otherwise
  } catch {
    return otherwise
  }
}

/** The plug-ins' items for a deck's menu. */
export function usePluginDeckMenu(notify: Notify): (deck: DeckInfo) => MenuItem[] {
  const items = useContributions('deckMenu')
  const hostFor = useHostFor()
  return (deck) =>
    items
      .filter(({ item }) => ask(() => item.visible?.(deck), true))
      .map(({ pluginId, item }): MenuItem => [item.label, () => attempt(pluginId, notify, () => item.onClick(deck, hostFor(pluginId)))])
}

/** The plug-ins' items for a card's menu. */
export function usePluginCardMenu(notify: Notify): (card: CardRecord) => MenuItem[] {
  const items = useContributions('cardMenu')
  const hostFor = useHostFor()
  return (card) =>
    items.map(({ pluginId, item }): MenuItem => [item.label, () => attempt(pluginId, notify, () => item.onClick(card, hostFor(pluginId)))])
}

/** The plug-ins' buttons among the deck dashboard's actions. */
export function PluginDeckActions({ deck, notify }: { deck: DeckInfo | null; notify: Notify }) {
  const actions = useContributions('deckAction')
  const hostFor = useHostFor()
  return (
    <>
      {actions
        .filter(({ item }) => ask(() => item.visible?.(deck), true))
        .map(({ pluginId, item }) => (
          <Button
            key={`${pluginId}/${item.id}`}
            variant="outline"
            title={item.title}
            disabled={ask(() => item.disabled?.(deck), false)}
            onClick={() => attempt(pluginId, notify, () => item.onClick(deck, hostFor(pluginId)))}
          >
            <PluginNode pluginId={pluginId} node={item.icon} /> {item.label}
          </Button>
        ))}
    </>
  )
}

/** The plug-ins' blocks on the deck dashboard, after the built-in sections. */
export function PluginDashboardBlocks({ deck, version }: { deck: DeckInfo | null; version: number }) {
  const blocks = useContributions('dashboardBlock')
  const hostFor = useHostFor()
  return (
    <>
      {blocks.map(({ pluginId, item }) => (
        <section key={`${pluginId}/${item.id}`} className="dash-section w4">
          <div className="section-head">
            <h2>{item.title}</h2>
          </div>
          <div className="section-body">
            <PluginView pluginId={pluginId} render={item.render} props={{ host: hostFor(pluginId), deck, deckIds: null, groupDeckIds: null, version }} />
          </div>
        </section>
      ))}
    </>
  )
}

/** The plug-ins' dashboard blocks that can be placed in a space, by plug-in and block. */
export function usePluginBlocks(): (Omit<OfferedPluginBlock, 'pluginName'> & { preview?: string })[] {
  return useContributions('dashboardBlock').map(({ pluginId, item: { id, title, description, preview } }) => ({ pluginId, id, title, description, preview }))
}

/** One plug-in dashboard block on its own, e.g. in a space; null while its plug-in is off. */
export function PluginBlock({
  pluginId,
  blockId,
  deck,
  version,
  deckIds = null,
  groupDeckIds = null
}: {
  pluginId: string
  blockId: string
  deck: DeckInfo | null
  version: number
  deckIds?: readonly number[] | null
  groupDeckIds?: readonly number[] | null
}) {
  const block = useContributions('dashboardBlock').find((b) => b.pluginId === pluginId && b.item.id === blockId)
  const hostFor = useHostFor()
  // the same lists in new arrays must not make the plug-in's effects run again
  const decksKey = JSON.stringify([deckIds, groupDeckIds])
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const stable = useMemo(() => ({ deckIds: frozenIds(deckIds), groupDeckIds: frozenIds(groupDeckIds) }), [decksKey])
  if (!block) return null
  return <PluginView pluginId={pluginId} render={block.item.render} props={{ host: hostFor(pluginId), deck, version, ...stable }} />
}

function frozenIds(ids: readonly number[] | null): readonly number[] | null {
  return ids && Object.freeze([...ids])
}

export function PluginSettingsSections({ pluginId }: { pluginId: string }) {
  const sections = useContributions('settings').filter((section) => section.pluginId === pluginId)
  const hostFor = useHostFor()
  return (
    <>
      {sections.map(({ item }) => (
        <section key={item.id} className="panel settings">
          <h2>{item.title}</h2>
          <PluginView pluginId={pluginId} render={item.render} props={{ host: hostFor(pluginId) }} />
        </section>
      ))}
    </>
  )
}

/** A plug-in's page, or a note that it is not there (the plug-in was turned off or removed). */
export function PluginPageView({ pluginId, pageId, params, onLeave }: { pluginId: string; pageId: string; params: Record<string, unknown>; onLeave: () => void }) {
  const pages = useContributions('page')
  const hostFor = useHostFor()
  const page = pages.find((p) => p.pluginId === pluginId && p.item.id === pageId)
  if (!page) {
    return (
      <div className="page">
        <div className={`panel ${styles.unavailable}`}>
          <h2>This page is not available</h2>
          <p className="muted">The plug-in that shows it is turned off, was removed, or has not loaded yet.</p>
          <button onClick={onLeave}>Back to the decks</button>
        </div>
      </div>
    )
  }
  return <PluginView pluginId={pluginId} render={page.item.render} props={{ host: hostFor(pluginId), params }} />
}

export function usePluginPageInfo(pluginId: string, pageId: string): { title: string; icon: ReactNode; hidesPanel?: string } | null {
  const page = useContributions('page').find((p) => p.pluginId === pluginId && p.item.id === pageId)
  return page ? { title: page.item.title, icon: <PluginNode pluginId={pluginId} node={page.item.icon} />, hidesPanel: page.item.hidesPanel } : null
}

interface PluginNavProps {
  active: { pluginId: string; pageId: string } | null
  onOpen: (pluginId: string, pageId: string, params?: Record<string, unknown>) => void
}

function PluginNavEntry({ entry: { pluginId, item }, active, onOpen }: PluginNavProps & { entry: Contribution<'nav'> }) {
  return (
    <button
      className={`tree-row ${active?.pluginId === pluginId && active.pageId === item.pageId ? 'active' : ''}`}
      onClick={() => onOpen(pluginId, item.pageId, item.params)}
    >
      <span className="tree-icon">
        <PluginNode pluginId={pluginId} node={item.icon} />
      </span>
      <span className="tree-name">{item.label}</span>
    </button>
  )
}

export function PluginMainNav(props: PluginNavProps) {
  const navs = useContributions('nav').filter(({ item }) => item.placement === 'main')
  return navs.map((entry) => <PluginNavEntry key={`${entry.pluginId}/${entry.item.id}`} entry={entry} {...props} />)
}

export function PluginNavSection(props: PluginNavProps) {
  const navs = useContributions('nav').filter(({ item }) => item.placement !== 'main')
  if (navs.length === 0) return null
  return (
    <div role="group" aria-label="Plug-ins">
      <div className="tree-label">Plug-ins</div>
      <div className={styles.nav}>
        {navs.map((entry) => (
          <PluginNavEntry key={`${entry.pluginId}/${entry.item.id}`} entry={entry} {...props} />
        ))}
      </div>
    </div>
  )
}

type PanelRef = Pick<OpenPanel, 'pluginId' | 'panelId'>

export function PluginPanelToggles({ open, hidden, onToggle, className }: { open: PanelRef | null; hidden: PanelRef | null; onToggle: (pluginId: string, panelId: string) => void; className: string }) {
  const panels = useContributions('panel').filter(({ pluginId, item }) => hidden?.pluginId !== pluginId || hidden.panelId !== item.id)
  return (
    <>
      {panels.map(({ pluginId, item }) => {
        const pressed = open?.pluginId === pluginId && open.panelId === item.id
        return (
          <button
            key={`${pluginId}/${item.id}`}
            className={`${className} ${styles.panelToggle}`}
            title={item.title}
            aria-label={`${pressed ? 'Close' : 'Open'} ${item.title}`}
            aria-pressed={pressed}
            onClick={() => onToggle(pluginId, item.id)}
          >
            <PluginNode pluginId={pluginId} node={item.icon} />
          </button>
        )
      })}
    </>
  )
}

/** The panel that is open beside the page. */
export interface OpenPanel {
  pluginId: string
  panelId: string
  request: unknown
  requestId: number
}

/** The open panel, in the companion's place; it closes when its plug-in is gone. */
export function PluginPanelHost({ open, onClose }: { open: OpenPanel; onClose: () => void }) {
  const panels = useContributions('panel')
  const hostFor = useHostFor()
  const panel = panels.find((p) => p.pluginId === open.pluginId && p.item.id === open.panelId)
  useEffect(() => {
    if (!panel) onClose()
  }, [panel, onClose])
  if (!panel) return null
  return (
    <CompanionPanel label={panel.item.title}>
      <PluginView
        pluginId={open.pluginId}
        render={panel.item.render}
        props={{ host: hostFor(open.pluginId), request: open.request, requestId: open.requestId, close: onClose }}
      />
    </CompanionPanel>
  )
}

export const CARD_RENDERER_TIMEOUT_MS = 3000

type RendererResult = ReturnType<PluginCardRenderer> | undefined
type CardContext = Parameters<PluginCardRenderer>[1]

const isPromise = (value: unknown): value is Promise<string> => typeof (value as { then?: unknown } | null)?.then === 'function'

function callRenderer({ pluginId, item }: Contribution<'cardRenderer'>, html: string, context: CardContext): RendererResult {
  try {
    const result = item.render(html, context)
    if (isPromise(result)) {
      result.catch(() => {})
      return result
    }
    return typeof result === 'string' ? result : undefined
  } catch (e) {
    console.error(`Plug-in ${pluginId}: its card renderer threw`, e)
    return undefined
  }
}

async function settle(pluginId: string, result: Promise<string>): Promise<string | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`its card renderer took longer than ${CARD_RENDERER_TIMEOUT_MS / 1000} s`)), CARD_RENDERER_TIMEOUT_MS)
  })
  try {
    const html = await Promise.race([result, timeout])
    if (typeof html === 'string') return html
    reportPartError(pluginId, new Error('its card renderer returned something other than a string'))
  } catch (e) {
    reportPartError(pluginId, e)
  } finally {
    clearTimeout(timer)
  }
  return undefined
}

export interface CardRender {
  /** The result of the synchronous renderers; an asynchronous one is skipped. */
  html: string
  /** Runs the chain again with the asynchronous renderers' results (never rejects); null if none is asynchronous. */
  finish: (() => Promise<string>) | null
}

/** Runs the plug-ins' card renderers over a card side's HTML; one that throws is skipped. */
export function renderCardHtml(
  html: string,
  context: CardContext,
  renderers: readonly Contribution<'cardRenderer'>[] = registry.get('cardRenderer')
): CardRender {
  const first: { input: string; result: RendererResult }[] = []
  let out = html
  let hasAsync = false
  for (const renderer of renderers) {
    const result = callRenderer(renderer, out, context)
    first.push({ input: out, result })
    if (typeof result === 'string') out = result
    else if (result) hasAsync = true
  }
  if (!hasAsync) return { html: out, finish: null }

  let done: Promise<string> | undefined
  const finish = async (): Promise<string> => {
    let current = html
    for (const [i, renderer] of renderers.entries()) {
      const result = first[i].input === current ? first[i].result : callRenderer(renderer, current, context)
      const next = isPromise(result) ? await settle(renderer.pluginId, result) : result
      if (next !== undefined) current = next
    }
    return current
  }
  return { html: out, finish: () => (done ??= finish()) }
}

function frozenCopy<T>(value: T): Readonly<T> {
  const copy = structuredClone(value)
  const freeze = (node: unknown): void => {
    if (typeof node !== 'object' || node === null || Object.isFrozen(node)) return
    Object.freeze(node)
    Object.values(node).forEach(freeze)
  }
  freeze(copy)
  return copy
}

/**
 * The plug-ins' blocks among the statistics, after the built-in charts: of all decks (`deckIds` null) or of the decks of a
 * space. The numbers are loaded here, and only when a plug-in has such a block; the blocks get read-only copies.
 */
export function PluginStatsBlocks({ deckIds, version, notify }: { deckIds: readonly number[] | null; version: number; notify: Notify }) {
  const blocks = useContributions('statsBlock')
  return blocks.length > 0 ? <StatsBlocks blocks={blocks} deckIds={deckIds} version={version} notify={notify} /> : null
}

function StatsBlocks({ blocks, deckIds, version, notify }: { blocks: readonly Contribution<'statsBlock'>[]; deckIds: readonly number[] | null; version: number; notify: Notify }) {
  const hostFor = useHostFor()
  const scopeKey = JSON.stringify(deckIds)
  const stats = useLoad(() => window.api.stats(JSON.parse(scopeKey) as number[] | null), [scopeKey, version], notify)
  const heatmap = useLoad(() => window.api.heatmap(JSON.parse(scopeKey) as number[] | null), [scopeKey, version], notify)
  const statsCopy = useMemo(() => (stats ? frozenCopy(stats) : null), [stats])
  const heatmapCopy = useMemo(() => (heatmap ? frozenCopy(heatmap) : null), [heatmap])
  if (!statsCopy) return null
  return (
    <>
      {blocks.map(({ pluginId, item }) => (
        <div key={`${pluginId}/${item.id}`} className="panel">
          <h3>{item.title}</h3>
          <PluginView pluginId={pluginId} render={item.render} props={{ host: hostFor(pluginId), deck: null, deckIds, stats: statsCopy, heatmap: heatmapCopy }} />
        </div>
      ))}
    </>
  )
}
