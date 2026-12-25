import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zipSync } from 'fflate'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { answerCard } from '../coreOps'
import { Store } from '../db'
import { PluginManager } from '../pluginManager'
import { PluginSettings } from '../pluginStore'
import { MemorySecrets, type SecretStore } from '../secrets'
import { packFolder, readManifest, stageArchive } from '../pluginInstall'
import { Service } from '../service'
import { serviceHandlers } from '../serviceHandlers'
import { copyFixture } from './pluginFixtures'

let root: string
let store: Store
let service: Service
let manager: PluginManager

const dataDir = (): string => join(root, 'data')
const pluginsDir = (): string => join(dataDir(), 'plugins')

const create = (secrets?: SecretStore): PluginManager =>
  new PluginManager({
    pluginsDir: pluginsDir(),
    dataDir: dataDir(),
    mediaDir: join(root, 'media'),
    handlers: () => serviceHandlers(service, manager),
    emit: () => {},
    mcpEndpoint: () => null,
    secrets,
    timing: { checks: { processMs: 3000, coreMs: 20_000, hookMs: 1000 }, hooks: { notify: 600, filter: 600 }, windowMs: 400, requestMs: 3000 }
  })

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'brainspace-plugin-install-'))
  store = new Store(join(root, 'test.db'))
  service = new Service(store)
  manager = create()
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
    await manager.setPluginSetting('fake-hooks', 'language', 'de')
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
    await manager.setPluginSetting('fake-hooks', 'language', 'de')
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

  describe('with a keychain', () => {
    let keychain: MemorySecrets

    beforeEach(async () => {
      manager.stop()
      keychain = new MemorySecrets()
      manager = create(keychain)
      await manager.install(source('fake-hooks'))
      await new PluginSettings(join(dataDir(), 'plugin-data'), keychain).setWithSecrets('fake-hooks', '_apiKey', 'secret')
    })

    it('deletes the plug-in\'s secrets with its data', async () => {
      await manager.uninstall('fake-hooks', true)
      expect(keychain.values.size).toBe(0)
      expect(existsSync(join(dataDir(), 'plugin-data', 'fake-hooks'))).toBe(false)
    })

    it('keeps them with the data', async () => {
      await manager.uninstall('fake-hooks', false)
      expect([...keychain.values.keys()]).toEqual(['fake-hooks/_apiKey'])
    })

    it('goes on when the keychain cannot delete them', async () => {
      keychain.delete = () => Promise.reject(new Error('locked'))
      await manager.uninstall('fake-hooks', true)
      expect(info('fake-hooks')).toBeUndefined()
      expect(existsSync(join(dataDir(), 'plugin-data', 'fake-hooks'))).toBe(false)
    })

    it('does not wait for a keychain that does not answer', async () => {
      const deleted = vi.fn(() => new Promise<void>(() => {}))
      keychain.delete = deleted
      await manager.uninstall('fake-hooks', true)
      await vi.waitFor(() => expect(deleted).toHaveBeenCalled())
      expect(info('fake-hooks')).toBeUndefined()
      expect(existsSync(join(dataDir(), 'plugin-data', 'fake-hooks'))).toBe(false)
      expect(deleted).toHaveBeenCalledWith('fake-hooks/_apiKey')
      await expect(manager.install(source('fake-hooks'))).resolves.toBeDefined()
    })

    it('deletes every secret, also when one cannot be deleted', async () => {
      await manager.setPluginSetting('fake-hooks', '_token', 'abc')
      const del = keychain.delete.bind(keychain)
      keychain.delete = (name) => (name.endsWith('_apiKey') ? Promise.reject(new Error('locked')) : del(name))
      await manager.uninstall('fake-hooks', true)
      await vi.waitFor(() => expect([...keychain.values.keys()]).toEqual(['fake-hooks/_apiKey']))
    })

    it('does not delete a secret that is entered after a reinstall', async () => {
      let release: (() => void) | undefined
      const del = keychain.delete.bind(keychain)
      keychain.delete = (name) => new Promise((resolve) => (release = () => resolve(del(name))))
      await manager.uninstall('fake-hooks', true)
      await vi.waitFor(() => expect(release).toBeDefined())
      await manager.install(source('fake-hooks'))
      const entered = manager.setPluginSetting('fake-hooks', '_apiKey', 'new')
      release?.()
      await entered
      expect([...keychain.values.entries()]).toEqual([['fake-hooks/_apiKey', '"new"']])
    })

    it('does not bring the data back when a secret was being stored during the uninstall', async () => {
      let fail = (_: Error): void => {}
      keychain.set = () => new Promise((_, reject) => (fail = reject))
      const storing = manager.setPluginSetting('fake-hooks', '_token', 'abc').catch((e: Error) => e.message)
      await manager.uninstall('fake-hooks', true)
      fail(new Error('The keychain did not answer.'))
      expect(await storing).toMatch(/did not answer/)
      expect(existsSync(join(dataDir(), 'plugin-data', 'fake-hooks'))).toBe(false)
    })

    it('tells the window when the keychain cannot keep a secret, and keeps it out of the settings file', async () => {
      keychain.set = () => Promise.reject(new Error('locked'))
      await expect(manager.setPluginSetting('fake-hooks', '_token', 'abc')).rejects.toThrow(/keychain could not keep _token/)
      expect(readFileSync(join(dataDir(), 'plugin-data', 'fake-hooks', 'settings.json'), 'utf8')).not.toContain('abc')
    })

    it('keeps a secret the window sets in the keychain, and removes it when the window clears it', async () => {
      await manager.setPluginSetting('fake-hooks', '_token', 'abc')
      expect(keychain.values.get('fake-hooks/_token')).toBe('"abc"')
      expect(readFileSync(join(dataDir(), 'plugin-data', 'fake-hooks', 'settings.json'), 'utf8')).not.toContain('abc')
      await manager.setPluginSetting('fake-hooks', '_token', null)
      expect([...keychain.values.keys()]).toEqual(['fake-hooks/_apiKey'])
    })

    it('says so when the keychain cannot remove a secret the window clears', async () => {
      keychain.delete = () => Promise.reject(new Error('locked'))
      await expect(manager.setPluginSetting('fake-hooks', '_apiKey', null)).rejects.toThrow('locked')
    })
  })

  it('rejects an unknown plug-in and a path that leads out', async () => {
    await expect(manager.uninstall('nope', false)).rejects.toThrow('not installed')
    mkdirSync(join(dataDir(), 'keep'), { recursive: true })
    await expect(manager.uninstall('../keep', true)).rejects.toThrow('not installed')
    expect(existsSync(join(dataDir(), 'keep'))).toBe(true)
  })
})

