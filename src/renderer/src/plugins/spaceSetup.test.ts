// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PluginHost, PluginSpaceSetup } from '../../../shared/pluginUi'
import { Registry, registrationsFor } from './registry'
import { finishSpaceSetups, type SpaceSetupValues } from './spaceSetup'

afterEach(() => void vi.restoreAllMocks())

const hostFor = (pluginId: string): PluginHost => ({ pluginId }) as unknown as PluginHost

function finish(created: Record<string, PluginSpaceSetup['onCreated']>, values: SpaceSetupValues) {
  const registry = new Registry()
  for (const [pluginId, onCreated] of Object.entries(created)) {
    registrationsFor(pluginId, ['space.setup'], registry).spaceSetup({ id: 'course', title: 'Course', render: () => null, onCreated })
  }
  const notify = vi.fn()
  finishSpaceSetups('Uni/Physics', values, hostFor, notify, registry)
  return notify
}

describe('after a space was created', () => {
  it('tells each part that has a value the path and that value', () => {
    const chosen = vi.fn()
    const cleared = vi.fn()
    const nothing = vi.fn()
    finish({ a: chosen, b: cleared, c: nothing }, { 'a/course': null, 'b/course': undefined, 'gone/course': 1 })
    expect(chosen).toHaveBeenCalledExactlyOnceWith({ path: 'Uni/Physics', value: null }, hostFor('a'))
    expect(cleared).not.toHaveBeenCalled()
    expect(nothing).not.toHaveBeenCalled()
  })

  it('reports what fails with the plug-in’s name and goes on with the others', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const last = vi.fn()
    const throws = (): never => {
      throw new Error('no course')
    }
    const notify = finish({ a: throws, b: () => Promise.reject(new Error('offline')), c: last }, { 'a/course': 1, 'b/course': 2, 'c/course': 3 })
    expect(last).toHaveBeenCalledOnce()
    await vi.waitFor(() => expect(notify.mock.calls).toEqual([['a: no course', 'error'], ['b: offline', 'error']]))
  })
})
