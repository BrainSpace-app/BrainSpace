import { describe, expect, it, vi } from 'vitest'
import { Registry, registrationsFor } from './registry'

const page = { id: 'main', title: 'Main', render: () => null }

describe('the plug-in registry', () => {
  it('keeps what each plug-in registered and removes one plug-in’s parts only', () => {
    const registry = new Registry()
    registrationsFor('a', ['page', 'deck.menu'], registry).page(page)
    registrationsFor('a', ['page', 'deck.menu'], registry).deckMenu({ id: 'm', label: 'Do', onClick: () => {} })
    registrationsFor('b', ['page'], registry).page(page)
    expect(registry.get('page').map((c) => c.pluginId)).toEqual(['a', 'b'])
    expect(registry.has('a')).toBe(true)

    registry.removePlugin('a')
    expect(registry.get('page').map((c) => c.pluginId)).toEqual(['b'])
    expect(registry.get('deckMenu')).toEqual([])
    expect(registry.has('a')).toBe(false)
  })

  it('rejects a part of the app the plug-in did not declare', () => {
    const registry = new Registry()
    const register = registrationsFor('a', ['page'], registry)
    expect(() => register.panel({ id: 'p', title: 'P', icon: null, render: () => null })).toThrow(/panel/)
    expect(() => register.cardRenderer((html) => html)).toThrow(/card\.render/)
    expect(registry.get('panel')).toEqual([])
  })

  it('maps each registration to its extension point', () => {
    const registry = new Registry()
    const register = registrationsFor(
      'a',
      ['nav', 'dashboard.block', 'deck.action', 'card.menu', 'editor.toolbar', 'note.toolbar', 'card.render', 'settings'],
      registry
    )
    register.nav({ id: 'n', label: 'N', pageId: 'main' })
    register.dashboardBlock({ id: 'b', title: 'B', render: () => null })
    register.deckAction({ id: 'd', label: 'D', onClick: () => {} })
    register.cardMenu({ id: 'c', label: 'C', onClick: () => {} })
    register.editorTool({ id: 'e', label: 'E', icon: null, run: () => {} })
    register.noteTool({ id: 'n', label: 'N', icon: null, run: () => {} })
    register.cardRenderer((html) => html)
    register.settings({ id: 's', title: 'S', render: () => null })
    for (const kind of ['nav', 'dashboardBlock', 'deckAction', 'cardMenu', 'editorTool', 'noteTool', 'cardRenderer', 'settings'] as const) {
      expect(registry.get(kind)).toHaveLength(1)
    }
  })

  it('registers a notes editor tool only when note.toolbar is declared, and not for editor.toolbar', () => {
    const registry = new Registry()
    const tool = { id: 'n', label: 'N', icon: null, run: () => {} }
    expect(() => registrationsFor('a', ['editor.toolbar'], registry).noteTool(tool)).toThrow(/note\.toolbar/)
    expect(() => registrationsFor('a', ['note.toolbar'], registry).editorTool(tool)).toThrow(/editor\.toolbar/)
    expect(() => registrationsFor('a', ['note.toolbar'], registry).noteTool({ id: 'n', label: 'N' } as never)).toThrow(/needs id, label, run/)
    expect(registry.get('noteTool')).toHaveLength(0)
  })

  it('accepts a menu item only for an id the manifest declares', () => {
    const registry = new Registry()
    const handler = { id: 'talk', run: () => {} }
    expect(() => registrationsFor('a', ['page'], registry, ['talk']).menuItem(handler)).toThrow(/menu\.item/)
    expect(() => registrationsFor('a', ['menu.item'], registry, ['other']).menuItem(handler)).toThrow(/“talk”.*menuItems/)
    expect(() => registrationsFor('a', ['menu.item'], registry).menuItem(handler)).toThrow(/menuItems/)
    expect(() => registrationsFor('a', ['menu.item'], registry, ['talk']).menuItem({ id: 'talk' } as never)).toThrow(/needs id, run/)
    expect(registry.get('menuItem')).toEqual([])
    const register = registrationsFor('a', ['menu.item'], registry, ['talk'])
    register.menuItem(handler)
    expect(registry.get('menuItem').map((c) => [c.pluginId, c.item.id])).toEqual([['a', 'talk']])
    expect(() => register.menuItem(handler)).toThrow(/twice/)
  })

  it('accepts a statistics block only for a declared point and id, and a well-formed one', () => {
    const registry = new Registry()
    const block = { id: 'streaks', title: 'Streaks', render: () => null }
    expect(() => registrationsFor('a', ['page'], registry, [], [], ['streaks']).statsBlock(block)).toThrow(/stats\.block/)
    expect(() => registrationsFor('a', ['stats.block'], registry, [], [], ['other']).statsBlock(block)).toThrow(/“streaks”.*statsBlocks/)
    expect(() => registrationsFor('a', ['stats.block'], registry, [], [], ['streaks']).statsBlock({ id: 'streaks', title: 'S' } as never)).toThrow(/needs id, title, render/)
    expect(registry.get('statsBlock')).toEqual([])
    const register = registrationsFor('a', ['stats.block'], registry, [], [], ['streaks'])
    register.statsBlock(block)
    expect(registry.get('statsBlock').map((c) => [c.pluginId, c.item.id])).toEqual([['a', 'streaks']])
    expect(() => register.statsBlock(block)).toThrow(/twice/)
  })

  it('accepts a graph view only for a declared point and id, and a well-formed one', () => {
    const registry = new Registry()
    const view = { id: 'radial', label: 'Radial', render: () => null }
    const declare = (points: Parameters<typeof registrationsFor>[1], ids: string[]) => registrationsFor('a', points, registry, [], [], [], ids)
    expect(() => declare(['page'], ['radial']).graphView(view)).toThrow(/graph\.view/)
    expect(() => declare(['graph.view'], ['other']).graphView(view)).toThrow(/“radial”.*graphViews/)
    expect(() => declare(['graph.view'], ['radial']).graphView({ id: 'radial', label: 'R' } as never)).toThrow(/needs id, label, render/)
    expect(registry.get('graphView')).toEqual([])
    const register = declare(['graph.view'], ['radial'])
    register.graphView(view)
    expect(registry.get('graphView').map((c) => [c.pluginId, c.item.id])).toEqual([['a', 'radial']])
    expect(() => register.graphView(view)).toThrow(/twice/)
  })

  it('rejects malformed and duplicate registrations', () => {
    const registry = new Registry()
    const register = registrationsFor('a', ['page'], registry)
    expect(() => register.page({ id: 'x' } as never)).toThrow(/needs id/)
    register.page(page)
    expect(() => register.page(page)).toThrow(/twice/)
  })

  it('tells listeners about changes, with a new list each time', () => {
    const registry = new Registry()
    const listener = vi.fn()
    registry.subscribe(listener)
    const before = registry.get('page')
    registrationsFor('a', ['page'], registry).page(page)
    expect(listener).toHaveBeenCalledTimes(1)
    expect(registry.get('page')).not.toBe(before)
    expect(before).toEqual([])
    registry.removePlugin('a')
    expect(listener).toHaveBeenCalledTimes(2)
    registry.removePlugin('a')
    expect(listener).toHaveBeenCalledTimes(2)
  })
})

