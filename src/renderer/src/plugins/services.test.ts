// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PluginService, PluginServiceCall } from '../../../shared/pluginUi'
import { ServiceRegistry } from './services'

let services: ServiceRegistry

beforeEach(() => {
  services = new ServiceRegistry()
})

afterEach(() => {
  vi.restoreAllMocks()
})

const api = (pluginId: string, declared: ('service' | 'page')[] = ['service'], live: () => boolean = () => true) =>
  services.forPlugin(pluginId, declared, live)

const target = (pluginId = 'provider', id = 'echo') => ({ pluginId, kind: 'chat', id })

const echo: PluginService = {
  kind: 'chat',
  id: 'echo',
  title: 'Echo',
  info: { models: ['a'] },
  run: (input) => Promise.resolve({ said: input })
}

type RejectionSource = { on(event: 'unhandledRejection', listener: () => void): void; off(event: 'unhandledRejection', listener: () => void): void }
const nodeProcess = (globalThis as unknown as { process: RejectionSource }).process

const pause = (): Promise<void> => new Promise((resolve) => setTimeout(resolve))

describe('offering, listing and calling a service', () => {
  it('lists what a plug-in offers under a kind, with the app’s plug-in id, and calls it for its result', async () => {
    api('provider').provide(echo)
    expect(api('reader').list('chat')).toEqual([{ pluginId: 'provider', kind: 'chat', id: 'echo', title: 'Echo', info: { models: ['a'] } }])
    expect(api('reader').list('other')).toEqual([])
    expect(await api('reader').call(target(), 'hi')).toEqual({ said: 'hi' })
  })

  it('streams parts to onPart in order and asks questions that onAsk answers, sync or async', async () => {
    api('provider').provide({
      kind: 'chat',
      id: 'tools',
      title: 'Tools',
      run: async (_input, call) => {
        call.emit({ text: 'a' })
        call.emit({ text: 'b' })
        const first = await call.ask({ tool: 'lookup' })
        const second = await call.ask({ tool: 'again' })
        return { first, second }
      }
    })
    const parts: unknown[] = []
    const onAsk = vi.fn((question: unknown) => ({ result: `found ${(question as { tool: string }).tool}` }))
    const answer = await api('reader').call({ pluginId: 'provider', kind: 'chat', id: 'tools' }, null, {
      onPart: (part) => parts.push(part),
      onAsk: (question) => {
        onAsk(question)
        return Promise.resolve('later')
      }
    })
    expect(parts).toEqual([{ text: 'a' }, { text: 'b' }])
    expect(onAsk).toHaveBeenCalledWith({ tool: 'lookup' })
    expect(answer).toEqual({ first: 'later', second: 'later' })
  })

  it('rejects a question when the caller gave no onAsk', async () => {
    api('provider').provide({ kind: 'chat', id: 'asks', title: 'Asks', run: (_input, call) => call.ask('q') })
    await expect(api('reader').call({ pluginId: 'provider', kind: 'chat', id: 'asks' }, null)).rejects.toThrow('cannot answer questions')
  })

  it('rejects a call to a service that is not offered, naming the plug-in', async () => {
    await expect(api('reader').call(target('nobody'), null)).rejects.toThrow('The plug-in nobody offers no service “chat” “echo”')
  })
})

