import { describe, expect, it, vi } from 'vitest'
import type { ExtensionPoint, PluginManifest } from '../../shared/plugins'
import { parseManifest } from '../../shared/plugins'
import { ProcessHooks, type HookObserver, type HookTarget } from '../pluginHooks'

const target = (id: string, extend: ExtensionPoint[], answer: (point: string, args: unknown[], ms: number) => unknown): HookTarget => {
  const manifest: PluginManifest = parseManifest({ id, name: id.toUpperCase(), version: '1', api: 1, main: 'main.js', extends: extend })
  return { id, name: manifest.name, manifest, call: (point, args, ms) => new Promise((resolve) => resolve(answer(point, args, ms))) }
}

const observer = (): HookObserver & { failures: string[]; works: string[] } => {
  const o = { failures: [] as string[], works: [] as string[], failed: (t: HookTarget, m: string) => void o.failures.push(`${t.id}: ${m}`), worked: (t: HookTarget) => void o.works.push(t.id) }
  return o
}

const accept = (answer: unknown): number | null => (typeof answer === 'number' ? answer : null)

describe('ProcessHooks (forgiving)', () => {
  it('tells only the plug-ins that hook into the point, and goes on when one fails', async () => {
    const seen: string[] = []
    const o = observer()
    const hooks = new ProcessHooks(
      () => [
        target('a', ['study.afterAnswer'], () => void seen.push('a')),
        target('b', ['study.afterAnswer'], () => {
          throw new Error('broken')
        }),
        target('c', ['study.beforeAnswer'], () => void seen.push('c'))
      ],
      { strict: false, observer: o }
    )
    await hooks.notify('study.afterAnswer', { x: 1 })
    expect(seen).toEqual(['a'])
    expect(o.failures).toEqual(['b: study.afterAnswer: broken'])
    expect(o.works).toEqual(['a'])
  })

  it('leaves out the plug-in named as the one that caused an event, and can tell one plug-in only', async () => {
    const seen: string[] = []
    const tellers = (): HookTarget[] => ['a', 'b', 'c'].map((id) => target(id, id === 'c' ? ['app.ready'] : ['cards.changed', 'app.ready'], (p) => void seen.push(`${id} ${p}`)))
    const hooks = new ProcessHooks(tellers, { strict: false })
    await hooks.notify('cards.changed', {}, 'a')
    expect(seen).toEqual(['b cards.changed'])
    seen.length = 0
    await hooks.notifyOne('b', 'app.ready', {})
    await hooks.notifyOne('b', 'cards.changed', {})
    await hooks.notifyOne('zzz', 'app.ready', {})
    expect(seen).toEqual(['b app.ready', 'b cards.changed'])
  })

  it('hands a value through the plug-ins one after the other and drops answers the core does not accept', async () => {
    const o = observer()
    const hooks = new ProcessHooks(
      () => [
        target('a', ['study.outcome'], (_p, [v]) => (v as number) + 1),
        target('b', ['study.outcome'], () => 'nonsense'),
        target('c', ['study.outcome'], () => null),
        target('d', ['study.outcome'], (_p, [v]) => (v as number) * 10)
      ],
      { strict: false, observer: o }
    )
    expect(await hooks.filter('study.outcome', 1, accept)).toBe(20)
    expect(o.failures).toEqual(['b: study.outcome: it answered with something the app cannot use'])
    expect(o.works).toEqual(['a', 'c', 'd'])
  })

  it('gives the first answer of a plug-in that answers, skipping those that fail or have none', async () => {
    const hooks = new ProcessHooks(
      () => [
        target('a', ['cards.suggestVariants'], () => {
          throw new Error('no network')
        }),
        target('b', ['cards.suggestVariants'], () => null),
        target('c', ['cards.suggestVariants'], (_p, args) => ({ args })),
        target('d', ['cards.suggestVariants'], () => 'never')
      ],
      { strict: false, observer: observer() }
    )
    expect(await hooks.provide('cards.suggestVariants', 'front', 'back')).toEqual({ args: ['front', 'back'] })
    expect(await new ProcessHooks(() => [], { strict: false }).provide('cards.suggestVariants')).toBeUndefined()
  })

  it('uses the timeouts for each kind of hook', async () => {
    const asked: Record<string, number> = {}
    const hooks = new ProcessHooks(() => [target('a', ['study.beforeAnswer', 'study.outcome', 'cards.suggestVariants'], (p, _a, ms) => void (asked[p] = ms))], {
      strict: false,
      timeouts: { notify: 11, filter: 22, provide: 33 }
    })
    await hooks.notify('study.beforeAnswer', 1)
    await hooks.filter('study.outcome', 1, accept)
    await hooks.provide('cards.suggestVariants')
    expect(asked).toEqual({ 'study.beforeAnswer': 11, 'study.outcome': 22, 'cards.suggestVariants': 33 })
  })

  it('says which plug-ins offer a point, and calls one by its id', async () => {
    const hooks = new ProcessHooks(() => [target('a', ['export.format'], (_p, args) => `a ${args.join()}`), target('b', ['import.format'], () => 'b')], { strict: false })
    expect(hooks.has('export.format')).toBe(true)
    expect(hooks.has('mcp.tool')).toBe(false)
    expect(hooks.ids('import.format')).toEqual(['b'])
    expect(await hooks.callPlugin('a', 'export.format', 'x', 2)).toBe('a x,2')
    await expect(hooks.callPlugin('a', 'import.format')).rejects.toThrow('not on or does not offer')
    await expect(hooks.callPlugin('zzz', 'import.format')).rejects.toThrow('zzz')
  })

  it('passes the error of a plug-in’s own function on to the caller', async () => {
    const hooks = new ProcessHooks(() => [target('a', ['import.format'], () => {
      throw new Error('This file is not a quiz')
    })], { strict: false })
    await expect(hooks.callPlugin('a', 'import.format')).rejects.toThrow('This file is not a quiz')
  })
})

describe('ProcessHooks (strict)', () => {
  it('throws with the plug-in’s name and the point when a hook fails', async () => {
    const hooks = new ProcessHooks(() => [target('a', ['study.beforeAnswer'], () => {
      throw new Error('boom')
    })], { strict: true })
    await expect(hooks.notify('study.beforeAnswer', 1)).rejects.toThrow('A (study.beforeAnswer): boom')
  })

  it('throws when an answer is not accepted', async () => {
    const hooks = new ProcessHooks(() => [target('a', ['study.outcome'], () => 'tomorrow')], { strict: true })
    await expect(hooks.filter('study.outcome', 1, accept)).rejects.toThrow('cannot use')
  })

  it('does not call plug-ins that do not hook into a point', async () => {
    const call = vi.fn()
    const hooks = new ProcessHooks(() => [target('a', ['page'], call)], { strict: true })
    await hooks.notify('study.beforeAnswer', 1)
    expect(call).not.toHaveBeenCalled()
  })
})
