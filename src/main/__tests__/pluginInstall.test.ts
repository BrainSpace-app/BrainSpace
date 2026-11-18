import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zipSync } from 'fflate'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { answerCard } from '../coreOps'
import { Store } from '../db'
import { PluginManager } from '../pluginManager'
import { packFolder, readManifest } from '../pluginInstall'
import { Service } from '../service'
import { serviceHandlers } from '../serviceHandlers'
import { copyFixture } from './pluginFixtures'

let root: string
let store: Store
let service: Service
let manager: PluginManager

const dataDir = (): string => join(root, 'data')
const pluginsDir = (): string => join(dataDir(), 'plugins')

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'brainspace-plugin-install-'))
  store = new Store(join(root, 'test.db'))
  service = new Service(store)
  manager = new PluginManager({
    pluginsDir: pluginsDir(),
    dataDir: dataDir(),
    mediaDir: join(root, 'media'),
    handlers: () => serviceHandlers(service, manager),
    emit: () => {},
    mcpEndpoint: () => null,
    timing: { checks: { processMs: 3000, coreMs: 20_000, hookMs: 1000 }, hooks: { notify: 600, filter: 600 }, windowMs: 400, requestMs: 3000 }
  })
})
afterEach(() => {
  manager.stop()
  store.close()
  rmSync(root, { recursive: true, force: true })
})

const source = (name: string, as?: string): string => copyFixture(name, join(root, 'sources'), as)
const info = (id: string) => manager.list().find((p) => p.id === id)
const withVersion = (folder: string, version: string, change: Record<string, unknown> = {}): void => {
  const file = join(folder, 'plugin.json')
  writeFileSync(file, JSON.stringify({ ...(JSON.parse(readFileSync(file, 'utf8')) as object), version, ...change }))
}

describe('install', () => {
  it('installs a plug-in from a folder, checks it and turns it on', async () => {
    const result = await manager.install(source('fake-hooks'))
    expect(result).toEqual({ id: 'fake-hooks', name: 'Fake hooks', version: '1.0.0', updated: false, previousVersion: null, ok: true })
    expect(info('fake-hooks')).toMatchObject({ enabled: true })
    expect(existsSync(join(pluginsDir(), 'fake-hooks', 'main.mjs'))).toBe(true)
    expect(manager.has('study.outcome')).toBe(true)
  })

  it('installs a plug-in from a .bsplugin archive, as bytes and as a file', async () => {
    const folder = source('fake-hooks')
    const bytes = packFolder(folder)
    expect((await manager.install(bytes)).ok).toBe(true)
    await manager.uninstall('fake-hooks', true)
    const file = join(root, 'fake-hooks.bsplugin')
    writeFileSync(file, bytes)
    expect(await manager.install(file)).toMatchObject({ ok: true, updated: false })
    expect(info('fake-hooks')!.status).not.toBe('failed')
  })

  it('refuses an archive with a file outside its folder (zip slip), installing nothing', async () => {
    const folder = source('ui-only')
    const manifest = readFileSync(join(folder, 'plugin.json'))
    const archive = zipSync({ 'plugin.json': manifest, 'ui/module.js': readFileSync(join(folder, 'ui', 'module.js')), '../escaped.txt': new TextEncoder().encode('x') })
    const result = await manager.install(archive)
    expect(result).toMatchObject({ ok: false, id: '' })
    expect(result.error).toContain('outside its folder')
    expect(existsSync(join(dataDir(), 'escaped.txt'))).toBe(false)
    expect(existsSync(join(pluginsDir(), 'ui-only'))).toBe(false)
    expect(manager.list()).toEqual([])
    const staging = join(dataDir(), 'plugin-staging')
    expect(existsSync(staging) ? readdirSync(staging) : []).toEqual([])
  })

  it('refuses files that are not plug-ins', async () => {
    expect((await manager.install(new Uint8Array([1, 2, 3]))).error).toContain('cannot be unpacked')
    expect((await manager.install(zipSync({ 'readme.txt': new Uint8Array([1]) }))).error).toContain('no plugin.json')
    expect((await manager.install(join(root, 'nothing-here'))).ok).toBe(false)
    const dir = mkdtempSync(join(root, 'empty-'))
    expect((await manager.install(dir)).error).toContain('no plugin.json')
  })

  it('refuses a plug-in whose script is outside its folder', async () => {
    const folder = source('fake-hooks')
    withVersion(folder, '1.0.0', { main: '../outside.mjs' })
    const result = await manager.install(folder)
    expect(result.ok).toBe(false)
    expect(result.error).toContain('inside the plug-in')
  })

  it('keeps a new plug-in that fails its checks installed but off, with the failed check to see', async () => {
    const result = await manager.install(source('crash-at-start'))
    expect(result).toMatchObject({ ok: false, id: 'crash-at-start', updated: false })
    expect(result.error).toContain('boom')
    expect(info('crash-at-start')).toMatchObject({ enabled: false, status: 'failed', check: { ok: false } })
    expect(manager.notices().map((n) => n.id)).toEqual(['crash-at-start'])
    expect(existsSync(join(pluginsDir(), 'crash-at-start'))).toBe(true)
  })
})

