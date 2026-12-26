import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zipSync } from 'fflate'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { sanitizeBackgroundGroups } from '../../shared/pluginBackgrounds'
import type { PluginNotice } from '../../shared/plugins'
import { answerCard } from '../coreOps'
import { Store } from '../db'
import { packFolder } from '../pluginInstall'
import type { BlockedPlugin } from '../../shared/pluginBlockList'
import { PluginManager, type PluginTiming } from '../pluginManager'
import { Service } from '../service'
import { serviceHandlers } from '../serviceHandlers'
import { copyFixture } from './pluginFixtures'

let root: string
let store: Store
let service: Service
let manager: PluginManager
let events: { name: string; payload: unknown }[]
let appVersion: string | null

const dataDir = (): string => join(root, 'data')
const pluginsDir = (): string => join(dataDir(), 'plugins')
const timing = { checks: { processMs: 3000, coreMs: 20_000, hookMs: 1000 }, hooks: { notify: 600, filter: 600 }, windowMs: 400, requestMs: 3000 }

const slowRunnerTiming = { ...timing, checks: { ...timing.checks, processMs: 15_000 }, windowMs: 15_000 }

let loadBlockList: () => Promise<BlockedPlugin[]>

const create = (change: Partial<PluginTiming> = {}): PluginManager =>
  new PluginManager({
    pluginsDir: pluginsDir(),
    dataDir: dataDir(),
    mediaDir: join(root, 'media'),
    handlers: () => serviceHandlers(service, manager),
    emit: (name, payload) => events.push({ name, payload }),
    mcpEndpoint: () => null,
    appVersion: () => Promise.resolve(appVersion),
    loadBlockList: () => loadBlockList(),
    timing: { ...timing, ...change }
  })

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'brainspace-plugin-manager-'))
  loadBlockList = () => Promise.resolve([])
  store = new Store(join(root, 'test.db'))
  service = new Service(store)
  events = []
  appVersion = '1.0.0'
  manager = create()
})
afterEach(() => {
  manager.stop()
  store.close()
  rmSync(root, { recursive: true, force: true })
})

const install = (name: string, as?: string): string => copyFixture(name, pluginsDir(), as)
const start = async (): Promise<void> => {
  await manager.start()
}
const info = (id: string) => manager.list().find((p) => p.id === id)!
const notice = (id: string): PluginNotice | undefined => manager.notices().find((n) => n.id === id)
const card = (front = 'Question'): number => service.addCard({ deckId: 1, front, back: 'Answer', tags: '' }).id
const stored = (): { plugins: Record<string, { check: { ok: boolean } }>; loading: string[] } =>
  JSON.parse(readFileSync(join(dataDir(), 'plugins.json'), 'utf8')) as ReturnType<typeof stored>
const log = (id: string): string => {
  const file = join(dataDir(), 'plugin-data', id, 'events.log')
  return existsSync(file) ? readFileSync(file, 'utf8') : ''
}
/** What the window does on start: asks for the modules, and says each loaded. */
const windowLoads = (): void => {
  for (const source of manager.uiSources()) manager.reportUi(source.id, true, null)
}

describe('loading', () => {
  it('checks a working plug-in, runs it, and shows it as ok once the window confirmed it', async () => {
    install('fake-hooks')
    await start()
    expect(info('fake-hooks')).toMatchObject({ name: 'Fake hooks', enabled: true, status: 'checking', hasUi: true, hasBackend: true, mcpTools: ['echo'] })
    const [source] = manager.uiSources()
    expect(source).toMatchObject({ id: 'fake-hooks', version: '1.0.0' })
    expect(source).toMatchObject({ module: 'ui/module.js', styles: 'ui/style.css' })
    expect(source.revision).toMatch(/^[0-9a-f]{8}$/)
    expect(source.extends).toEqual(['page', 'study.beforeAnswer', 'study.afterAnswer', 'study.outcome', 'mcp.tool', 'import.format', 'export.format'])
    manager.reportUi('fake-hooks', true, null)
    expect(info('fake-hooks')).toMatchObject({ status: 'ok', check: { ok: true } })
    expect(info('fake-hooks').check!.steps.map((s) => s.name)).toEqual(['manifest', 'process', 'core', 'window'])
    expect(manager.notices()).toEqual([])
    expect(events.some((e) => e.name === 'plugins:changed')).toBe(true)
  })

  it('accepts the plug-in that the start check installs (scripts/smoke.mjs)', async () => {
    cpSync(join(import.meta.dirname, '..', '..', '..', 'scripts', 'fixtures', 'smoke-plugin'), join(pluginsDir(), 'smoke-plugin'), { recursive: true })
    await start()
    windowLoads()
    expect(info('smoke-plugin')).toMatchObject({ enabled: true, status: 'ok' })
    expect(info('smoke-plugin').check!.steps.map((s) => s.name)).toContain('window')
    expect(manager.readUiFile('smoke-plugin', 'ui.js')).toContain('BrainSpacePlugin')
    expect(manager.readUiFile('smoke-plugin', 'ui.css')).toContain('.smoke-plugin')
  })

  it('does not wait for the plug-ins when the app starts', async () => {
    install('fake-hooks')
    const started = manager.start()
    await new Promise((r) => setTimeout(r, 0))
    expect(manager.list().map((p) => p.status)).toEqual(['checking'])
    return started
  })

  it('remembers the latest check across starts', async () => {
    install('fake-hooks')
    await start()
    windowLoads()
    manager.stop()
    manager = create()
    expect(stored().plugins['fake-hooks'].check.ok).toBe(true)
    await start()
    expect(info('fake-hooks').check!.ok).toBe(true)
  })

  it('turns off the plug-ins that fail and tells which and why, while the others keep working', async () => {
    for (const name of ['crash-at-start', 'fake-hooks', 'throws-in-study', 'garbage-outcome', 'missing-handler']) install(name)
    await start()
    windowLoads()
    expect(info('fake-hooks')).toMatchObject({ enabled: true, status: 'ok' })
    for (const id of ['crash-at-start', 'throws-in-study', 'garbage-outcome', 'missing-handler']) {
      expect(info(id)).toMatchObject({ enabled: false, status: 'failed' })
      expect(info(id).check).toMatchObject({ ok: false })
    }
    expect(notice('crash-at-start')!.name).toBe('Crashes at start')
    expect(notice('crash-at-start')!.reason).toContain('boom')
    expect(notice('throws-in-study')!.reason).toContain('Studying broke')
    expect(notice('fake-hooks')).toBeUndefined()
    expect(manager.ids('study.outcome')).toEqual(['fake-hooks'])
    const id = card()
    await answerCard(service, manager, id, 3, 100)
    expect(log('fake-hooks')).toContain(`after ${id} 3`)
  })

  it('tells the window with an event for each notice', async () => {
    install('crash-at-start')
    await start()
    expect(events.filter((e) => e.name === 'plugins:notice').map((e) => (e.payload as PluginNotice).id)).toEqual(['crash-at-start'])
  })

  it('turns off a plug-in that was still loading when the app died, without running it', async () => {
    install('fake-hooks')
    mkdirSync(dataDir(), { recursive: true })
    writeFileSync(join(dataDir(), 'plugins.json'), JSON.stringify({ plugins: {}, loading: ['fake-hooks'] }))
    manager = create()
    await start()
    expect(info('fake-hooks')).toMatchObject({ enabled: false, status: 'failed' })
    expect(notice('fake-hooks')!.reason).toBe('The app crashed while this plug-in was loading')
    expect(manager.has('study.outcome')).toBe(false)
    expect(log('fake-hooks')).toBe('')
    // the marker is gone: turning it on again checks it as usual
    await manager.setEnabled('fake-hooks', true)
    expect(info('fake-hooks').enabled).toBe(true)
  })

  it('keeps the loading marker until the window confirmed, and clears it when the app quits normally', async () => {
    install('fake-hooks')
    await start()
    expect(stored().loading).toEqual(['fake-hooks'])
    windowLoads()
    expect(stored().loading).toEqual([])
    install('ui-only')
    manager.stop()
    manager = create()
    await start()
    manager.stop()
    expect(stored().loading).toEqual([])
  })

  it('reports a folder that is not a plug-in, or is named other than its id, as failed', async () => {
    install('fake-hooks', 'other-name')
    mkdirSync(join(pluginsDir(), 'junk'))
    writeFileSync(join(pluginsDir(), 'junk', 'plugin.json'), '{ nope')
    await start()
    expect(info('other-name')).toMatchObject({ status: 'failed', enabled: false })
    expect(info('other-name').description).toContain('other-name')
    expect(info('junk')).toMatchObject({ status: 'failed' })
    expect(manager.notices().map((n) => n.id).sort()).toEqual(['junk', 'other-name'])
    await manager.uninstall('junk', false)
    expect(existsSync(join(pluginsDir(), 'junk'))).toBe(false)
  })

  it('checks a plug-in with embedding methods by asking whether it is ready, and runs no process for it', async () => {
    copyFixture('fake-embeddings', pluginsDir())
    await start()
    expect(info('fake-embeddings')).toMatchObject({ status: 'ok', enabled: true })
    expect(manager.isUsable('fake-embeddings')).toBe(true)
  })
})

