import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Store } from '../db'
import { GraphMethods } from '../graphMethods'
import { EmbeddingCache } from '../embeddings'
import { PluginManager } from '../pluginManager'
import { Service } from '../service'
import { serviceHandlers } from '../serviceHandlers'
import { copyFixture } from './pluginFixtures'

let root: string
let store: Store
let service: Service
let manager: PluginManager

const dataDir = (): string => join(root, 'data')
const pluginsDir = (): string => join(dataDir(), 'plugins')
const stateFile = (): string => join(dataDir(), 'plugins.json')

const create = (): PluginManager =>
  new PluginManager({
    pluginsDir: pluginsDir(),
    dataDir: dataDir(),
    mediaDir: join(root, 'media'),
    handlers: () => serviceHandlers(service, manager),
    emit: () => {},
    mcpEndpoint: () => null,
    timing: { checks: { processMs: 15_000, coreMs: 20_000, hookMs: 1000 }, hooks: { notify: 600, filter: 600 }, windowMs: 15_000, requestMs: 3000 }
  })

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'brainspace-plugin-agreement-'))
  store = new Store(join(root, 'test.db'))
  service = new Service(store)
  manager = create()
})
afterEach(() => {
  manager.stop()
  store.close()
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
})

const copyIn = (name: string): string => copyFixture(name, pluginsDir())
const source = (name: string): string => copyFixture(name, join(root, 'sources'))
const info = (id: string) => manager.list().find((p) => p.id === id)!
const stored = () => JSON.parse(readFileSync(stateFile(), 'utf8')) as { plugins: Record<string, { agreed?: object }>; agreementRequired?: boolean; developerMode?: boolean }
const log = (id: string): string => {
  const file = join(dataDir(), 'plugin-data', id, 'events.log')
  return existsSync(file) ? readFileSync(file, 'utf8') : ''
}
const windowLoads = (): void => {
  for (const plugin of manager.uiSources()) manager.reportUi(plugin.id, true, null)
}
const restart = async (): Promise<void> => {
  manager.stop()
  manager = create()
  await manager.start()
  windowLoads()
}
const poll = async (): Promise<void> => {
  for (let i = 0; i < 2; i++) await manager.pollChanges()
}
const append = (id: string, file: string, text = '\n;'): void => {
  const path = join(pluginsDir(), id, file)
  writeFileSync(path, readFileSync(path, 'utf8') + text)
}
const changeManifest = (id: string, change: Record<string, unknown>): void => {
  const path = join(pluginsDir(), id, 'plugin.json')
  writeFileSync(path, JSON.stringify({ ...(JSON.parse(readFileSync(path, 'utf8')) as object), ...change }))
}
const agree = async (id: string) => manager.installStaged((await manager.review(id)).token)
const install = async (name: string): Promise<void> => {
  await manager.install(source(name))
  windowLoads()
}