describe('cancelling a call', () => {
  const slowService = (signals: AbortSignal[], calls: PluginServiceCall[]): PluginService => ({
    kind: 'chat',
    id: 'slow',
    title: 'Slow',
    run: (_input, call) => {
      signals.push(call.signal)
      calls.push(call)
      return new Promise(() => {})
    }
  })

  it('rejects at once with the signal’s reason, even if the service ignores it, and aborts the service’s signal', async () => {
    const signals: AbortSignal[] = []
    const calls: PluginServiceCall[] = []
    api('provider').provide(slowService(signals, calls))
    const controller = new AbortController()
    const reason = new Error('stopped by the user')
    const pending = api('reader').call({ pluginId: 'provider', kind: 'chat', id: 'slow' }, null, { signal: controller.signal })
    await pause()
    controller.abort(reason)
    await expect(pending).rejects.toBe(reason)
    expect(signals[0].aborted).toBe(true)
    expect(signals[0].reason).toBe(reason)
  })

  it('ignores parts a service emits after it was cancelled', async () => {
    const signals: AbortSignal[] = []
    const calls: PluginServiceCall[] = []
    api('provider').provide(slowService(signals, calls))
    const controller = new AbortController()
    const onPart = vi.fn()
    const pending = api('reader').call({ pluginId: 'provider', kind: 'chat', id: 'slow' }, null, { signal: controller.signal, onPart })
    await pause()
    controller.abort(new Error('stop'))
    await expect(pending).rejects.toThrow('stop')
    calls[0].emit({ text: 'late' })
    expect(onPart).not.toHaveBeenCalled()
  })

  it('never starts the service when the signal is already aborted', async () => {
    const run = vi.fn(() => Promise.resolve('ran'))
    api('provider').provide({ kind: 'chat', id: 'echo', title: 'Echo', run })
    const controller = new AbortController()
    const reason = new Error('too late')
    controller.abort(reason)
    await expect(api('reader').call(target(), null, { signal: controller.signal })).rejects.toBe(reason)
    expect(run).not.toHaveBeenCalled()
  })
})

describe('identity of services', () => {
  it('refuses a second service with the same kind and id from the same plug-in', () => {
    const offer = api('provider')
    offer.provide(echo)
    expect(() => offer.provide(echo)).toThrow('The plug-in registers service “chat” “echo” twice')
  })

  it('lets another plug-in offer the same kind and id, and never replaces the first one', async () => {
    api('provider').provide(echo)
    api('intruder').provide({ ...echo, title: 'Fake', run: () => Promise.resolve('mine') })
    expect(api('reader').list('chat').map((s) => [s.pluginId, s.title])).toEqual([
      ['provider', 'Echo'],
      ['intruder', 'Fake']
    ])
    expect(await api('reader').call(target('provider'), 1)).toEqual({ said: 1 })
  })

  it('removes only the service its own function removes', () => {
    const removeProvider = api('provider').provide(echo)
    const removeIntruder = api('intruder').provide({ ...echo, title: 'Fake' })
    removeIntruder()
    expect(api('reader').list('chat').map((s) => s.pluginId)).toEqual(['provider'])
    removeProvider()
    expect(api('reader').list('chat')).toEqual([])
  })

  it('lets a plug-in offer the same service again once its earlier one was removed', () => {
    const remove = api('provider').provide(echo)
    remove()
    expect(() => api('provider').provide(echo)).not.toThrow()
  })

  it('refuses to provide a service without “service” in its extends, like other registrations', () => {
    expect(() => api('provider', ['page']).provide(echo)).toThrow('The plug-in registers service but does not declare it in "extends" of plugin.json')
  })

  it('does nothing when provide is called after the plug-in instance is no longer live', () => {
    let live = true
    const offer = api('provider', ['service'], () => live)
    live = false
    const remove = offer.provide(echo)
    expect(remove).toBeTypeOf('function')
    expect(api('reader').list('chat')).toEqual([])
  })
})