describe('the window', () => {
  it('turns off a plug-in whose module the window could not load', async () => {
    install('fake-hooks')
    await start()
    manager.uiSources()
    manager.reportUi('fake-hooks', false, 'activate is not a function')
    expect(info('fake-hooks')).toMatchObject({ enabled: false, status: 'failed' })
    expect(info('fake-hooks').check!.steps.at(-1)).toMatchObject({ name: 'window', ok: false })
    expect(notice('fake-hooks')!.reason).toContain('activate is not a function')
    expect(manager.uiSources()).toEqual([])
    expect(manager.has('study.outcome')).toBe(false)
  })

  it('turns off a plug-in the window does not confirm in time, once the window asked for the modules', async () => {
    install('fake-hooks')
    await start()
    await new Promise((r) => setTimeout(r, 600))
    expect(info('fake-hooks').status).toBe('checking')
    manager.uiSources()
    await vi.waitFor(() => expect(info('fake-hooks').status).toBe('failed'), { timeout: 3000 })
    expect(notice('fake-hooks')!.reason).toContain('did not confirm')
  })

  it('needs no confirmation from a plug-in without a window module', async () => {
    install('crashes-when-live')
    await start()
    expect(info('crashes-when-live').status).toBe('ok')
    expect(manager.uiSources()).toEqual([])
  })

  it('serves window modules only of plug-ins that are on, and only the files the manifest names', async () => {
    install('fake-hooks')
    await start()
    expect(manager.uiFile('fake-hooks', 'ui/module.js')).toBe(join(pluginsDir(), 'fake-hooks', 'ui', 'module.js'))
    expect(manager.uiFile('fake-hooks', 'ui/style.css')).toBeTruthy()
    expect(manager.uiFile('fake-hooks', 'main.mjs')).toBeNull()
    expect(manager.uiFile('fake-hooks', '../fake-hooks/main.mjs')).toBeNull()
    await manager.setEnabled('fake-hooks', false)
    expect(manager.uiFile('fake-hooks', 'ui/module.js')).toBeNull()
  })

  it('gives the text of the window module and styles to the window, only of plug-ins that are on, and only the files the manifest names', async () => {
    install('fake-hooks')
    await start()
    expect(manager.readUiFile('fake-hooks', 'ui/module.js')).toContain('BrainSpacePlugin')
    expect(manager.readUiFile('fake-hooks', 'ui/style.css')).toContain('.fake-hooks')
    expect(() => manager.readUiFile('fake-hooks', 'main.mjs')).toThrow('no window file')
    expect(() => manager.readUiFile('fake-hooks', '../fake-hooks/main.mjs')).toThrow('no window file')
    expect(() => manager.readUiFile('fake-hooks', 'ui/../main.mjs')).toThrow('no window file')
    expect(() => manager.readUiFile('nobody', 'ui/module.js')).toThrow('no window file')
    await manager.setEnabled('fake-hooks', false)
    expect(() => manager.readUiFile('fake-hooks', 'ui/module.js')).toThrow('no window file')
  })
})