describe('a plug-in that was copied in', () => {
  it('is listed and runs nothing until the user agrees, whether it was there at the start or came later', async () => {
    copyIn('fake-hooks')
    await manager.start()
    copyIn('themes-only')
    await poll()
    for (const id of ['fake-hooks', 'themes-only']) expect(info(id)).toMatchObject({ status: 'unconfirmed', enabled: true, check: null })
    expect(existsSync(join(dataDir(), 'plugin-data', 'fake-hooks'))).toBe(false)
    expect(manager.uiSources()).toEqual([])
    expect(manager.themes()).toEqual([])
    expect(manager.has('study.outcome')).toBe(false)
    expect(() => manager.readUiFile('fake-hooks', 'ui/module.js')).toThrow('no window file')
    await expect(manager.call('fake-hooks', 'echo')).rejects.toThrow('until you agree')
    expect(manager.notices().map((n) => n.id).sort()).toEqual(['fake-hooks', 'themes-only'])
  })

  it('cannot be started by its switch or a reload', async () => {
    copyIn('fake-hooks')
    await manager.start()
    await manager.reload('fake-hooks')
    await manager.setEnabled('fake-hooks', false)
    await manager.reload('fake-hooks')
    expect(info('fake-hooks')).toMatchObject({ status: 'disabled', check: null })
    await manager.setEnabled('fake-hooks', true)
    expect(info('fake-hooks')).toMatchObject({ status: 'unconfirmed', check: null })
  })

  it('starts with the usual checks once the user agreed, and again after a restart', async () => {
    copyIn('fake-hooks')
    await manager.start()
    const preview = await manager.review('fake-hooks')
    expect(preview).toMatchObject({ id: 'fake-hooks', name: 'Fake hooks', permissions: ['cards'], installed: null, inPlace: true })
    expect(await manager.installStaged(preview.token)).toMatchObject({ ok: true, name: 'Fake hooks', version: '1.0.0' })
    windowLoads()
    expect(info('fake-hooks')).toMatchObject({ status: 'ok', check: { ok: true } })
    expect(manager.notices()).toEqual([])
    await restart()
    expect(info('fake-hooks').status).toBe('ok')
  })

  it('stays off when the user refuses', async () => {
    const folder = copyIn('fake-hooks')
    await manager.start()
    const { token } = await manager.review('fake-hooks')
    manager.discardStaged(token)
    expect(existsSync(folder)).toBe(true)
    expect((await manager.installStaged(token)).ok).toBe(false)
    expect(info('fake-hooks').status).toBe('unconfirmed')
  })

  it('is not started when its files changed while the user looked', async () => {
    copyIn('fake-hooks')
    await manager.start()
    const { token } = await manager.review('fake-hooks')
    append('fake-hooks', 'main.mjs')
    await expect(manager.installStaged(token)).rejects.toThrow('changed again')
    expect(info('fake-hooks').status).toBe('unconfirmed')
  })

  it('is turned off when it fails its checks after the user agreed', async () => {
    copyIn('throws-in-study')
    await manager.start()
    expect(await agree('throws-in-study')).toMatchObject({ ok: false, error: expect.stringContaining('Studying broke') as string })
    expect(info('throws-in-study')).toMatchObject({ status: 'failed', enabled: false })
  })
})