describe('archive limits', () => {
  const manifest = new TextEncoder().encode(JSON.stringify({ id: 'x', name: 'X', version: '1.0.0', api: 1, ui: 'ui.js' }))
  const staging = (): string => join(root, 'staging')

  it('refuses a zip bomb from the sizes in its directory, without inflating anything', () => {
    const zip = zipSync({ 'plugin.json': manifest, 'ui.js': new Uint8Array(64) })
    const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength)
    let patched = 0
    for (let i = 0; i + 46 <= zip.length; i++) {
      if (view.getUint32(i, true) === 0x02014b50) {
        view.setUint32(i + 24, 700_000_000, true)
        patched++
      }
    }
    expect(patched).toBe(2)
    const started = Date.now()
    expect(() => stageArchive(zip, staging())).toThrow('The plug-in is too large')
    expect(Date.now() - started).toBeLessThan(500)
    expect(existsSync(staging()) ? readdirSync(staging()) : []).toEqual([])
  })

  it('refuses a real archive that expands past the limit before unpacking it', () => {
    const zip = zipSync({ 'plugin.json': manifest, 'big.bin': new Uint8Array(3_000_000) })
    expect(zip.length).toBeLessThan(20_000)
    expect(() => stageArchive(zip, staging(), { maxBytes: 1_000_000, maxFiles: 10 })).toThrow('The plug-in is too large')
  })

  it('refuses a stored file that is larger than its header says, from the size it really has', () => {
    const zip = zipSync({ 'plugin.json': manifest, 'big.bin': new Uint8Array(3_000_000) }, { level: 0 })
    const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength)
    for (let i = 0; i + 46 <= zip.length; i++) if (view.getUint32(i, true) === 0x02014b50) view.setUint32(i + 24, 0, true)
    expect(() => stageArchive(zip, staging(), { maxBytes: 1_000_000, maxFiles: 10 })).toThrow('The plug-in is too large')
  })

  it('adds up the sizes of many small files', () => {
    const files: Record<string, Uint8Array> = { 'plugin.json': manifest }
    for (let i = 0; i < 10; i++) files[`f${i}.bin`] = new Uint8Array(1000)
    expect(() => stageArchive(zipSync(files), staging(), { maxBytes: 5000, maxFiles: 100 })).toThrow('The plug-in is too large')
  })

  it('refuses an archive with too many files', () => {
    const files: Record<string, Uint8Array> = { 'plugin.json': manifest }
    for (let i = 0; i < 20; i++) files[`f${i}.txt`] = new Uint8Array(1)
    expect(() => stageArchive(zipSync(files), staging(), { maxBytes: 1_000_000, maxFiles: 10 })).toThrow('The plug-in has too many files')
  })

  it('still unpacks an archive within the limits', () => {
    const staged = stageArchive(zipSync({ 'plugin.json': manifest, 'ui.js': new Uint8Array(10) }), staging(), { maxBytes: 1000, maxFiles: 2 })
    expect(staged.manifest.id).toBe('x')
  })
})