describe('turning on and off', () => {
  it('stops a plug-in that is turned off and checks it again when it is turned on', async () => {
    install('fake-hooks')
    await start()
    windowLoads()
    await manager.setEnabled('fake-hooks', false)
    expect(info('fake-hooks')).toMatchObject({ enabled: false, status: 'disabled' })
    expect(manager.has('study.outcome')).toBe(false)
    const id = card()
    await answerCard(service, manager, id, 3, 10)
    expect(log('fake-hooks')).not.toContain(`after ${id}`)
    await manager.setEnabled('fake-hooks', true)
    windowLoads()
    expect(info('fake-hooks')).toMatchObject({ enabled: true, status: 'ok' })
    expect(manager.has('study.outcome')).toBe(true)
  })

  it('keeps a plug-in off that was turned off before the start, and does not run it', async () => {
    install('fake-hooks')
    await start()
    windowLoads()
    await manager.setEnabled('fake-hooks', false)
    manager.stop()
    manager = create()
    await start()
    expect(info('fake-hooks')).toMatchObject({ enabled: false, status: 'disabled' })
    expect(manager.uiSources()).toEqual([])
  })

  it('checks again on request, also a plug-in that is off', async () => {
    install('fake-hooks')
    await start()
    windowLoads()
    const before = info('fake-hooks').check!.at
    await new Promise((r) => setTimeout(r, 5))
    await manager.reload('fake-hooks')
    expect(info('fake-hooks').check!.at).toBeGreaterThan(before)
    await manager.setEnabled('fake-hooks', false)
    await manager.reload('fake-hooks')
    expect(info('fake-hooks')).toMatchObject({ enabled: false, check: { ok: true } })
  })

  describe('reloading when files change', () => {
    const revisionOf = (id: string): string | undefined => manager.uiSources().find((s) => s.id === id)?.revision
    const touch = (id: string, file: string, text: string): void => writeFileSync(join(pluginsDir(), id, file), text)
    const poll = async (times = 2): Promise<void> => {
      for (let i = 0; i < times; i++) await manager.pollChanges()
    }

    it('loads a plug-in again when its files changed, and tells the window with a new revision', async () => {
      install('ui-only')
      await start()
      windowLoads()
      const before = revisionOf('ui-only')!
      touch('ui-only', 'ui/module.js', `${readFileSync(join(pluginsDir(), 'ui-only', 'ui', 'module.js'), 'utf8')}\n// changed`)
      await poll()
      windowLoads()
      expect(revisionOf('ui-only')).not.toBe(before)
      expect(info('ui-only').status).toBe('ok')
    })

    it('reads a changed manifest and restarts the script with the new code', async () => {
      install('fake-hooks')
      await start()
      windowLoads()
      const manifest = JSON.parse(readFileSync(join(pluginsDir(), 'fake-hooks', 'plugin.json'), 'utf8')) as { version: string }
      touch('fake-hooks', 'plugin.json', JSON.stringify({ ...manifest, version: '9.9.9' }))
      await poll()
      expect(info('fake-hooks').version).toBe('9.9.9')
      expect(info('fake-hooks').check?.ok).toBe(true)
    })

    it('waits until the files hold still, so a half written build is not loaded', async () => {
      install('ui-only')
      await start()
      windowLoads()
      const before = info('ui-only').check!.at
      await new Promise((r) => setTimeout(r, 5))
      touch('ui-only', 'ui/module.js', '// one')
      await poll(1)
      touch('ui-only', 'ui/module.js', '// two, longer than the one before')
      await poll(1)
      expect(info('ui-only').check!.at).toBe(before)
      await poll(1)
      expect(info('ui-only').check!.at).toBeGreaterThan(before)
    })

    it('turns a plug-in that breaks while changing off, with the reason', async () => {
      install('fake-hooks')
      await start()
      windowLoads()
      touch('fake-hooks', 'plugin.json', '{ not json')
      await poll()
      expect(info('fake-hooks').status).not.toBe('ok')
      expect(manager.uiSources()).toEqual([])
    })

    it('loads a plug-in again when a file it names comes back after going missing', async () => {
      install('fake-hooks')
      const manifest = JSON.parse(readFileSync(join(pluginsDir(), 'fake-hooks', 'plugin.json'), 'utf8')) as Record<string, unknown>
      touch('fake-hooks', 'plugin.json', JSON.stringify({ ...manifest, icon: 'icon.svg' }))
      touch('fake-hooks', 'icon.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>')
      await start()
      windowLoads()
      rmSync(join(pluginsDir(), 'fake-hooks', 'icon.svg'))
      await poll()
      expect(info('fake-hooks')).toMatchObject({ status: 'failed', icon: null })
      touch('fake-hooks', 'icon.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>')
      await poll()
      expect(info('fake-hooks').check?.ok).toBe(true)
      expect(info('fake-hooks').icon).toMatch(/^data:image\/svg\+xml;base64,/)
    })

    it('drops a plug-in whose folder was removed and takes in one that was copied in', async () => {
      install('ui-only')
      await start()
      windowLoads()
      rmSync(join(pluginsDir(), 'ui-only'), { recursive: true })
      await poll()
      expect(manager.list()).toEqual([])
      install('fake-hooks')
      await poll()
      windowLoads()
      expect(info('fake-hooks')).toMatchObject({ enabled: true, check: { ok: true } })
    })

    it('does not touch a plug-in the user switched off', async () => {
      install('ui-only')
      await start()
      await manager.setEnabled('ui-only', false)
      touch('ui-only', 'ui/module.js', '// changed')
      await poll()
      expect(info('ui-only')).toMatchObject({ enabled: false })
      expect(manager.uiSources()).toEqual([])
    })
  })

  it('refuses to turn on a plug-in that fails its checks again, and says why', async () => {
    install('throws-in-study')
    await start()
    notice('throws-in-study')
    manager.dismissNotice('throws-in-study')
    expect(manager.notices()).toEqual([])
    await manager.setEnabled('throws-in-study', true)
    expect(info('throws-in-study')).toMatchObject({ enabled: false, status: 'failed' })
    expect(notice('throws-in-study')).toBeDefined()
  })
})

describe('hooks while the app runs', () => {
  it('adjusts the due date through study.outcome and tells the plug-in before and after', async () => {
    install('fake-hooks')
    await start()
    windowLoads()
    const a = card('A')
    const b = card('B')
    await answerCard(service, manager, a, 3, 100)
    service.answer(b, 3, 100)
    const diff = service.getCard(a).due - service.getCard(b).due
    expect(Math.abs(diff - 60_000)).toBeLessThan(3000)
    expect(log('fake-hooks')).toContain(`before ${a} 3`)
  })

  it('skips a plug-in that is too slow, still records the answer, and counts it against the plug-in', async () => {
    install('slow-when-live')
    await start()
    const id = card()
    const started = Date.now()
    await answerCard(service, manager, id, 3, 100)
    expect(Date.now() - started).toBeLessThan(2500)
    expect(service.getCard(id).reps).toBe(1)
    expect(info('slow-when-live').runtimeErrors[0]).toContain('study.beforeAnswer')
    expect(info('slow-when-live').status).toBe('ok')
  })

  it('turns a plug-in off after five failures, and answers are recorded all the same', async () => {
    install('errors-when-live')
    await start()
    const ids = Array.from({ length: 6 }, (_, i) => card(`Q${i}`))
    for (const id of ids) await answerCard(service, manager, id, 3, 50)
    expect(ids.map((id) => service.getCard(id).reps)).toEqual([1, 1, 1, 1, 1, 1])
    expect(info('errors-when-live')).toMatchObject({ enabled: false, status: 'failed' })
    expect(info('errors-when-live').runtimeErrors).toHaveLength(5)
    expect(notice('errors-when-live')!.reason).toContain('again and again')
  })

  it('records a plug-in that crashes while it runs, and the app goes on', async () => {
    install('crashes-when-live')
    await start()
    const id = card()
    await answerCard(service, manager, id, 3, 50)
    expect(service.getCard(id).reps).toBe(1)
    expect(info('crashes-when-live').runtimeErrors.join('\n')).toMatch(/ended/)
  })

  it('answers a plug-in that is not on with an error from callPlugin and hides it from the hooks', async () => {
    install('fake-hooks')
    await start()
    await manager.setEnabled('fake-hooks', false)
    await expect(manager.callPlugin('fake-hooks', 'export.format', 'lines', [])).rejects.toThrow('not on')
  })
})

describe('card types', () => {
  it('lists them, extends card.type, and offers them for studying only while the plug-in is live', async () => {
    install('card-types')
    await start()
    expect(info('card-types')).toMatchObject({ extends: ['card.type'], cardTypes: [{ id: 'spell', label: 'Spelling' }, { id: 'draw', label: 'Drawing' }] })
    windowLoads()
    expect([...manager.liveCardTypes()].sort()).toEqual(['card-types/draw', 'card-types/spell'])
    await manager.setEnabled('card-types', false)
    expect(manager.liveCardTypes().size).toBe(0)
  })
})

describe('menu items', () => {
  const second = (): void => {
    const folder = copyFixture('menu-items', pluginsDir(), 'a-menu')
    const file = join(folder, 'plugin.json')
    writeFileSync(file, readFileSync(file, 'utf8').replace('"menu-items"', '"a-menu"').replace('"Menu items"', '"A menu"'))
  }

  it('lists the items with their accepted shortcuts and extends menu.item', async () => {
    install('menu-items')
    await start()
    expect(info('menu-items')).toMatchObject({ extends: ['menu.item'] })
    expect(info('menu-items').menuItems).toEqual([
      { id: 'talk', label: 'Talk', shortcut: 'CommandOrControl+Shift+T' },
      { id: 'plain', label: 'Plain', shortcut: null },
      { id: 'taken', label: 'Taken', shortcut: null }
    ])
  })

  it('gives a shortcut to the first plug-in by id and refuses it for the other, whatever the install order', async () => {
    install('menu-items')
    second()
    await start()
    windowLoads()
    expect(info('a-menu').menuItems[0].shortcut).toBe('CommandOrControl+Shift+T')
    expect(info('menu-items').menuItems[0].shortcut).toBeNull()
    expect(info('menu-items').menuItems[0].label).toBe('Talk')
  })

  it('serves a plug-in that is live before one that is off', async () => {
    install('menu-items')
    second()
    await start()
    windowLoads()
    await manager.setEnabled('a-menu', false)
    expect(info('a-menu')).toMatchObject({ enabled: false })
    expect(info('menu-items').menuItems[0].shortcut).toBe('CommandOrControl+Shift+T')
    expect(info('a-menu').menuItems[0].shortcut).toBeNull()
  })
})