describe('update', () => {
  it('replaces the code, keeps the data, and runs the new version', async () => {
    const folder = source('fake-hooks')
    await manager.install(folder)
    manager.setPluginSetting('fake-hooks', 'language', 'de')
    const card = service.addCard({ deckId: 1, front: 'Q', back: 'A', tags: '' }).id
    await answerCard(service, manager, card, 3, 10)
    withVersion(folder, '2.0.0')
    expect(await manager.install(packFolder(folder))).toMatchObject({ ok: true, updated: true, previousVersion: '1.0.0', version: '2.0.0' })
    expect(info('fake-hooks')!.version).toBe('2.0.0')
    expect(manager.pluginSettings('fake-hooks')).toEqual({ language: 'de' })
    expect(readFileSync(join(dataDir(), 'plugin-data', 'fake-hooks', 'events.log'), 'utf8')).toContain(`before ${card}`)
    expect(existsSync(join(dataDir(), 'plugin-backup')) ? readdirSync(join(dataDir(), 'plugin-backup')) : []).toEqual([])
  })

  it('rolls an update back that fails its checks: the old version is back, runs, and the user is told', async () => {
    const folder = source('fake-hooks')
    await manager.install(folder)
    const broken = source('fake-hooks', 'fake-hooks-v2')
    withVersion(broken, '2.0.0')
    const main = readFileSync(join(broken, 'main.mjs'), 'utf8')
    writeFileSync(join(broken, 'main.mjs'), main.replace(/'study\.beforeAnswer': .*/, "'study.beforeAnswer': () => { throw new Error('v2 is broken') },"))
    const result = await manager.install(packFolder(broken))
    expect(result).toMatchObject({ ok: false, updated: true, previousVersion: '1.0.0', version: '2.0.0' })
    expect(result.error).toContain('v2 is broken')
    expect(info('fake-hooks')).toMatchObject({ version: '1.0.0', enabled: true })
    expect(readManifest(join(pluginsDir(), 'fake-hooks')).version).toBe('1.0.0')
    expect(manager.notices()[0].reason).toMatch(/update to 2\.0\.0 failed.*Version 1\.0\.0 is still installed/)
    expect(manager.has('study.beforeAnswer')).toBe(true)
    const card = service.addCard({ deckId: 1, front: 'Q', back: 'A', tags: '' }).id
    await answerCard(service, manager, card, 3, 10)
    expect(service.getCard(card).reps).toBe(1)
    expect(await manager.call('fake-hooks', 'decks', [])).toBe(1)
    expect(existsSync(join(dataDir(), 'plugin-backup')) ? readdirSync(join(dataDir(), 'plugin-backup')) : []).toEqual([])
  })

  it('rolls an update back that crashes at start', async () => {
    const folder = source('fake-hooks')
    await manager.install(folder)
    const broken = source('fake-hooks', 'fake-hooks-v2')
    withVersion(broken, '2.0.0')
    writeFileSync(join(broken, 'main.mjs'), 'process.exit(1)')
    expect((await manager.install(packFolder(broken))).ok).toBe(false)
    expect(info('fake-hooks')).toMatchObject({ version: '1.0.0', enabled: true })
  })
})

describe('uninstall', () => {
  it('removes the code and what is remembered of the plug-in, and keeps its data unless asked', async () => {
    await manager.install(source('fake-hooks'))
    manager.setPluginSetting('fake-hooks', 'language', 'de')
    await manager.uninstall('fake-hooks', false)
    expect(info('fake-hooks')).toBeUndefined()
    expect(existsSync(join(pluginsDir(), 'fake-hooks'))).toBe(false)
    expect(existsSync(join(dataDir(), 'plugin-data', 'fake-hooks', 'settings.json'))).toBe(true)
    expect(manager.has('study.outcome')).toBe(false)
    expect((JSON.parse(readFileSync(join(dataDir(), 'plugins.json'), 'utf8')) as { plugins: unknown }).plugins).toEqual({})

    await manager.install(source('fake-hooks'))
    expect(manager.pluginSettings('fake-hooks')).toEqual({ language: 'de' })
    await manager.uninstall('fake-hooks', true)
    expect(existsSync(join(dataDir(), 'plugin-data', 'fake-hooks'))).toBe(false)
  })

  it('rejects an unknown plug-in and a path that leads out', async () => {
    await expect(manager.uninstall('nope', false)).rejects.toThrow('not installed')
    mkdirSync(join(dataDir(), 'keep'), { recursive: true })
    await expect(manager.uninstall('../keep', true)).rejects.toThrow('not installed')
    expect(existsSync(join(dataDir(), 'keep'))).toBe(true)
  })
})