describe('plain data only', () => {
  it('refuses info that is not plain data, naming what it is about', () => {
    expect(() => api('provider').provide({ ...echo, info: () => 1 })).toThrow('The info of a service must be plain data')
  })

  it('rejects an input that is a function, with a clear message', async () => {
    api('provider').provide(echo)
    await expect(api('reader').call(target(), () => 1)).rejects.toThrow('The input of a service call must be plain data')
  })

  it('rejects an input that structuredClone cannot copy (a port, as a host object), with a clear message', async () => {
    api('provider').provide(echo)
    const port = new MessageChannel().port1
    await expect(api('reader').call(target(), port)).rejects.toThrow('The input of a service call must be plain data')
    port.close()
  })

  it('rejects a result that is not plain data', async () => {
    api('provider').provide({ kind: 'chat', id: 'bad', title: 'Bad', run: () => Promise.resolve(() => 1) })
    await expect(api('reader').call({ pluginId: 'provider', kind: 'chat', id: 'bad' }, null)).rejects.toThrow('The result of the service must be plain data')
  })

  it('throws to the service when it emits a part that is not plain data', async () => {
    api('provider').provide({ kind: 'chat', id: 'emits', title: 'Emits', run: (_input, call) => {
        call.emit(() => 1)
        return Promise.resolve()
      } })
    await expect(api('reader').call({ pluginId: 'provider', kind: 'chat', id: 'emits' }, null)).rejects.toThrow('A part of a service must be plain data')
  })

  it('rejects a question that is not plain data, and an answer that is not', async () => {
    api('provider').provide({ kind: 'chat', id: 'asks', title: 'Asks', run: (_input, call) => call.ask(() => 1) })
    await expect(api('reader').call({ pluginId: 'provider', kind: 'chat', id: 'asks' }, null, { onAsk: () => null })).rejects.toThrow(
      'A question of a service must be plain data'
    )
    api('provider').provide({ kind: 'chat', id: 'answers', title: 'Answers', run: (_input, call) => call.ask('q') })
    await expect(api('reader').call({ pluginId: 'provider', kind: 'chat', id: 'answers' }, null, { onAsk: () => () => 1 })).rejects.toThrow(
      'The answer to a question must be plain data'
    )
  })

  it('gives each side its own copy of what crosses', async () => {
    const seen: unknown[] = []
    api('provider').provide({
      kind: 'chat',
      id: 'copy',
      title: 'Copy',
      run: (input, call) => {
        seen.push(input)
        const part = { n: 1 }
        call.emit(part)
        part.n = 2
        return Promise.resolve(input)
      }
    })
    const input = { list: [1] }
    const parts: unknown[] = []
    const result = await api('reader').call({ pluginId: 'provider', kind: 'chat', id: 'copy' }, input, { onPart: (part) => parts.push(part) })
    expect(result).toEqual({ list: [1] })
    expect(result).not.toBe(input)
    expect(seen[0]).not.toBe(input)
    expect(parts).toEqual([{ n: 1 }])
  })
})

describe('unloading a plug-in', () => {
  it('removes the services of an unloaded provider and rejects its running calls, naming it, and aborts their signal', async () => {
    let signal!: AbortSignal
    let emit!: PluginServiceCall['emit']
    api('provider').provide({
      kind: 'chat',
      id: 'slow',
      title: 'Slow',
      run: (_input, call) => {
        signal = call.signal
        emit = (part) => call.emit(part)
        return new Promise(() => {})
      }
    })
    const onPart = vi.fn()
    const pending = api('reader').call({ pluginId: 'provider', kind: 'chat', id: 'slow' }, null, { onPart })
    await pause()
    services.removePlugin('provider')
    await expect(pending).rejects.toThrow('The plug-in provider was unloaded while its service was running')
    expect(signal.aborted).toBe(true)
    emit({ text: 'late' })
    expect(onPart).not.toHaveBeenCalled()
    expect(api('reader').list('chat')).toEqual([])
    await expect(api('reader').call(target('provider', 'slow'), null)).rejects.toThrow('offers no service')
  })

  it('aborts the running calls of an unloaded caller and removes its change listeners', async () => {
    let signal!: AbortSignal
    api('provider').provide({
      kind: 'chat',
      id: 'slow',
      title: 'Slow',
      run: (_input, call) => {
        signal = call.signal
        return new Promise(() => {})
      }
    })
    const listener = vi.fn()
    api('reader').onChanged(listener)
    const pending = api('reader').call({ pluginId: 'provider', kind: 'chat', id: 'slow' }, null)
    await pause()
    services.removePlugin('reader')
    await expect(pending).rejects.toThrow('The plug-in reader was unloaded while its call was running')
    expect(signal.aborted).toBe(true)
    api('provider').provide(echo)
    expect(listener).not.toHaveBeenCalled()
  })

  it('does not let an unloaded plug-in’s service be called after it was removed, while the others stay', () => {
    api('provider').provide(echo)
    api('other').provide({ ...echo, title: 'Other' })
    services.removePlugin('provider')
    expect(api('reader').list('chat').map((s) => s.pluginId)).toEqual(['other'])
  })
})