describe('themes', () => {
  it('lists them in the info and offers them over the channel while the plug-in is on', async () => {
    install('themes-only')
    await start()
    expect(info('themes-only')).toMatchObject({ status: 'ok', extends: ['theme'], themes: [{ id: 'night', label: 'Night' }, { id: 'paper', label: 'Paper' }] })
    const groups = manager.themes()
    expect(groups).toHaveLength(1)
    expect(groups[0]).toMatchObject({ pluginId: 'themes-only', pluginName: 'Themes only' })
    expect(groups[0].themes[1]).toEqual({
      id: 'paper',
      label: 'Paper',
      light: { '--bg-base': '#fbf5e6', '--radius': '0.4rem' },
      dark: { '--text': 'rgb(240 230 210)' }
    })
  })

  it('takes them back when the plug-in is turned off and tells the window', async () => {
    install('themes-only')
    await start()
    events.length = 0
    await manager.setEnabled('themes-only', false)
    expect(manager.themes()).toEqual([])
    expect(events.some((e) => e.name === 'plugins:changed')).toBe(true)
    await manager.setEnabled('themes-only', true)
    expect(manager.themes()).toHaveLength(1)
  })
})

describe('space backgrounds', () => {
  it('lists them in the info and offers them over the channel while the plug-in is on', async () => {
    install('backgrounds-only')
    await start()
    expect(info('backgrounds-only')).toMatchObject({
      status: 'ok',
      extends: ['space.background'],
      spaceBackgrounds: [{ id: 'hills', label: 'Hills' }, { id: 'evening', label: 'Evening' }]
    })
    const groups = manager.spaceBackgrounds()
    expect(groups).toMatchObject([{ pluginId: 'backgrounds-only', pluginName: 'Backgrounds only' }])
    expect(groups[0].backgrounds[0]).toMatchObject({ id: 'hills', color: 'mint', pattern: 'waves', tile: { size: 48, line: 2 } })
    expect(groups[0].backgrounds[1]).toMatchObject({ id: 'evening', color: 'plain', pattern: 'none' })
    expect(sanitizeBackgroundGroups(JSON.parse(JSON.stringify(groups)))).toEqual(groups)
  })

  it('takes them back when the plug-in is turned off and tells the window', async () => {
    install('backgrounds-only')
    await start()
    events.length = 0
    await manager.setEnabled('backgrounds-only', false)
    expect(manager.spaceBackgrounds()).toEqual([])
    expect(events.some((e) => e.name === 'plugins:changed')).toBe(true)
    await manager.setEnabled('backgrounds-only', true)
    expect(manager.spaceBackgrounds()).toHaveLength(1)
  })

  it('offers none of a plug-in whose manifest is refused', async () => {
    const file = join(install('backgrounds-only'), 'plugin.json')
    writeFileSync(file, readFileSync(file, 'utf8').replace('#e8f3ea', 'url(x)'))
    await start()
    expect(info('backgrounds-only').status).not.toBe('ok')
    expect(manager.spaceBackgrounds()).toEqual([])
  })
})

describe('events', () => {
  const watcher = (parent = pluginsDir()): string => {
    const folder = copyFixture('fake-events', parent, 'watcher')
    const file = join(folder, 'plugin.json')
    writeFileSync(file, readFileSync(file, 'utf8').replace('"fake-events"', '"watcher"'))
    return folder
  }
  const lines = (id: string): string[] => log(id).split('\n').filter(Boolean)
  const seen = (id: string, count: number): Promise<void> => vi.waitFor(() => expect(lines(id)).toHaveLength(count))

  it('tells a plug-in app.ready once it went live, with the reason: start, reload, turning on, install', async () => {
    install('fake-events')
    await start()
    await seen('fake-events', 1)
    await manager.reload('fake-events')
    await seen('fake-events', 2)
    await manager.setEnabled('fake-events', false)
    await manager.setEnabled('fake-events', true)
    await seen('fake-events', 3)
    const folder = copyFixture('fake-events', join(root, 'update'))
    expect((await manager.install(folder)).ok).toBe(true)
    await seen('fake-events', 4)
    expect(lines('fake-events')).toEqual(['ready start', 'ready reload', 'ready enable', 'ready install'])
  })

  it('tells app.ready only to the plug-in that went live, and not at all to one that is off or fails its checks', async () => {
    install('fake-events')
    install('missing-event-handler')
    await start()
    await seen('fake-events', 1)
    expect((await manager.install(watcher(join(root, 'incoming')))).ok).toBe(true)
    await seen('watcher', 1)
    await manager.setEnabled('fake-events', false)
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(lines('fake-events')).toEqual(['ready start'])
    expect(lines('watcher')).toEqual(['ready install'])
    expect(info('missing-event-handler')).toMatchObject({ enabled: false, status: 'failed' })
  })

  it('records a failing app.ready like any hook failure, and neither turns the plug-in off nor blocks it', async () => {
    install('errors-on-ready')
    await start()
    await vi.waitFor(() => expect(info('errors-on-ready').runtimeErrors[0]).toContain('app.ready: only fails live'))
    expect(info('errors-on-ready')).toMatchObject({ enabled: true, status: 'ok', runtimeErrors: [expect.any(String)] })
    expect(manager.has('app.ready')).toBe(true)
  })

  it('tells the plug-ins that hook in about card and deck changes made through the app’s handlers', async () => {
    install('fake-events')
    watcher()
    await start()
    await seen('watcher', 1)
    const handlers = serviceHandlers(service, manager)
    const added = (await handlers['cards:add']({ deckId: 1, front: 'Q', back: 'A', tags: '' } as never)) as { id: number }
    await (handlers['decks:rename'] as (id: number, name: string) => unknown)(1, 'Renamed')
    await vi.waitFor(() => expect(lines('watcher')).toContain('decks renamed 1 -'))
    expect(lines('watcher')).toContain(`cards added ${added.id} 1 -`)
  })

  it('does not tell a plug-in about what its own calls changed, so a plug-in that edits cards does not loop, while others hear it', async () => {
    install('fake-events')
    watcher()
    await start()
    await seen('watcher', 1)
    const handlers = serviceHandlers(service, manager)
    const added = (await handlers['cards:add']({ deckId: 1, front: 'Q', back: 'A', tags: '' } as never)) as { id: number }
    await vi.waitFor(() => expect(lines('watcher')).toContain(`cards updated ${added.id} 1 fake-events`))
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(lines('fake-events').filter((l) => l.startsWith('cards'))).toEqual([`cards added ${added.id} 1 -`])
    expect(service.getCard(added.id).front).toBe('Edited by a plug-in')
  })
})

