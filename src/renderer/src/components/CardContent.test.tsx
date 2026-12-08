// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrainSpaceApi } from '../../../shared/api'
import type { PluginCardRenderer } from '../../../shared/pluginUi'
import { setPluginInfos } from '../plugins/info'
import { registrationsFor, registry } from '../plugins/registry'
import { CardContent } from './CardContent'

// DOMPurify does not parse correctly in happy-dom; this stand-in removes what the tests insert
vi.mock('dompurify', () => ({
  default: {
    addHook: () => {},
    sanitize: (html: string) => html.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/\son\w+="[^"]*"/gi, '')
  }
}))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let host: HTMLElement
let root: Root
let report: ReturnType<typeof vi.fn>

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  report = vi.fn(() => Promise.resolve())
  window.api = { pluginUiReport: report } as unknown as BrainSpaceApi
  setPluginInfos([])
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  registry.clear()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const face = (): string => host.querySelector('.face')!.innerHTML

function deferred<T = string>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const show = (content = '<b>x</b>', cardId: number | null = 1, side: 'front' | 'back' = 'front') =>
  act(() => root.render(<CardContent content={content} side={side} cardId={cardId} />))

const register = (pluginId: string, render: PluginCardRenderer): void => {
  registry.markLoaded(pluginId)
  registrationsFor(pluginId, ['card.render'], registry).cardRenderer(render)
}