describe('a plug-in whose files change', () => {
  it('stops and does not load the new files until the user agrees', async () => {
    await manager.start()
    await install('fake-hooks')
    expect(info('fake-hooks').status).toBe('ok')
    append('fake-hooks', 'ui/module.js')
    await poll()
    expect(info('fake-hooks').status).toBe('unconfirmed')
    expect(manager.uiSources()).toEqual([])
    expect(manager.has('study.outcome')).toBe(false)
    expect(await agree('fake-hooks')).toMatchObject({ ok: true })
    windowLoads()
    expect(info('fake-hooks').status).toBe('ok')
  })

  it.each(['plugin.json', 'main.mjs', 'backend.mjs', 'ui/module.js', 'ui/style.css'])('is noticed when %s changed while the app was closed', async (file) => {
    await install('fake-hooks')
    manager.stop()
    append('fake-hooks', file, '\n')
    await restart()
    expect(info('fake-hooks').status).toBe('unconfirmed')
  })

  it('is noticed when a file of the same size and time took the place of another, or a file came along', async () => {
    await install('ui-only')
    manager.stop()
    const path = join(pluginsDir(), 'ui-only', 'ui', 'module.js')
    const { atime, mtime } = statSync(path)
    const text = readFileSync(path, 'utf8')
    writeFileSync(path, `${text.slice(0, -1)} `)
    utimesSync(path, atime, mtime)
    await restart()
    expect(info('ui-only').status).toBe('unconfirmed')
    writeFileSync(path, text)
    await poll()
    await restart()
    expect(info('ui-only').status).toBe('ok')
    writeFileSync(join(pluginsDir(), 'ui-only', 'bunfig.toml'), '')
    await restart()
    expect(info('ui-only').status).toBe('unconfirmed')
  })

  it('goes on when its files were only written again, or the system left a file of its own', async () => {
    await manager.start()
    await install('ui-only')
    append('ui-only', 'ui/module.js', '')
    utimesSync(join(pluginsDir(), 'ui-only', 'ui', 'module.js'), new Date(1000), new Date(1000))
    writeFileSync(join(pluginsDir(), 'ui-only', '.DS_Store'), 'x')
    await poll()
    windowLoads()
    expect(info('ui-only').status).toBe('ok')
  })

  it('shows the permissions that are new since the user last agreed', async () => {
    await install('fake-hooks')
    changeManifest('fake-hooks', { version: '1.1.0', permissions: ['cards', 'network'] })
    await restart()
    changeManifest('fake-hooks', { version: '1.2.0', permissions: ['cards', 'network', 'programs'] })
    await poll()
    const expected = { installed: { version: '1.0.0', permissions: ['cards'] }, newPermissions: ['network', 'programs'] }
    expect(await manager.review('fake-hooks')).toMatchObject({ version: '1.2.0', ...expected })
    expect(await manager.stage(join(pluginsDir(), 'fake-hooks'))).toMatchObject(expected)
  })

  it('does not start its script or give the window its module between the change and the next look', async () => {
    await install('fake-hooks')
    append('fake-hooks', 'ui/module.js')
    expect(() => manager.readUiFile('fake-hooks', 'ui/module.js')).toThrow('until you agree')
    expect(info('fake-hooks').status).toBe('unconfirmed')
    await agree('fake-hooks')
    append('fake-hooks', 'backend.mjs')
    const before = log('fake-hooks')
    ;(manager as unknown as { entries: Map<string, { process: { stop(): void } }> }).entries.get('fake-hooks')!.process.stop()
    await expect(manager.call('fake-hooks', 'echo')).rejects.toThrow('until you agree')
    expect(info('fake-hooks').status).toBe('unconfirmed')
    expect(log('fake-hooks')).toBe(before)
  })

  it('keeps what needs it waiting, and starts that again with it', async () => {
    await install('base-provider')
    await install('adapter')
    expect(info('adapter').status).toBe('ok')
    append('base-provider', 'main.mjs')
    await manager.start()
    await manager.reload('base-provider')
    expect(info('base-provider').status).toBe('unconfirmed')
    expect(info('adapter')).toMatchObject({ status: 'waiting', enabled: true, waitingReason: expect.stringContaining('waits for your agreement') as string })
    await agree('base-provider')
    windowLoads()
    expect(info('adapter').status).toBe('ok')
  })
})

describe('installing and removing', () => {
  it('asks no second question after the dialog, also for an update', async () => {
    await install('fake-hooks')
    expect(info('fake-hooks').status).toBe('ok')
    const next = source('fake-hooks')
    writeFileSync(join(next, 'main.mjs'), `${readFileSync(join(next, 'main.mjs'), 'utf8')}\n`)
    const { token } = await manager.stage(next)
    expect(await manager.installStaged(token)).toMatchObject({ ok: true, updated: true })
    await restart()
    expect(info('fake-hooks').status).toBe('ok')
  })

  it('goes back to the version the user agreed to when an update fails', async () => {
    await install('fake-hooks')
    const next = source('fake-hooks')
    writeFileSync(join(next, 'main.mjs'), 'process.exit(1)')
    expect(await manager.install(next)).toMatchObject({ ok: false, updated: true })
    windowLoads()
    expect(info('fake-hooks').status).toBe('ok')
  })

  it('forgets the agreement with the plug-in', async () => {
    await install('ui-only')
    await manager.uninstall('ui-only', false)
    copyIn('ui-only')
    await poll()
    await restart()
    expect(info('ui-only').status).toBe('unconfirmed')
  })
})