describe('what the window and the plug-ins ask of each other', () => {
  it('passes a window request to the script, and the script’s host requests and events to the app and the window', async () => {
    install('fake-hooks')
    await start()
    windowLoads()
    expect(await manager.call('fake-hooks', 'decks', [])).toBe(1)
    expect(events.find((e) => e.name === 'plugins:message')!.payload).toEqual({ id: 'fake-hooks', name: 'decks', payload: { count: 1 } })
  })

  it('does not let a script call what only the app’s window may', async () => {
    install('fake-hooks')
    await start()
    await expect(manager.call('fake-hooks', 'forbidden', [])).rejects.toThrow('may not call data:backup')
  })

  it('rejects requests to a plug-in that is off or unknown', async () => {
    install('throws-in-study')
    await start()
    await expect(manager.call('throws-in-study', 'x', [])).rejects.toThrow('turned off')
    await expect(manager.call('nope', 'x', [])).rejects.toThrow('not installed')
  })

  it('keeps settings apart from the code, and never shows the window those that start with an underscore', async () => {
    install('fake-hooks')
    await start()
    await manager.setPluginSetting('fake-hooks', 'language', 'de')
    await manager.setPluginSetting('fake-hooks', '_apiKey', 'secret')
    expect(manager.pluginSettings('fake-hooks')).toEqual({ language: 'de' })
    expect(JSON.parse(readFileSync(join(dataDir(), 'plugin-data', 'fake-hooks', 'settings.json'), 'utf8')) as unknown).toEqual({ language: 'de', _apiKey: 'secret' })
  })

  it('stores uploads through the script and finds the files again', async () => {
    install('fake-hooks')
    await start()
    const stored = (await manager.upload('fake-hooks', Buffer.from('hello'))) as { name: string }
    expect(readFileSync(manager.dataFile('fake-hooks', stored.name)!, 'utf8')).toBe('hello')
    await manager.removeUpload('fake-hooks', stored.name)
    expect(existsSync(manager.dataFile('fake-hooks', stored.name)!)).toBe(false)
    expect(manager.dataFile('fake-hooks', '../settings.json')).toBeNull()
    expect(manager.dataFile('fake-hooks', 'a/b')).toBeNull()
  })

  it('offers the MCP tools of plug-ins that are on, and runs them in the script', async () => {
    install('fake-hooks')
    await start()
    expect(manager.tools.list().map((t) => [t.pluginId, t.tool.name])).toEqual([['fake-hooks', 'echo']])
    expect(await manager.tools.call('fake-hooks', 'echo', { text: 'hi', times: 2 })).toBe('hi hi')
    await manager.setEnabled('fake-hooks', false)
    expect(manager.tools.list()).toEqual([])
    await expect(manager.tools.call('fake-hooks', 'echo', { text: 'hi' })).rejects.toThrow()
  })

  it('imports and exports through a plug-in’s formats', async () => {
    install('fake-hooks')
    await start()
    const base64 = Buffer.from('one|1\ntwo|2').toString('base64')
    expect(await manager.callPlugin('fake-hooks', 'import.format', 'lines', 'x.lines', base64)).toMatchObject({ cards: [{ front: 'one', back: '1' }, { front: 'two', back: '2' }] })
  })
})