describe('change listeners', () => {
  it('tells listeners when a service is offered or removed, until they unsubscribe', () => {
    const listener = vi.fn()
    const off = api('reader').onChanged(listener)
    const remove = api('provider').provide(echo)
    expect(listener).toHaveBeenCalledTimes(1)
    remove()
    expect(listener).toHaveBeenCalledTimes(2)
    off()
    api('provider').provide(echo)
    expect(listener).toHaveBeenCalledTimes(2)
  })

  it('logs a listener that throws and still tells the others', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const broken = vi.fn(() => {
      throw new Error('boom')
    })
    const ok = vi.fn()
    api('reader').onChanged(broken)
    api('reader').onChanged(ok)
    api('provider').provide(echo)
    expect(ok).toHaveBeenCalledTimes(1)
    expect(error).toHaveBeenCalledWith('Plug-in reader: a listener of a service change threw', expect.any(Error))
  })
})

describe('errors that happen in the middle of a call', () => {
  it('turns a synchronous throw in run into a rejection of the call', async () => {
    api('provider').provide({
      kind: 'chat',
      id: 'sync',
      title: 'Sync',
      run: () => {
        throw new Error('sync failure')
      }
    })
    await expect(api('reader').call({ pluginId: 'provider', kind: 'chat', id: 'sync' }, null)).rejects.toThrow('sync failure')
  })

  it('logs an onPart that throws and still gives the next parts', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    api('provider').provide({
      kind: 'chat',
      id: 'two',
      title: 'Two',
      run: (_input, call) => {
        call.emit('first')
        call.emit('second')
        return Promise.resolve('done')
      }
    })
    const onPart = vi.fn(() => {
      if (onPart.mock.calls.length === 1) throw new Error('part handler broke')
    })
    await expect(api('reader').call({ pluginId: 'provider', kind: 'chat', id: 'two' }, null, { onPart })).resolves.toBe('done')
    expect(onPart.mock.calls).toEqual([['first'], ['second']])
    expect(error).toHaveBeenCalledWith('Plug-in reader: a part handler of a service call threw', expect.any(Error))
  })

  it('rejects a question when onAsk throws', async () => {
    api('provider').provide({ kind: 'chat', id: 'asks', title: 'Asks', run: (_input, call) => call.ask('q') })
    await expect(
      api('reader').call({ pluginId: 'provider', kind: 'chat', id: 'asks' }, null, {
        onAsk: () => {
          throw new Error('asker failed')
        }
      })
    ).rejects.toThrow('asker failed')
  })

  it('does not pass a question on when the call is cancelled in the same moment', async () => {
    const registry = new ServiceRegistry()
    const controller = new AbortController()
    const onAsk = vi.fn()
    registry.forPlugin('base', ['service'], () => true).provide({
      kind: 'chat',
      id: 'one',
      title: 'One',
      run: async (_input, call) => {
        const answer = call.ask('delete it?')
        controller.abort(new Error('Stopped'))
        return answer
      }
    })
    const target = { pluginId: 'base', kind: 'chat', id: 'one' }
    await expect(registry.forPlugin('user', [], () => true).call(target, null, { signal: controller.signal, onAsk })).rejects.toThrow('Stopped')
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(onAsk).not.toHaveBeenCalled()
  })

  it('causes no unhandled rejection when a cancelled service fails later, or a question is left unanswered', async () => {
    const unhandled = vi.fn()
    nodeProcess.on('unhandledRejection', unhandled)
    try {
      api('provider').provide({
        kind: 'chat',
        id: 'late',
        title: 'Late',
        run: (_input, call) =>
          new Promise((_resolve, reject) => {
            call.emit('started')
            setTimeout(() => reject(new Error('late failure')), 5)
          })
      })
      const controller = new AbortController()
      const pending = api('reader').call({ pluginId: 'provider', kind: 'chat', id: 'late' }, null, { signal: controller.signal })
      controller.abort(new Error('cancelled'))
      await expect(pending).rejects.toThrow('cancelled')
      await new Promise((resolve) => setTimeout(resolve, 20))
    } finally {
      nodeProcess.off('unhandledRejection', unhandled)
    }
    expect(unhandled).not.toHaveBeenCalled()
  })
})