describe('CardContent with card renderers', () => {
  it('shows a card without asynchronous renderers once, without extra work', () => {
    const calls = vi.fn((html: string) => `${html}!`)
    register('sync', calls)
    const renders = vi.fn()
    const Probe = () => {
      renders()
      return <CardContent content="a" side="front" />
    }
    act(() => root.render(<Probe />))
    expect(face()).toBe('a!')
    expect(calls).toHaveBeenCalledTimes(1)
    expect(renders).toHaveBeenCalledTimes(1)
  })

  it('shows the first pass at once and the awaited result when it arrives', async () => {
    const late = deferred()
    register('async', () => late.promise)
    show('<b>x</b>')
    expect(face()).toBe('<b>x</b>')
    await act(() => Promise.resolve(late.resolve('<i>done</i>')))
    expect(face()).toBe('<i>done</i>')
  })

  it('does not run the asynchronous renderer again for an unrelated render', async () => {
    const render = vi.fn(() => Promise.resolve('<i>done</i>'))
    register('async', render)
    show('a')
    await act(() => Promise.resolve())
    show('a')
    await act(() => Promise.resolve())
    expect(render).toHaveBeenCalledTimes(1)
    expect(face()).toBe('<i>done</i>')
  })

  it('passes the output of the previous renderer on: sync then async', async () => {
    const late = deferred()
    const second = vi.fn(() => late.promise)
    register('one', (html) => `${html}1`)
    register('two', second)
    show('a')
    expect(face()).toBe('a1')
    expect(second).toHaveBeenCalledTimes(1)
    expect(second).toHaveBeenCalledWith('a1', { side: 'front', cardId: 1 })
    await act(() => Promise.resolve(late.resolve('a1-async')))
    expect(face()).toBe('a1-async')
    expect(second).toHaveBeenCalledTimes(1)
  })

  it('passes the awaited result on: async then sync', async () => {
    const late = deferred()
    const second = vi.fn((html: string) => `${html}2`)
    register('one', () => late.promise)
    register('two', second)
    show('a')
    expect(face()).toBe('a2')
    await act(() => Promise.resolve(late.resolve('A')))
    expect(second).toHaveBeenLastCalledWith('A', { side: 'front', cardId: 1 })
    expect(face()).toBe('A2')
  })

  it('awaits two asynchronous renderers in order, each with the previous result', async () => {
    const first = deferred()
    const second = vi.fn((html: string) => Promise.resolve(`${html}+two`))
    register('one', () => first.promise)
    register('two', second)
    show('a')
    expect(second).toHaveBeenCalledWith('a', expect.anything())
    await act(() => Promise.resolve(first.resolve('one')))
    expect(second).toHaveBeenLastCalledWith('one', expect.anything())
    expect(face()).toBe('one+two')
  })

  it('sanitizes the awaited result', async () => {
    register('async', () => Promise.resolve('<b onclick="x()">ok</b><script>alert(1)</script><img src="x" onerror="y()">'))
    show('a')
    await act(() => Promise.resolve())
    expect(host.querySelector('script')).toBeNull()
    expect(face()).not.toContain('onerror')
    expect(face()).not.toContain('onclick')
    expect(face()).toContain('ok')
  })

  it('drops a result that arrives after the card changed', async () => {
    const late = deferred()
    register('async', (html) => (html === 'old' ? late.promise : Promise.resolve('never')))
    show('old')
    show('new')
    expect(face()).toBe('new')
    await act(() => Promise.resolve(late.resolve('stale')))
    expect(face()).toBe('never')
  })

  it.each([
    ['content', () => show('b')],
    ['side', () => show('a', 1, 'back')],
    ['card', () => show('a', 2)]
  ])('drops a result that arrives after the %s changed', async (_name, change) => {
    const first = deferred()
    const render = vi.fn((html: string, { side, cardId }: { side: string; cardId: number | null }) =>
      side === 'front' && cardId === 1 && html === 'a' ? first.promise : Promise.resolve(html)
    )
    register('async', render)
    show('a')
    change()
    await act(() => Promise.resolve(first.resolve('stale')))
    expect(face()).not.toBe('stale')
  })

  it('drops a result that arrives after the component was removed', async () => {
    const late = deferred()
    register('async', () => late.promise)
    show('a')
    act(() => root.render(<p>gone</p>))
    await act(() => Promise.resolve(late.resolve('stale')))
    expect(host.textContent).toBe('gone')
  })

  it('runs the chain again when another renderer is registered', async () => {
    register('async', () => Promise.resolve('A'))
    show('a')
    await act(() => Promise.resolve())
    expect(face()).toBe('A')
    act(() => registrationsFor('late', ['card.render'], registry).cardRenderer((html) => `${html}+late`))
    await act(() => Promise.resolve())
    expect(face()).toBe('A+late')
  })

  describe('a renderer that fails', () => {
    const cases: [string, PluginCardRenderer][] = [
      ['rejects', () => Promise.reject(new Error('no'))],
      ['resolves to something that is not a string', () => Promise.resolve(42 as never)],
      ['throws asynchronously', async () => {
        await Promise.resolve()
        throw new Error('boom')
      }]
    ]

    it.each(cases)('keeps the previous output when it %s, and reports once', async (failure, bad) => {
      // a plug-in's failure is reported once per load, and loads in the same millisecond count as one
      const pluginId = `bad: ${failure}`
      register(pluginId, bad)
      register('after', (html) => `${html}+after`)
      show('a')
      await act(() => Promise.resolve())
      expect(face()).toBe('a+after')
      show('b')
      await act(() => Promise.resolve())
      expect(face()).toBe('b+after')
      expect(report).toHaveBeenCalledTimes(1)
      expect(report).toHaveBeenCalledWith(pluginId, false, expect.stringContaining('failed to show'))
    })

    it('gives up on a renderer after 3 seconds and passes its input on', async () => {
      vi.useFakeTimers()
      const never = deferred()
      register('slow', () => never.promise)
      register('after', (html) => `${html}+after`)
      show('a')
      expect(face()).toBe('a+after')
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2999)
      })
      expect(report).not.toHaveBeenCalled()
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1)
      })
      expect(face()).toBe('a+after')
      expect(report).toHaveBeenCalledTimes(1)
      expect(report).toHaveBeenCalledWith('slow', false, expect.stringContaining('3 s'))
    })

    it('keeps the other asynchronous renderers working', async () => {
      register('bad', () => Promise.reject(new Error('no')))
      register('good', (html) => Promise.resolve(`${html}+good`))
      show('a')
      await act(() => Promise.resolve())
      expect(face()).toBe('a+good')
    })

    it('does not break the card when a synchronous renderer throws', async () => {
      register('bad', () => {
        throw new Error('bad')
      })
      register('async', (html) => Promise.resolve(`${html}+async`))
      show('a')
      await act(() => Promise.resolve())
      expect(face()).toBe('a+async')
    })
  })
})