describe('hiding a plug-in’s buttons', () => {
  const nav = { id: 'n', label: 'N', pageId: 'main' }

  it('takes a hidden part out of visible(kind) but keeps it in get(kind)', () => {
    const registry = new Registry()
    registrationsFor('a', ['nav'], registry).nav(nav)
    registry.setVisible('a', 'nav', 'n', false)
    expect(registry.visible('nav')).toEqual([])
    expect(registry.get('nav')).toHaveLength(1)
    registry.setVisible('a', 'nav', 'n', true)
    expect(registry.visible('nav')).toHaveLength(1)
  })

  it('gives the same array until something changes, and emits only on a real change', () => {
    const registry = new Registry()
    registrationsFor('a', ['nav'], registry).nav(nav)
    const listener = vi.fn()
    registry.subscribe(listener)
    const before = registry.visible('nav')
    expect(registry.visible('nav')).toBe(before)
    registry.setVisible('a', 'nav', 'n', true)
    expect(listener).not.toHaveBeenCalled()
    registry.setVisible('a', 'nav', 'n', false)
    expect(listener).toHaveBeenCalledTimes(1)
    expect(registry.visible('nav')).not.toBe(before)
    const hidden = registry.visible('nav')
    registry.setVisible('a', 'nav', 'n', false)
    expect(listener).toHaveBeenCalledTimes(1)
    expect(registry.visible('nav')).toBe(hidden)
  })

  it('changes only the plug-in’s own parts, and throws for an id it did not register or an unknown kind', () => {
    const registry = new Registry()
    registrationsFor('a', ['nav'], registry).nav(nav)
    registrationsFor('b', ['nav'], registry).nav({ ...nav, label: 'Other' })
    registry.setVisible('a', 'nav', 'n', false)
    expect(registry.visible('nav').map((c) => c.pluginId)).toEqual(['b'])
    expect(() => registry.setVisible('c', 'nav', 'n', false)).toThrow(/“n”/)
    expect(() => registry.setVisible('a', 'nav', 'missing', false)).toThrow(/“missing”/)
    expect(() => registry.setVisible('a', 'page' as never, 'n', false)).toThrow(/“page”/)
  })

  it('forgets the hidden parts of a plug-in that is removed, and of all when cleared', () => {
    const registry = new Registry()
    registrationsFor('a', ['nav'], registry).nav(nav)
    registry.setVisible('a', 'nav', 'n', false)
    registry.removePlugin('a')
    registrationsFor('a', ['nav'], registry).nav(nav)
    expect(registry.visible('nav')).toHaveLength(1)

    registry.setVisible('a', 'nav', 'n', false)
    registry.clear()
    registrationsFor('a', ['nav'], registry).nav(nav)
    expect(registry.visible('nav')).toHaveLength(1)
  })
})