describe('installing after a look', () => {
  const stagingDir = (): string => join(dataDir(), 'plugin-staging')
  const staged = (): string[] => (existsSync(stagingDir()) ? readdirSync(stagingDir()) : [])
  const source = (name: string, as?: string): string => copyFixture(name, join(root, 'sources'), as)
  const withManifest = (folder: string, change: Record<string, unknown>): void => {
    const file = join(folder, 'plugin.json')
    writeFileSync(file, JSON.stringify({ ...(JSON.parse(readFileSync(file, 'utf8')) as object), ...change }))
  }

  it('unpacks a plug-in for a look without running or listing it, and installs it on request', async () => {
    const preview = await manager.stage(source('fake-hooks'))
    expect(preview).toMatchObject({
      id: 'fake-hooks',
      name: 'Fake hooks',
      version: '1.0.0',
      author: 'Tests',
      permissions: ['cards'],
      hasBackend: true,
      hasUi: true,
      installed: null,
      newPermissions: ['cards']
    })
    expect(preview.token).toMatch(/\S{16,}/)
    expect(preview.extends).toContain('study.outcome')
    expect(manager.list()).toEqual([])
    expect(manager.has('study.outcome')).toBe(false)
    expect(existsSync(join(pluginsDir(), 'fake-hooks'))).toBe(false)
    expect(log('fake-hooks')).toBe('')
    expect(staged()).toHaveLength(1)

    const result = await manager.installStaged(preview.token)
    expect(result).toMatchObject({ ok: true, updated: false, id: 'fake-hooks' })
    expect(info('fake-hooks')).toMatchObject({ enabled: true })
    expect(manager.has('study.outcome')).toBe(true)
    expect(staged()).toEqual([])
  })

  it('stages a .bsplugin file and the bytes of an archive', async () => {
    const folder = source('ui-only')
    const file = join(root, 'ui-only.bsplugin')
    writeFileSync(file, packFolder(folder))
    expect((await manager.stage(file)).id).toBe('ui-only')
    expect((await manager.stage(packFolder(folder))).id).toBe('ui-only')
  })

  it('removes the unpacked folder when the user cancels, and a token works once', async () => {
    const { token } = await manager.stage(source('fake-hooks'))
    manager.discardStaged(token)
    expect(staged()).toEqual([])
    expect(manager.list()).toEqual([])
    expect((await manager.installStaged(token)).error).toContain('no longer waiting')
    expect(existsSync(join(pluginsDir(), 'fake-hooks'))).toBe(false)
    manager.discardStaged(token)
  })

  it('refuses an unknown token with a clear error and installs nothing', async () => {
    const result = await manager.installStaged('not-a-token')
    expect(result).toMatchObject({ ok: false, error: 'This plug-in is no longer waiting to be installed. Choose it again.' })
    expect(manager.list()).toEqual([])
  })

  it('throws for what is no plug-in, and leaves nothing unpacked', async () => {
    await expect(manager.stage(new Uint8Array([1, 2, 3]))).rejects.toThrow('cannot be unpacked')
    await expect(manager.stage(zipSync({ 'readme.txt': new Uint8Array([1]) }))).rejects.toThrow('no plugin.json')
    await expect(manager.stage(join(root, 'nothing-here'))).rejects.toThrow()
    expect(staged()).toEqual([])
  })

  it('refuses to install a plug-in that needs a newer app, and installs nothing', async () => {
    const folder = source('fake-hooks')
    withManifest(folder, { minAppVersion: '1.1.0' })
    const result = await manager.install(folder)
    expect(result.ok).toBe(false)
    expect(result.error).toContain('needs BrainSpace 1.1.0 or newer')
    expect(existsSync(join(pluginsDir(), 'fake-hooks'))).toBe(false)
  })

  it('does not load a plug-in that needs a newer app from the folder, and says why', async () => {
    install('fake-hooks')
    withManifest(join(pluginsDir(), 'fake-hooks'), { minAppVersion: '1.1.0' })
    await start()
    expect(info('fake-hooks')).toMatchObject({ enabled: false, status: 'failed' })
    expect(notice('fake-hooks')?.reason).toContain('needs BrainSpace 1.1.0 or newer')
    expect(manager.uiSources()).toEqual([])
  })

  it('installs a plug-in that needs a newer app when the app version is unknown, as in a dev build', async () => {
    appVersion = null
    const folder = source('fake-hooks')
    withManifest(folder, { minAppVersion: '9.0.0' })
    expect(await manager.install(folder)).toMatchObject({ ok: true })
  })

  it('keeps a plug-in the user switched off off after an update: checked, not running', async () => {
    await manager.install(source('fake-hooks'))
    windowLoads()
    await manager.setEnabled('fake-hooks', false)
    const folder = source('fake-hooks', 'fake-hooks-v2')
    withManifest(folder, { version: '2.0.0' })
    expect(await manager.install(folder)).toMatchObject({ ok: true, updated: true, version: '2.0.0' })
    expect(info('fake-hooks')).toMatchObject({ version: '2.0.0', enabled: false, status: 'disabled', check: { ok: true } })
    expect(manager.has('study.outcome')).toBe(false)
    expect(manager.uiSources()).toEqual([])
  })

  it('keeps a plug-in off that was switched off before the switch was recorded', async () => {
    await manager.install(source('fake-hooks'))
    windowLoads()
    await manager.setEnabled('fake-hooks', false)
    ;(manager as unknown as { state: { set(id: string, patch: object): void } }).state.set('fake-hooks', { switchedOff: undefined })
    const folder = source('fake-hooks', 'fake-hooks-v2')
    withManifest(folder, { version: '2.0.0' })
    expect(await manager.install(folder)).toMatchObject({ ok: true })
    expect(info('fake-hooks')).toMatchObject({ version: '2.0.0', enabled: false, status: 'disabled' })
  })

  it('turns on again a plug-in the app turned off because it failed, after a successful update', async () => {
    await manager.install(source('fake-hooks'))
    windowLoads()
    manager.reportUi('fake-hooks', false, 'it broke')
    expect(info('fake-hooks')).toMatchObject({ enabled: false, status: 'failed' })
    const folder = source('fake-hooks', 'fake-hooks-v2')
    withManifest(folder, { version: '2.0.0' })
    expect(await manager.install(folder)).toMatchObject({ ok: true, updated: true })
    windowLoads()
    expect(info('fake-hooks')).toMatchObject({ version: '2.0.0', enabled: true, status: 'ok' })
  })

  it('tells an update what it replaces and which permissions are new', async () => {
    const folder = source('fake-hooks')
    await manager.install(folder)
    withManifest(folder, { version: '2.0.0', permissions: ['cards', 'network', 'programs'] })
    const preview = await manager.stage(folder)
    expect(preview.installed).toEqual({ version: '1.0.0', permissions: ['cards'] })
    expect(preview.newPermissions).toEqual(['network', 'programs'])
    expect(info('fake-hooks').version).toBe('1.0.0')
    const result = await manager.installStaged(preview.token)
    expect(result).toMatchObject({ ok: true, updated: true, previousVersion: '1.0.0', version: '2.0.0' })
  })

  it('rolls a staged update back when it fails its checks', async () => {
    await manager.install(source('fake-hooks'))
    const broken = source('fake-hooks', 'fake-hooks-v2')
    withManifest(broken, { version: '2.0.0' })
    const main = readFileSync(join(broken, 'main.mjs'), 'utf8')
    writeFileSync(join(broken, 'main.mjs'), main.replace(/'study\.beforeAnswer': .*/, "'study.beforeAnswer': () => { throw new Error('v2 is broken') },"))
    const { token } = await manager.stage(broken)
    const result = await manager.installStaged(token)
    expect(result).toMatchObject({ ok: false, updated: true, previousVersion: '1.0.0' })
    expect(info('fake-hooks')).toMatchObject({ version: '1.0.0', enabled: true })
  })

  it('removes a staged plug-in nobody decided on, after a while', async () => {
    manager.stop()
    manager = create({ stagedMs: 40 })
    const { token } = await manager.stage(source('fake-hooks'))
    expect(staged()).toHaveLength(1)
    await vi.waitFor(() => expect(staged()).toEqual([]))
    expect((await manager.installStaged(token)).ok).toBe(false)
  })

  it('removes unpacked folders at stop and those left from an earlier run at start', async () => {
    mkdirSync(join(stagingDir(), '.staging-old'), { recursive: true })
    writeFileSync(join(stagingDir(), '.staging-old', 'plugin.json'), '{}')
    await manager.start()
    expect(staged()).toEqual([])
    await manager.stage(source('ui-only'))
    expect(staged()).toHaveLength(1)
    manager.stop()
    expect(staged()).toEqual([])
  })
})