describe('the first start with this version', () => {
  const earlier = (state: object = { plugins: {}, loading: [] }): void => {
    mkdirSync(dataDir(), { recursive: true })
    writeFileSync(stateFile(), JSON.stringify(state))
  }

  it('takes the plug-ins that are there as agreed, once', async () => {
    earlier({ plugins: { 'ui-only': { enabled: true, check: null } }, loading: [] })
    copyIn('ui-only')
    copyIn('themes-only')
    await restart()
    expect(info('ui-only').status).toBe('ok')
    expect(info('themes-only').status).toBe('ok')
    copyIn('fake-hooks')
    append('ui-only', 'ui/module.js')
    await restart()
    expect(info('themes-only').status).toBe('ok')
    expect(info('ui-only').status).toBe('unconfirmed')
    expect(info('fake-hooks').status).toBe('unconfirmed')
  })

  it('counts also when there are no plug-ins', async () => {
    earlier()
    await restart()
    expect(stored().agreementRequired).toBe(true)
    copyIn('ui-only')
    await restart()
    expect(info('ui-only').status).toBe('unconfirmed')
  })

  it.each(['', '{ not json', 'null', '[]', '{}'])('takes nothing as agreed with the unreadable state file %j', async (text) => {
    mkdirSync(dataDir(), { recursive: true })
    writeFileSync(stateFile(), text)
    copyIn('ui-only')
    await restart()
    expect(info('ui-only').status).toBe('unconfirmed')
  })
})

describe('developer mode', () => {
  it('is off at first, loads what was copied in or changed without asking, and is remembered', async () => {
    expect(manager.developerMode).toBe(false)
    copyIn('ui-only')
    await manager.start()
    await manager.setDeveloperMode(true)
    windowLoads()
    expect(info('ui-only').status).toBe('ok')
    append('ui-only', 'ui/module.js')
    await poll()
    windowLoads()
    expect(info('ui-only').status).toBe('ok')
    await restart()
    expect(manager.developerMode).toBe(true)
    expect(info('ui-only').status).toBe('ok')
  })

  it('leaves the plug-ins that changed meanwhile waiting for agreement when it is turned off, and the others running', async () => {
    await install('fake-hooks')
    await install('themes-only')
    await manager.setDeveloperMode(true)
    append('fake-hooks', 'main.mjs')
    await poll()
    windowLoads()
    expect(info('fake-hooks').status).toBe('ok')
    await manager.setDeveloperMode(false)
    expect(info('fake-hooks').status).toBe('unconfirmed')
    expect(info('themes-only').status).toBe('ok')
  })

  it('does not turn on a plug-in the user switched off', async () => {
    copyIn('ui-only')
    await manager.start()
    await manager.setEnabled('ui-only', false)
    await manager.setDeveloperMode(true)
    expect(info('ui-only').status).toBe('disabled')
  })
})

describe('a plug-in with embedding methods', () => {
  it('may download its model into its folder, and is not started by the card graph after a change', async () => {
    await install('fake-embeddings')
    mkdirSync(join(pluginsDir(), 'fake-embeddings', 'models'))
    writeFileSync(join(pluginsDir(), 'fake-embeddings', 'models', 'model.onnx'), 'x')
    await restart()
    expect(info('fake-embeddings').status).toBe('ok')

    const mayStart = vi.fn(() => manager.mayRun('fake-embeddings'))
    const cache = new EmbeddingCache(join(root, 'embeddings.db'))
    const graph = new GraphMethods(pluginsDir(), cache, { mayStart }, (id) => manager.isUsable(id))
    append('fake-embeddings', 'main.mjs')
    expect((await graph.list()).find((m) => m.id.startsWith('fake-embeddings/'))).toMatchObject({ ready: false })
    expect(mayStart).toHaveBeenCalled()
    expect(info('fake-embeddings').status).toBe('unconfirmed')
    graph.stop()
    cache.close()
  })
})