describe('the icon of a plug-in', () => {
  const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"/>'
  const withIcon = (icon: string | undefined, file?: [string, string | Buffer]): string => {
    const dir = copyFixture('fake-hooks', pluginsDir())
    const manifest = JSON.parse(readFileSync(join(dir, 'plugin.json'), 'utf8')) as Record<string, unknown>
    writeFileSync(join(dir, 'plugin.json'), JSON.stringify({ ...manifest, icon }))
    if (file) writeFileSync(join(dir, file[0]), file[1])
    return dir
  }

  it('is read from the manifest, and a file that is missing is refused', () => {
    expect(readManifest(withIcon('icon.svg', ['icon.svg', SVG]))).toMatchObject({ icon: 'icon.svg' })
    rmSync(join(pluginsDir(), 'fake-hooks'), { recursive: true })
    expect(() => readManifest(withIcon('icon.svg'))).toThrow('The icon icon.svg is missing')
  })

  it('is refused when it is not a PNG, SVG or WebP file, or leaves the folder', () => {
    expect(() => readManifest(withIcon('icon.gif', ['icon.gif', 'x']))).toThrow('.png, .svg or .webp')
    rmSync(join(pluginsDir(), 'fake-hooks'), { recursive: true })
    expect(() => readManifest(withIcon('../icon.png'))).toThrow('inside the plug-in')
  })

  it('shows in the list as a data address, and as null when there is none or it is too large', async () => {
    withIcon('icon.svg', ['icon.svg', SVG])
    await manager.start()
    expect(manager.list().find((p) => p.id === 'fake-hooks')!.icon).toBe(`data:image/svg+xml;base64,${Buffer.from(SVG).toString('base64')}`)
    manager.stop()

    writeFileSync(join(pluginsDir(), 'fake-hooks', 'icon.svg'), Buffer.alloc(300 * 1024, 'a'))
    manager = create()
    await manager.start()
    expect(manager.list().find((p) => p.id === 'fake-hooks')!.icon).toBeNull()
  })

  it('is null for a plug-in without one', async () => {
    copyFixture('fake-hooks', pluginsDir())
    await manager.start()
    expect(manager.list().find((p) => p.id === 'fake-hooks')!.icon).toBeNull()
  })
})