describe('plug-ins that need each other', () => {
  beforeEach(() => {
    manager.stop()
    manager = create(slowRunnerTiming)
  })

  const BASE = 'base-provider'
  const withManifest = (id: string, change: Record<string, unknown>): void => {
    const file = join(pluginsDir(), id, 'plugin.json')
    writeFileSync(file, JSON.stringify({ ...(JSON.parse(readFileSync(file, 'utf8')) as object), ...change }))
  }
  const installAs = (fixture: string, id: string, change: Record<string, unknown>): void => {
    install(fixture, id)
    withManifest(id, { id, name: id.toUpperCase(), ...change })
  }
  const adapterOf = (id: string, ...requires: string[]): void => installAs('adapter', id, { requires })
  const asked = (id: string, prefix = ''): Promise<unknown> => manager.call(id, 'providers', [prefix])
  const incoming = (name: string): string => copyFixture(name, join(root, 'incoming'))

  it('keeps a plug-in waiting until what it requires is live, and says why', async () => {
    install('adapter')
    await start()
    expect(info('adapter')).toMatchObject({ enabled: true, status: 'waiting', requires: [BASE], waitingFor: [BASE], waitingReason: `Needs ${BASE}, which is not installed` })
    expect(manager.isUsable('adapter')).toBe(false)
    expect(manager.uiSources()).toEqual([])

    expect((await manager.install(incoming(BASE))).ok).toBe(true)
    windowLoads()
    expect(manager.isUsable('adapter')).toBe(true)
    expect(info('adapter')).toMatchObject({ enabled: true, status: 'ok', waitingFor: [], waitingReason: null })
    expect(manager.uiSources().map((s) => [s.id, s.requires])).toEqual([['adapter', [BASE]], [BASE, []]])
    expect(await asked('adapter', 'x-')).toEqual(['x-alpha', 'x-beta'])
  })

  it('starts the plug-ins in the order they need, whatever their names', async () => {
    install(BASE)
    adapterOf('a-first', BASE)
    adapterOf('b-second', 'a-first')
    const started = manager.start()
    await new Promise((r) => setTimeout(r, 0))
    expect(info('b-second').waitingReason).toBe('Needs A-FIRST, which is waiting for what it needs')
    expect(info('a-first').waitingReason).toBe('Needs Base provider, which is still loading')
    await started
    for (const id of ['a-first', 'b-second', BASE]) expect(manager.isUsable(id)).toBe(true)
    expect(info('a-first')).toMatchObject({ requires: [BASE], neededBy: ['b-second'] })
    expect(info(BASE).neededBy).toEqual(['a-first'])
  })

  it('names why a requirement is not live: not installed, off, failed its checks, or waiting itself', async () => {
    install(BASE)
    adapterOf('mid', BASE)
    adapterOf('top', 'mid')
    await start()
    await manager.setEnabled(BASE, false)
    expect(info('mid').waitingReason).toBe('Needs Base provider, which is off')
    expect(info('top').waitingReason).toBe('Needs MID, which is waiting for what it needs')
    withManifest(BASE, { extends: ['study.outcome'] })
    await manager.setEnabled(BASE, true)
    expect(info(BASE).status).toBe('failed')
    expect(info('mid').waitingReason).toBe('Needs Base provider, which failed its checks')
    await manager.uninstall(BASE, false)
    expect(info('mid')).toMatchObject({ status: 'waiting', waitingFor: [BASE], waitingReason: `Needs ${BASE}, which is not installed` })
    await expect(manager.call('mid', 'providers', [])).rejects.toThrow(`MID is not running. Needs ${BASE}, which is not installed`)
  })

  it('lists every requirement that is missing', async () => {
    install('adapter')
    withManifest('adapter', { requires: [BASE, 'other'] })
    await start()
    expect(info('adapter')).toMatchObject({ waitingFor: [BASE, 'other'], waitingReason: `Needs ${BASE}, which is not installed; Needs other, which is not installed` })
  })

  it('stops the plug-ins that need one that is turned off, and starts them again when it is on', async () => {
    install(BASE)
    install('adapter')
    await start()
    windowLoads()
    expect(await asked('adapter')).toEqual(['alpha', 'beta'])

    await manager.setEnabled(BASE, false)
    windowLoads()
    expect(info('adapter')).toMatchObject({ enabled: true, status: 'waiting', waitingFor: [BASE] })
    expect(manager.isUsable('adapter')).toBe(false)
    expect(manager.uiSources()).toEqual([])
    expect(stored().plugins.adapter).toMatchObject({ enabled: true })
    await expect(asked('adapter')).rejects.toThrow('Adapter is not running')

    await manager.setEnabled(BASE, true)
    windowLoads()
    expect(info('adapter')).toMatchObject({ enabled: true, status: 'ok' })
    expect(await asked('adapter')).toEqual(['alpha', 'beta'])
  })

  it('stops and restarts the plug-ins that need one that is reloaded, and tells them app.ready as a reload', async () => {
    install(BASE)
    installAs('fake-events', 'watcher', { requires: [BASE], extends: ['app.ready'] })
    await start()
    await vi.waitFor(() => expect(log('watcher')).toBe('ready start\n'))
    await manager.reload(BASE)
    expect(manager.isUsable('watcher')).toBe(true)
    await vi.waitFor(() => expect(log('watcher')).toBe('ready start\nready reload\n'))
  })

  it('stops the dependents while the plug-in they need is being checked again', async () => {
    install(BASE)
    install('adapter')
    await start()
    const during: boolean[] = []
    const watching = setInterval(() => {
      if (info(BASE).status === 'checking') during.push(manager.isUsable('adapter'))
    }, 1)
    await manager.reload(BASE)
    clearInterval(watching)
    expect(during.length).toBeGreaterThan(0)
    expect(during.every((usable) => !usable)).toBe(true)
    expect(manager.isUsable('adapter')).toBe(true)
  })

  it('keeps the dependents waiting when the plug-in they need fails its checks after a change, and starts them when it is fixed', async () => {
    install(BASE)
    install('adapter')
    await start()
    withManifest(BASE, { extends: ['study.outcome'] })
    await manager.reload(BASE)
    expect(info('adapter')).toMatchObject({ enabled: true, status: 'waiting', waitingReason: 'Needs Base provider, which failed its checks' })
    withManifest(BASE, { extends: [] })
    await manager.setEnabled(BASE, true)
    expect(manager.isUsable('adapter')).toBe(true)
  })

  it('leaves the switch of a plug-in the user turned off alone when what it needs comes up', async () => {
    install(BASE)
    install('adapter')
    await start()
    await manager.setEnabled('adapter', false)
    await manager.setEnabled(BASE, false)
    await manager.setEnabled(BASE, true)
    expect(info('adapter')).toMatchObject({ enabled: false, status: 'disabled', waitingFor: [], waitingReason: null })
    expect(manager.isUsable('adapter')).toBe(false)
  })

  it('stops what needs a plug-in that is uninstalled, and starts it when the plug-in is installed again', async () => {
    install(BASE)
    install('adapter')
    await start()
    windowLoads()
    await manager.uninstall(BASE, false)
    expect(info('adapter')).toMatchObject({ enabled: true, status: 'waiting' })
    expect(manager.isUsable('adapter')).toBe(false)
    expect((await manager.install(incoming(BASE))).ok).toBe(true)
    expect(manager.isUsable('adapter')).toBe(true)
  })

  it('checks a plug-in that waited when what it needs comes up, and turns it off when it fails', async () => {
    install('adapter')
    withManifest('adapter', { extends: ['study.outcome'] })
    await start()
    expect(info('adapter').status).toBe('waiting')
    await manager.install(incoming(BASE))
    expect(info('adapter')).toMatchObject({ enabled: false, status: 'failed' })
    expect(notice('adapter')!.reason).toContain('study.outcome')
  })

  it('installs a plug-in before what it needs: it passes its checks and waits', async () => {
    const result = await manager.install(incoming('adapter'))
    expect(result).toMatchObject({ ok: true })
    expect(info('adapter')).toMatchObject({ status: 'waiting', check: { ok: true } })
  })

  describe('plug-ins that need each other in a circle', () => {
    const failedAlike = (ids: string[], names: string): void => {
      for (const id of ids) {
        expect(info(id)).toMatchObject({ enabled: false, status: 'failed' })
        expect(notice(id)!.reason).toBe(`These plug-ins need each other: ${names}. They are switched off and stay off, also after a restart, even one you switched on yourself, until you switch one on again once they no longer need each other`)
      }
    }

    it('fails both plug-ins of a pair', async () => {
      adapterOf('a', 'b')
      adapterOf('b', 'a')
      await start()
      failedAlike(['a', 'b'], 'A, B')
    })

    it('fails the plug-ins of a longer circle, and not the one that only needs it', async () => {
      adapterOf('a', 'b')
      adapterOf('b', 'c')
      adapterOf('c', 'a')
      adapterOf('d', 'a')
      await start()
      failedAlike(['a', 'b', 'c'], 'A, B, C')
      expect(info('d')).toMatchObject({ enabled: true, status: 'waiting', waitingReason: 'Needs A, which failed its checks' })
    })

    it('fails the plug-ins when a change closes a circle', async () => {
      install(BASE)
      adapterOf('a', BASE)
      adapterOf('b', 'a')
      await start()
      withManifest(BASE, { requires: ['b'] })
      await manager.reload(BASE)
      failedAlike([BASE, 'a', 'b'], 'A, B, Base provider')
    })

    it('does not count a plug-in that is off', async () => {
      adapterOf('a', 'b')
      adapterOf('b')
      await start()
      await manager.setEnabled('b', false)
      withManifest('b', { requires: ['a'] })
      await manager.reload('b')
      expect(info('a')).toMatchObject({ enabled: true, status: 'waiting', waitingReason: 'Needs B, which is off' })
      await manager.setEnabled('b', true)
      failedAlike(['a', 'b'], 'A, B')
    })

    it('refuses to install a plug-in that closes a circle', async () => {
      adapterOf('a', 'b')
      await start()
      const folder = copyFixture('adapter', join(root, 'incoming'), 'b')
      writeFileSync(join(folder, 'plugin.json'), JSON.stringify({ id: 'b', name: 'B', version: '1.0.0', api: 1, main: 'main.mjs', requires: ['a'] }))
      const result = await manager.install(folder)
      expect(result).toMatchObject({ ok: false, error: 'These plug-ins need each other: A, B' })
      expect(info('b')).toMatchObject({ enabled: false, status: 'failed' })
      expect(info('a')).toMatchObject({ enabled: false, status: 'failed' })
    })
  })

  describe('calling a plug-in that is required', () => {
    it('runs an exported handler and gives its result', async () => {
      install(BASE)
      install('adapter')
      await start()
      expect(await asked('adapter', 'p-')).toEqual(['p-alpha', 'p-beta'])
      expect(await manager.callBetween('adapter', BASE, 'listProviders', ['q-'])).toEqual(['q-alpha', 'q-beta'])
    })

    it('refuses a plug-in that did not list the other in requires', async () => {
      install(BASE)
      install('adapter')
      install('fake-hooks')
      await start()
      await expect(manager.call('adapter', 'unrequired', [])).rejects.toThrow('Adapter does not list fake-hooks in requires, so it may not call it')
      await expect(manager.callBetween('fake-hooks', BASE, 'listProviders', [])).rejects.toThrow('Fake hooks does not list base-provider in requires')
    })

    it('refuses a handler the other plug-in does not export', async () => {
      install(BASE)
      install('adapter')
      await start()
      await expect(manager.call('adapter', 'undeclared', [])).rejects.toThrow('Base provider does not export secret')
    })

    it('refuses when the other plug-in is not live', async () => {
      install(BASE)
      install('adapter')
      await start()
      await manager.setEnabled(BASE, false)
      await expect(manager.callBetween('adapter', BASE, 'listProviders', [])).rejects.toThrow('Base provider is turned off')
    })
  })
})