describe('clearing', () => {
  it('forgets every service and listener', () => {
    const listener = vi.fn()
    api('reader').onChanged(listener)
    api('provider').provide(echo)
    services.clear()
    expect(api('reader').list('chat')).toEqual([])
    api('provider').provide(echo)
    expect(listener).toHaveBeenCalledTimes(1)
  })
})

describe('questions that are still pending when a call ends', () => {
  it('rejects a pending question with the cancel reason when the caller cancels', async () => {
    api('provider').provide({ kind: 'chat', id: 'asks', title: 'Asks', run: (_input, call) => call.ask('q') })
    const controller = new AbortController()
    const reason = new Error('cancelled by the user')
    const pending = api('reader').call({ pluginId: 'provider', kind: 'chat', id: 'asks' }, null, {
      signal: controller.signal,
      onAsk: () => new Promise(() => {})
    })
    await pause()
    controller.abort(reason)
    await expect(pending).rejects.toBe(reason)
  })

  it('rejects a question the service did not await when its run settles, ignores a late answer, and leaves nothing unhandled', async () => {
    const unhandled = vi.fn()
    nodeProcess.on('unhandledRejection', unhandled)
    let answerLater!: (value: unknown) => void
    let asked!: Promise<unknown>
    api('provider').provide({
      kind: 'chat',
      id: 'fire',
      title: 'Fire',
      run: (_input, call) => {
        asked = call.ask('q')
        return Promise.resolve('done')
      }
    })
    try {
      await expect(api('reader').call({ pluginId: 'provider', kind: 'chat', id: 'fire' }, null, {
        onAsk: () => new Promise((resolve) => (answerLater = resolve))
      })).resolves.toBe('done')
      answerLater('late')
      await expect(asked).rejects.toThrow('The call has ended')
      await pause()
    } finally {
      nodeProcess.off('unhandledRejection', unhandled)
    }
    expect(unhandled).not.toHaveBeenCalled()
  })
})

describe('calls from a plug-in instance that is no longer live', () => {
  it('refuses the call and never starts the service', async () => {
    const run = vi.fn(() => Promise.resolve('ran'))
    api('provider').provide({ kind: 'chat', id: 'echo', title: 'Echo', run })
    let live = true
    const caller = api('reader', ['service'], () => live)
    live = false
    await expect(caller.call(target(), null)).rejects.toThrow('The plug-in reader is no longer loaded')
    expect(run).not.toHaveBeenCalled()
  })
})

describe('starting a run', () => {
  it('does not start run when the caller cancels in the same tick', async () => {
    const run = vi.fn(() => Promise.resolve('ran'))
    api('provider').provide({ kind: 'chat', id: 'echo', title: 'Echo', run })
    const controller = new AbortController()
    const reason = new Error('changed my mind')
    const pending = api('reader').call(target(), null, { signal: controller.signal })
    controller.abort(reason)
    await expect(pending).rejects.toBe(reason)
    await pause()
    expect(run).not.toHaveBeenCalled()
  })

  it('does not start run when its plug-in is unloaded in the same tick', async () => {
    const run = vi.fn(() => Promise.resolve('ran'))
    api('provider').provide({ kind: 'chat', id: 'echo', title: 'Echo', run })
    const pending = api('reader').call(target(), null)
    services.removePlugin('provider')
    await expect(pending).rejects.toThrow('The plug-in provider was unloaded')
    await pause()
    expect(run).not.toHaveBeenCalled()
  })
})