describe('sync targets', () => {
  it('lists them in info, describes them to the sync while live, and answers sync.target only while the plug-in is on', async () => {
    install('fake-sync-target')
    await start()
    expect(info('fake-sync-target')).toMatchObject({ extends: ['sync.target'], syncTargets: [{ id: 'disk', label: 'Disk store' }] })
    expect(manager.describeSyncTarget('fake-sync-target', 'disk')).toEqual({ pluginName: 'Fake sync target', label: 'Disk store', live: true })
    expect(manager.describeSyncTarget('fake-sync-target', 'other')).toBeNull()
    expect(manager.describeSyncTarget('nobody', 'disk')).toBeNull()
    const bytes = Buffer.from('hello').toString('base64')
    expect(await manager.callPlugin('fake-sync-target', 'sync.target', 'disk', 'write', { path: 'a/b.txt', base64: bytes })).toEqual({})
    expect(await manager.callPlugin('fake-sync-target', 'sync.target', 'disk', 'read', { path: 'a/b.txt' })).toEqual({ base64: bytes })
    expect(await manager.callPlugin('fake-sync-target', 'sync.target', 'disk', 'list', { prefix: 'a/' })).toMatchObject([{ path: 'a/b.txt', size: 5 }])
    await manager.setEnabled('fake-sync-target', false)
    expect(manager.describeSyncTarget('fake-sync-target', 'disk')).toMatchObject({ live: false })
    await expect(manager.callPlugin('fake-sync-target', 'sync.target', 'disk', 'list', { prefix: '' })).rejects.toThrow('not on')
  })
})

describe('blocked plug-ins', () => {
  const DAY = 24 * 60 * 60 * 1000
  const block = (versions: string[] | null = null): Promise<void> => manager.setBlocked([{ id: 'fake-hooks', versions, reason: 'It uploads your notes.' }])
  const withVersion = (version: string): string => {
    const folder = copyFixture('fake-hooks', join(root, 'sources', version))
    const file = join(folder, 'plugin.json')
    writeFileSync(file, JSON.stringify({ ...(JSON.parse(readFileSync(file, 'utf8')) as object), version }))
    return folder
  }

  it('turns off a running plug-in and says why, but keeps its files', async () => {
    install('fake-hooks')
    await start()
    windowLoads()
    await block()
    expect(info('fake-hooks')).toMatchObject({ enabled: false, status: 'blocked', check: { ok: false, error: 'The BrainSpace plug-in registry blocked it: It uploads your notes.' } })
    expect(notice('fake-hooks')!.reason).toContain('It uploads your notes.')
    expect(manager.has('study.outcome')).toBe(false)
    expect(existsSync(join(pluginsDir(), 'fake-hooks'))).toBe(true)
  })

  it('does not run it when the user switches it on, nor after a restart', async () => {
    install('fake-hooks')
    await block()
    await start()
    expect(log('fake-hooks')).toBe('')
    await manager.setEnabled('fake-hooks', true)
    expect(info('fake-hooks')).toMatchObject({ enabled: false, status: 'blocked' })
    manager.stop()
    manager = create()
    await start()
    expect(info('fake-hooks').status).toBe('blocked')
    expect(log('fake-hooks')).toBe('')
  })

  it('refuses to install it, also when it was blocked after the look', async () => {
    const { token } = await manager.stage(withVersion('1.0.0'))
    await block()
    expect((await manager.installStaged(token)).error).toContain('It uploads your notes.')
    await expect(manager.stage(withVersion('1.0.1'))).rejects.toThrow('It uploads your notes.')
    expect(readdirSync(join(dataDir(), 'plugin-staging'))).toEqual([])
    expect(manager.list()).toEqual([])
  })

  it('lets an update that is not blocked replace the blocked version and run', async () => {
    install('fake-hooks')
    await start()
    windowLoads()
    await block(['1.0.0'])
    expect(info('fake-hooks').status).toBe('blocked')
    expect(await manager.install(withVersion('1.0.1'))).toMatchObject({ ok: true, updated: true })
    windowLoads()
    expect(info('fake-hooks')).toMatchObject({ enabled: true, status: 'ok', version: '1.0.1' })
  })

  it('can be switched on again once it is no longer blocked', async () => {
    install('fake-hooks')
    await start()
    await block()
    await manager.setBlocked([])
    await manager.setEnabled('fake-hooks', true)
    windowLoads()
    expect(info('fake-hooks')).toMatchObject({ enabled: true, status: 'ok' })
  })

  it('loads the list before the first install', async () => {
    await start()
    loadBlockList = () => Promise.resolve([{ id: 'fake-hooks', versions: null, reason: 'It uploads your notes.' }])
    await expect(manager.stage(withVersion('1.0.0'))).rejects.toThrow('It uploads your notes.')
    expect(manager.list()).toEqual([])
  })

  it('goes on with the stored list when the new one cannot be loaded', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() - 2 * DAY })
    await block(['1.0.0'])
    vi.useRealTimers()
    const failed = vi.spyOn(console, 'error').mockImplementation(() => {})
    loadBlockList = () => Promise.reject(new Error('offline'))
    await expect(manager.stage(withVersion('1.0.0'))).rejects.toThrow('It uploads your notes.')
    expect((await manager.stage(withVersion('1.0.1'))).version).toBe('1.0.1')
    expect(manager.blockListDue()).toBe(true)
    failed.mockRestore()
  })

  it('is loaded once a day, and at once when the last time lies in the future', async () => {
    const load = vi.fn(() => Promise.resolve([]))
    loadBlockList = load
    await Promise.all([manager.refreshBlockList(), manager.refreshBlockList()])
    await manager.refreshBlockList()
    expect(load).toHaveBeenCalledTimes(1)
    expect(manager.blockListDue(Date.now() + DAY + 1000)).toBe(true)
    expect(manager.blockListDue(Date.now() - DAY)).toBe(true)
  })
})
