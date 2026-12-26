import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { appTooOld, runsInSandbox } from '../../shared/plugins'
import { decodeVector, encodeVector, findPlugins, parseManifest, pluginEnvironment, PluginProcess, type InstalledPlugin } from '../plugins'

const FIXTURE = join(import.meta.dirname, 'fixtures', 'plugins', 'fake-embeddings')

let dir: string
let processes: PluginProcess[]

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'brainspace-plugins-'))
  // a copy: preparing the fake plug-in writes its "model" into its folder
  cpSync(FIXTURE, join(dir, 'fake-embeddings'), { recursive: true })
  processes = []
})
afterEach(() => {
  for (const p of processes) p.stop()
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
})

const fake = (): InstalledPlugin => findPlugins(dir).plugins[0]
const run = (options: ConstructorParameters<typeof PluginProcess>[1] = {}): PluginProcess => {
  const p = new PluginProcess(fake(), options)
  processes.push(p)
  return p
}
const cosine = (a: Float32Array, b: Float32Array): number => a.reduce((s, x, i) => s + x * b[i], 0)

describe('findPlugins', () => {
  it('finds installed plug-ins with their methods', () => {
    const { plugins, problems } = findPlugins(dir)
    expect(problems).toEqual([])
    expect(plugins.map((p) => p.manifest.id)).toEqual(['fake-embeddings'])
    expect(plugins[0].manifest.methods).toEqual([{ id: 'fake', label: 'Meaning (fake)', input: 'text', download: 1000 }])
  })

  it('reports broken plug-ins and keeps the others', () => {
    mkdirSync(join(dir, 'broken'))
    writeFileSync(join(dir, 'broken', 'plugin.json'), '{ not json')
    mkdirSync(join(dir, 'escapes'))
    writeFileSync(join(dir, 'escapes', 'plugin.json'), JSON.stringify({ ...fake().manifest, id: 'escapes', main: '../fake-embeddings/main.mjs' }))
    const { plugins, problems } = findPlugins(dir)
    expect(plugins.map((p) => p.manifest.id)).toEqual(['fake-embeddings'])
    expect(problems).toHaveLength(2)
    expect(problems[1]).toContain('main script')
  })

  it('finds nothing in a folder that does not exist', () => {
    expect(findPlugins(join(dir, 'none'))).toEqual({ plugins: [], problems: [] })
  })

  it('checks manifests', () => {
    expect(() => parseManifest({ id: 'Bad Id', name: 'x', version: '1', api: 1, main: 'm.js', methods: [] })).toThrow('id')
    expect(() => parseManifest({ id: 'ok', name: 'x', version: '1', api: 1, main: 'm.js', methods: [{ id: 'm', label: 'M', input: 'image', download: 0 }] })).toThrow(
      'input'
    )
  })
})

describe('permissions by api', () => {
  const manifest = (api: number, permissions: unknown[]) => ({ id: 'perm', name: 'x', version: '1', main: 'm.js', api, permissions })

  it('accepts the api 2 permissions, one per enforced channel group, and the statements', () => {
    const names = ['cards.read', 'cards.write', 'cards.delete', 'notes.read', 'notes.write', 'mcp', 'network', 'files', 'programs']
    expect(parseManifest(manifest(2, names)).permissions).toEqual(names)
  })

  it('accepts the api 1 permissions as before', () => {
    expect(parseManifest(manifest(1, ['cards', 'network', 'files', 'programs'])).permissions).toEqual(['cards', 'network', 'files', 'programs'])
  })

  it('refuses the api 1 name cards in an api 2 plug-in, and says which names api 2 has', () => {
    expect(() => parseManifest(manifest(2, ['cards']))).toThrow('the permission “cards” is not part of api 2 (it has cards.read, cards.write, cards.delete, notes.read, notes.write, mcp, network, files, programs)')
  })

  it('refuses an api 2 name in an api 1 plug-in', () => {
    expect(() => parseManifest(manifest(1, ['cards.read']))).toThrow('the permission “cards.read” is not part of api 1 (it has cards, network, files, programs)')
    expect(() => parseManifest(manifest(1, ['mcp']))).toThrow('is not part of api 1')
  })

  it('still refuses a name that is not a permission at all', () => {
    expect(() => parseManifest(manifest(2, ['cards.admin']))).toThrow('unknown permission “cards.admin”')
  })
})

describe('the permission to connect to a host', () => {
  const manifest = (permission: string, api = 2) => ({ id: 'perm', name: 'x', version: '1', main: 'm.js', api, permissions: [permission] })

  it.each(['net:api.openai.com', 'net:a-b.example.co', 'net:xn--bcher-kva.example', 'net:1.example.com', 'net:local.example.com'])('accepts %s', (permission) => {
    expect(parseManifest(manifest(permission)).permissions).toEqual([permission])
  })

  it.each([
    'net:', 'net:example', 'net:*.example.com', 'net:*', 'net:example.com:443', 'net:example.com/v1', 'net:https://example.com', 'net:Example.com', 'net: example.com', 'net:example.com.',
    'net:.example.com', 'net:a..example.com', 'net:-a.example.com', 'net:a-.example.com', 'net:a_b.example.com', 'net:me@example.com', 'net:bücher.example', 'net:\u0430pple.com',
    'net:127.0.0.1', 'net:127.1', 'net:0x7f.0x1', 'net:example.0x7f', 'net:1.2.3.4.5', 'net:[::1]', 'net:::1', 'net:localhost', 'net:app.localhost', 'net:printer.local', 'net:metadata.google.internal',
    `net:${'a'.repeat(64)}.com`, `net:${'a.'.repeat(126)}com`
  ])('refuses %s', (permission) => {
    expect(() => parseManifest(manifest(permission))).toThrow('must name one host on the internet')
  })

  it('needs api 2', () => {
    expect(() => parseManifest(manifest('net:api.openai.com', 1))).toThrow('the permission “net:api.openai.com” needs api 2')
  })

  it('keeps the script in the sandbox, unless it also asks for more', () => {
    expect(runsInSandbox(2, true, ['net:api.openai.com', 'cards.read'])).toBe(true)
    expect(runsInSandbox(2, true, ['net:api.openai.com', 'network'])).toBe(false)
  })
})

describe('api and minAppVersion', () => {
  const base = { id: 'ok', name: 'x', version: '1', main: 'm.js', api: 1 }

  it('needs an api, the plug-in interface it is written for', () => {
    expect(() => parseManifest({ id: 'ok', name: 'x', version: '1', main: 'm.js' })).toThrow('needs an api')
  })

  it('reads minAppVersion when it is x.y.z, and leaves it out otherwise', () => {
    expect(parseManifest({ ...base, minAppVersion: '1.4.0' })).toMatchObject({ minAppVersion: '1.4.0' })
    expect(parseManifest(base)).not.toHaveProperty('minAppVersion')
    expect(parseManifest({ ...base, minAppVersion: '1.4.0-beta.1+build' })).toMatchObject({ minAppVersion: '1.4.0-beta.1+build' })
    for (const bad of ['1.4', 'v1.4.0', 2, '1.4.0 beta']) expect(() => parseManifest({ ...base, minAppVersion: bad })).toThrow('minAppVersion')
  })

  it('finds the app older than the version a plug-in needs, and skips the check when either version is unknown', () => {
    expect(appTooOld('1.4.0', '1.3.9')).toBe(true)
    expect(appTooOld('1.10.0', '1.9.0')).toBe(true)
    expect(appTooOld('1.4.0', '1.4.0')).toBe(false)
    expect(appTooOld('1.4.0-beta', '1.4.0')).toBe(false)
    expect(appTooOld('1.4.0-beta', '1.3.0')).toBe(true)
    expect(appTooOld('1.4.0', '2.0.0')).toBe(false)
    expect(appTooOld('1.4.0', null)).toBe(false)
    expect(appTooOld('1.4.0', '')).toBe(false)
    expect(appTooOld(undefined, '1.0.0')).toBe(false)
  })
})

describe('import and export formats', () => {
  const base = { id: 'files', name: 'x', version: '1', api: 1, main: 'm.js' }
  const exporting = (extension: string) => parseManifest({ ...base, exportFormats: [{ id: 'f', label: 'F', extension }] })
  const importing = (extension: string) => parseManifest({ ...base, importFormats: [{ id: 'f', label: 'F', extensions: ['csv', extension] }] })

  it.each([
    ['csv', 'csv'],
    ['.csv', 'csv'],
    ['CSV', 'csv'],
    ['7z', '7z'],
    ['.Tar.GZ', 'tar.gz'],
    ['my-deck_v2', 'my-deck_v2'],
    ['x'.repeat(32), 'x'.repeat(32)]
  ])('reads the extension %s', (extension, expected) => {
    expect(exporting(extension).exportFormats[0].extension).toBe(expected)
    expect(importing(extension).importFormats[0].extensions).toEqual(['csv', expected])
  })

  it.each(['/../../../Library/LaunchAgents/x.plist', '\\..\\..\\x.bat', 'a/b', 'a\\b', '..', '.', '..csv', 'a..b', 'csv.', 'c:x', 'csv\0', 'csv\n', 'a b', '*', 'a,b', 'x'.repeat(33)])(
    'refuses the extension %j',
    (extension) => {
      expect(() => exporting(extension)).toThrow('is not a file extension')
      expect(() => importing(extension)).toThrow('is not a file extension')
    }
  )
})

describe('requires and exports', () => {
  const base = { id: 'adapter', name: 'x', version: '1', api: 1, main: 'm.js' }

  it('reads them, and defaults to none', () => {
    expect(parseManifest(base)).toMatchObject({ requires: [], exports: [] })
    expect(parseManifest({ ...base, requires: ['base-provider', 'other'], exports: ['list', 'a.b-c_1'] })).toMatchObject({
      requires: ['base-provider', 'other'],
      exports: ['list', 'a.b-c_1']
    })
  })

  it('refuses requires that are not a list of plug-in ids', () => {
    expect(() => parseManifest({ ...base, requires: 'other' })).toThrow('requires must be a list')
    for (const bad of ['Bad Id', '', 7, null, '../x']) expect(() => parseManifest({ ...base, requires: [bad] })).toThrow('is not a plug-in id')
  })

  it('refuses a plug-in that requires itself, lists one twice, or lists more than ten', () => {
    expect(() => parseManifest({ ...base, requires: ['adapter'] })).toThrow('cannot require itself')
    expect(() => parseManifest({ ...base, requires: ['a', 'b', 'a'] })).toThrow('twice')
    const ids = Array.from({ length: 11 }, (_, i) => `plug-${i}`)
    expect(() => parseManifest({ ...base, requires: ids })).toThrow('at most 10')
    expect(parseManifest({ ...base, requires: ids.slice(0, 10) }).requires).toHaveLength(10)
  })

  it('refuses exports that are not handler names, or more than fifty', () => {
    expect(() => parseManifest({ ...base, exports: 'list' })).toThrow('exports must be a list')
    for (const bad of ['', '1list', 'a b', '$hello', 7, 'x'.repeat(65)]) expect(() => parseManifest({ ...base, exports: [bad] })).toThrow('is not a handler name')
    const names = Array.from({ length: 51 }, (_, i) => `n${i}`)
    expect(() => parseManifest({ ...base, exports: names })).toThrow('at most 50')
    expect(parseManifest({ ...base, exports: names.slice(0, 50) }).exports).toHaveLength(50)
    expect(parseManifest({ ...base, exports: ['x'.repeat(64)] }).exports).toHaveLength(1)
  })

  it('lists an export once', () => {
    expect(parseManifest({ ...base, exports: ['a', 'a'] }).exports).toEqual(['a'])
  })
})

describe('space backgrounds', () => {
  const only = { id: 'looks', name: 'x', version: '1', api: 1 }
  const background = { id: 'mist', label: 'Mist', light: { background: '#eef2f5', ink: '#1b1f2a1f' }, dark: { background: '#161b20', ink: '#ffffff1a' } }

  it('reads them, defaults to none, and implies space.background', () => {
    expect(parseManifest({ ...only, ui: 'ui.js' })).toMatchObject({ spaceBackgrounds: [], extends: [] })
    expect(parseManifest({ ...only, ui: 'ui.js', spaceBackgrounds: [background] })).toMatchObject({ spaceBackgrounds: [background], extends: ['space.background'] })
  })

  it('lets a plug-in be nothing but backgrounds', () => {
    expect(parseManifest({ ...only, spaceBackgrounds: [background] }).spaceBackgrounds).toHaveLength(1)
    expect(() => parseManifest({ ...only, spaceBackgrounds: [] })).toThrow('needs a main script')
  })

  it('says what is wrong with one', () => {
    expect(() => parseManifest({ ...only, spaceBackgrounds: [{ ...background, tile: { size: 1, path: 'M0 0h1' } }] })).toThrow('plugin.json: the space background “mist” needs a tile size from 8 to 240')
  })

  it('accepts the example of the documentation', () => {
    const section = readFileSync(join(import.meta.dirname, '../../../docs/plugins.md'), 'utf8').split('### 1.16 Space backgrounds')[1]
    const manifest = parseManifest(JSON.parse(/```json\n([\s\S]*?)```/.exec(section)![1]))
    expect(manifest.extends).toEqual(['space.background'])
    expect(manifest.spaceBackgrounds.length).toBeGreaterThan(1)
  })
})

describe('themes', () => {
  const base = { id: 'looks', name: 'x', version: '1', api: 1, ui: 'ui.js' }
  const theme = { id: 'night', label: 'Night', dark: { '--bg-base': '#101820' } }

  it('reads them, defaults to none, and implies theme', () => {
    expect(parseManifest(base)).toMatchObject({ themes: [], extends: [] })
    expect(parseManifest({ ...base, themes: [theme] })).toMatchObject({ themes: [theme], extends: ['theme'] })
  })

  it('lets a plug-in be nothing but themes', () => {
    expect(parseManifest({ id: 'looks', name: 'x', version: '1', api: 1, themes: [theme] }).themes).toHaveLength(1)
    expect(() => parseManifest({ id: 'looks', name: 'x', version: '1', api: 1 })).toThrow('needs a main script')
  })

  it('says what is wrong with a theme', () => {
    expect(() => parseManifest({ ...base, themes: [{ ...theme, dark: { '--bg': '#fff' } }] })).toThrow('plugin.json: the theme “night” cannot set “--bg”')
    expect(() => parseManifest({ ...base, themes: [{ ...theme, dark: { '--accent': 'url(x)' } }] })).toThrow('not a color')
    expect(() => parseManifest({ ...base, themes: [{ id: 'night', label: 'Night' }] })).toThrow('light colors, dark colors, or both')
  })
})

describe('cardTypes', () => {
  const base = { id: 'quiz', name: 'x', version: '1', api: 1, ui: 'ui.js' }
  const type = { id: 'spell', label: 'Spelling' }

  it('reads them, defaults to none, and implies card.type', () => {
    expect(parseManifest(base)).toMatchObject({ cardTypes: [], extends: [] })
    const manifest = parseManifest({ ...base, cardTypes: [type, { id: 'draw-2', label: 'Drawing' }] })
    expect(manifest.cardTypes).toEqual([type, { id: 'draw-2', label: 'Drawing' }])
    expect(manifest.extends).toEqual(['card.type'])
  })

  it('refuses ids that are not a-z, 0-9 and -, starting with a letter, at most 40 characters', () => {
    expect(() => parseManifest({ ...base, cardTypes: 'x' })).toThrow('cardTypes must be a list')
    for (const bad of ['', '1a', 'A', 'a b', 'a_b', 'x'.repeat(41), 7, null]) {
      expect(() => parseManifest({ ...base, cardTypes: [{ id: bad, label: 'L' }] })).toThrow('needs an id')
    }
    expect(parseManifest({ ...base, cardTypes: [{ id: 'x'.repeat(40), label: 'L' }] }).cardTypes).toHaveLength(1)
  })

  it('refuses a label that is empty or longer than 60 characters', () => {
    for (const bad of ['', 7, undefined, 'x'.repeat(61)]) {
      expect(() => parseManifest({ ...base, cardTypes: [{ id: 'a', label: bad }] })).toThrow('needs a label of at most 60')
    }
  })

  it('refuses an id twice, more than ten types, and types without a window module', () => {
    expect(() => parseManifest({ ...base, cardTypes: [type, type] })).toThrow('lists an id twice')
    const many = Array.from({ length: 11 }, (_, i) => ({ id: `t${i}`, label: `Type ${i}` }))
    expect(() => parseManifest({ ...base, cardTypes: many })).toThrow('at most 10')
    expect(parseManifest({ ...base, cardTypes: many.slice(0, 10) }).cardTypes).toHaveLength(10)
    expect(() => parseManifest({ id: 'quiz', name: 'x', version: '1', api: 1, main: 'main.js', cardTypes: [type] })).toThrow('need a ui module')
  })
})

describe('menuItems', () => {
  const base = { id: 'talker', name: 'x', version: '1', api: 1, ui: 'ui.js' }
  const item = { id: 'talk', label: 'Talk', shortcut: 'CommandOrControl+Shift+T' }

  it('reads them, defaults to none, and implies menu.item', () => {
    expect(parseManifest(base)).toMatchObject({ menuItems: [], extends: [] })
    const manifest = parseManifest({ ...base, menuItems: [item, { id: 'plain', label: 'Plain' }] })
    expect(manifest.menuItems).toEqual([item, { id: 'plain', label: 'Plain' }])
    expect(manifest.extends).toEqual(['menu.item'])
    expect(parseManifest({ ...base, extends: ['menu.item', 'page'], menuItems: [item] }).extends).toEqual(['menu.item', 'page'])
  })

  it('refuses ids that are not a-z, 0-9 and -, starting with a letter, at most 40 characters', () => {
    expect(() => parseManifest({ ...base, menuItems: 'x' })).toThrow('menuItems must be a list')
    for (const bad of ['', '1a', 'A', 'a b', 'a_b', 'x'.repeat(41), 7, null]) {
      expect(() => parseManifest({ ...base, menuItems: [{ id: bad, label: 'L' }] })).toThrow('needs an id')
    }
    expect(() => parseManifest({ ...base, menuItems: ['talk'] })).toThrow('needs an id')
    expect(parseManifest({ ...base, menuItems: [{ id: 'x'.repeat(40), label: 'L' }] }).menuItems).toHaveLength(1)
  })

  it('refuses a label that is empty or longer than 60 characters', () => {
    for (const bad of ['', 7, undefined, 'x'.repeat(61)]) {
      expect(() => parseManifest({ ...base, menuItems: [{ id: 'a', label: bad }] })).toThrow('needs a label of at most 60')
    }
    expect(parseManifest({ ...base, menuItems: [{ id: 'a', label: 'x'.repeat(60) }] }).menuItems).toHaveLength(1)
  })

  it('refuses a shortcut that is not modifiers and one key with CommandOrControl, and none with Alt or Option', () => {
    for (const bad of ['', 'T', 'Shift+T', 'CommandOrControl', 'CommandOrControl+Shift+', 'CommandOrControl+TT', 'CommandOrControl+Hyper+T', 'Ctrl+Ctrl+T', 'Cmd+Ctrl+T', 'Alt+F5', 'Alt+Shift+T', 'Cmd+Option+Shift+7', 'Ctrl+Alt+Q', 7]) {
      expect(() => parseManifest({ ...base, menuItems: [{ id: 'a', label: 'L', shortcut: bad }] })).toThrow('shortcut of the menu item')
    }
    for (const good of ['ctrl+t', 'Cmd+Shift+7', 'CmdOrCtrl+,', 'Ctrl+Shift+T']) {
      expect(parseManifest({ ...base, menuItems: [{ id: 'a', label: 'L', shortcut: good }] }).menuItems[0].shortcut).toBe(good)
    }
  })

  it('refuses an id twice and more than twenty items', () => {
    expect(() => parseManifest({ ...base, menuItems: [item, { ...item, label: 'Other' }] })).toThrow('lists an id twice')
    const items = Array.from({ length: 21 }, (_, i) => ({ id: `i${i}`, label: `Item ${i}` }))
    expect(() => parseManifest({ ...base, menuItems: items })).toThrow('at most 20')
    expect(parseManifest({ ...base, menuItems: items.slice(0, 20) }).menuItems).toHaveLength(20)
  })
})

describe('PluginProcess', () => {
  it('prepares a method with progress, then embeds texts', async () => {
    const p = run()
    expect(await p.ready('fake')).toBe(false)
    await expect(p.embed('fake', ['a'])).rejects.toThrow('not downloaded')
    const progress: number[] = []
    await p.prepare('fake', ({ done }) => progress.push(done))
    expect(progress).toEqual([0, 1, 2, 3])
    expect(await p.ready('fake')).toBe(true)

    const [iterator, iterators, paris] = await p.embed('fake', ['java iterator next', 'java iterator hasNext', 'Paris France'])
    expect(iterator).toHaveLength(32)
    expect(cosine(iterator, iterator)).toBeCloseTo(1, 5)
    expect(cosine(iterator, iterators)).toBeGreaterThan(cosine(iterator, paris))
  })

  it('reports a plug-in error and keeps running', async () => {
    const p = run()
    await expect(p.ready('other')).rejects.toThrow('Unknown method other')
    expect(await p.ready('fake')).toBe(false)
  })

  it('skips lines that are not protocol', async () => {
    const p = run()
    await p.prepare('fake')
    expect(await p.embed('fake', ['NOISE', 'word'])).toHaveLength(2)
  })

  it('skips a line that is JSON but not a message, such as null', async () => {
    const p = run()
    await p.prepare('fake')
    expect(await p.embed('fake', ['NULL', 'word'])).toHaveLength(2)
  })

  it('keeps waiting for requests behind a long prepare while the plug-in reports progress', async () => {
    writeFileSync(join(dir, 'fake-embeddings', 'slow-prepare'), '')
    const p = run({ timeoutMs: 2000 })
    const prepared = p.prepare('fake')
    // asked while it prepares: it answers only afterwards, after more than the time limit
    const status = p.ready('fake')
    await prepared
    expect(await status).toBe(true)
  })

  it('fails a request that times out alone while the plug-in still answers the others', async () => {
    const p = run()
    const slow = p.call('nap', [1000], { timeoutMs: 300 })
    const other = p.call('nap', [600], { timeoutMs: 2000 })
    await expect(slow).rejects.toThrow('did not answer in time')
    expect(await other).toBe('napped')
  })

  it('ignores the late answer to a request that timed out', async () => {
    const p = run()
    await expect(p.call('nap', [600], { timeoutMs: 200 })).rejects.toThrow('did not answer in time')
    await new Promise((r) => setTimeout(r, 700))
    expect(await p.call('nap', [0])).toBe('napped')
  })

  it('stops a plug-in that no longer answers at all, and starts it again for the next request', async () => {
    const p = run()
    await expect(p.call('busy', [5000], { timeoutMs: 300 })).rejects.toThrow('did not answer in time')
    await new Promise((r) => setTimeout(r, 1200))
    expect(await p.call('nap', [0])).toBe('napped')
  })

  it('does not send a new request to a plug-in that is about to be stopped as stuck', async () => {
    const p = run()
    await expect(p.call('busy', [5000], { timeoutMs: 300 })).rejects.toThrow('did not answer in time')
    expect(await p.call('nap', [0], { timeoutMs: 2000 })).toBe('napped')
  })

  it('does not start a plug-in again for a request that waited while it was stopped', async () => {
    const p = run()
    await expect(p.call('busy', [5000], { timeoutMs: 300 })).rejects.toThrow('did not answer in time')
    const waiting = expect(p.call('nap', [0])).rejects.toThrow('was stopped')
    p.stop()
    await waiting
  })

  it('reports a crash with what the plug-in wrote, and starts it again on the next request', async () => {
    const p = run()
    await p.prepare('fake')
    await expect(p.embed('fake', ['CRASH'])).rejects.toThrow(/Fake embeddings ended \(code 3\): fake plug-in: crashing on purpose/)
    expect(await p.embed('fake', ['still works'])).toHaveLength(1)
  })

  it('gives up on a request without an answer, and starts the plug-in afresh', async () => {
    const p = run({ timeoutMs: 3000 })
    await p.prepare('fake')
    await expect(p.embed('fake', ['SLOW'])).rejects.toThrow('did not answer in time')
    expect(await p.embed('fake', ['fine'])).toHaveLength(1)
  })

  it('reports a runtime that cannot start', async () => {
    const p = run({ runtime: join(dir, 'no-such-runtime') })
    await expect(p.ready('fake')).rejects.toThrow('could not start')
  })

  it('stops when idle and starts again when needed', async () => {
    const p = run({ idleMs: 50 })
    expect(await p.ready('fake')).toBe(false)
    await new Promise((r) => setTimeout(r, 150))
    expect(await p.ready('fake')).toBe(false)
  })

  it('embeds nothing without starting the plug-in', async () => {
    const p = run({ runtime: join(dir, 'no-such-runtime') })
    expect(await p.embed('fake', [])).toEqual([])
  })
})

describe('pluginEnvironment', () => {
  const parent = {
    PATH: '/usr/bin',
    HOME: '/home/u',
    LANG: 'de_DE.UTF-8',
    LC_ALL: 'C',
    XDG_CONFIG_HOME: '/home/u/.config',
    HTTPS_PROXY: 'http://proxy:3128',
    https_proxy: 'http://proxy:3128',
    SSL_CERT_FILE: '/etc/ssl/cert.pem',
    BRAINSPACE_DATA_DIR: '/data',
    ANTHROPIC_API_KEY: 'sk-ant',
    OPENAI_API_KEY: 'sk-oa',
    GITHUB_TOKEN: 'ghp',
    AWS_SECRET_ACCESS_KEY: 'aws',
    NPM_TOKEN: 'npm'
  }

  it('keeps what a program needs and drops tokens and keys', () => {
    expect(Object.keys(pluginEnvironment(parent)).sort()).toEqual(
      ['BRAINSPACE_DATA_DIR', 'HOME', 'HTTPS_PROXY', 'LANG', 'LC_ALL', 'PATH', 'SSL_CERT_FILE', 'XDG_CONFIG_HOME', 'https_proxy'].sort()
    )
  })

  it("adds the manager's own variables on top", () => {
    expect(pluginEnvironment({ ...parent, BRAINSPACE_PLUGIN_ID: 'old' }, { BRAINSPACE_PLUGIN_ID: 'demo', BRAINSPACE_PLUGIN_DATA: '/d' })).toMatchObject({
      PATH: '/usr/bin',
      BRAINSPACE_PLUGIN_ID: 'demo',
      BRAINSPACE_PLUGIN_DATA: '/d'
    })
  })

  it('leaves out variables without a value', () => {
    expect(pluginEnvironment({ PATH: undefined, HOME: '/h' })).toEqual({ HOME: '/h' })
  })
})

describe('the environment of a running plug-in', () => {
  const secrets = { ANTHROPIC_API_KEY: 'sk-ant-test', OPENAI_API_KEY: 'sk-oa-test', GITHUB_TOKEN: 'ghp-test', AWS_SECRET_ACCESS_KEY: 'aws-test' }
  const saved: Record<string, string | undefined> = {}
  beforeEach(() => {
    for (const [k, v] of Object.entries({ ...secrets, BRAINSPACE_TEST_KEPT: 'kept' })) {
      saved[k] = process.env[k]
      process.env[k] = v
    }
  })
  afterEach(() => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  })

  it("has the manager's variables and no tokens of the app", async () => {
    const folder = join(dir, 'env-printer')
    mkdirSync(folder)
    writeFileSync(join(folder, 'plugin.json'), JSON.stringify({ id: 'env-printer', name: 'Env', version: '1.0.0', api: 1, main: 'main.mjs' }))
    writeFileSync(
      join(folder, 'main.mjs'),
      `import { createInterface } from 'node:readline'
createInterface({ input: process.stdin }).on('line', (line) => {
  const { id } = JSON.parse(line)
  process.stdout.write(JSON.stringify({ id, result: process.env }) + '\\n')
})`
    )
    const plugin = findPlugins(dir).plugins.find((p) => p.manifest.id === 'env-printer')!
    const p = new PluginProcess(plugin, { env: { BRAINSPACE_PLUGIN_ID: 'env-printer' } })
    processes.push(p)
    const seen = (await p.call('env')) as Record<string, string>
    expect(seen.BRAINSPACE_PLUGIN_ID).toBe('env-printer')
    expect(seen.BRAINSPACE_TEST_KEPT).toBe('kept')
    expect(seen.PATH).toBe(process.env.PATH)
    for (const name of Object.keys(secrets)) expect(seen).not.toHaveProperty(name)
  })
})

describe('vectors', () => {
  it('go across as base64 Float32 and back', () => {
    const v = Float32Array.from([0.5, -0.25, 1])
    expect([...decodeVector(encodeVector(v))]).toEqual([0.5, -0.25, 1])
    expect(() => decodeVector('AAA')).toThrow('broken vector')
  })
})

describe('statsBlocks', () => {
  const base = { id: 'extra', name: 'x', version: '1', api: 1, ui: 'ui.js' }
  const block = { id: 'streaks', title: 'Streaks' }

  it('reads them, defaults to none, and implies stats.block', () => {
    expect(parseManifest(base)).toMatchObject({ statsBlocks: [], extends: [] })
    const manifest = parseManifest({ ...base, statsBlocks: [block, { id: 'by-hour-2', title: 'By hour' }] })
    expect(manifest.statsBlocks).toEqual([block, { id: 'by-hour-2', title: 'By hour' }])
    expect(manifest.extends).toEqual(['stats.block'])
  })

  it('refuses bad ids, bad titles, duplicates, more than ten blocks, and no window module', () => {
    expect(() => parseManifest({ ...base, statsBlocks: 'x' })).toThrow('statsBlocks must be a list')
    for (const bad of ['', '1a', 'A', 'a b', 'a_b', 'x'.repeat(41), 7, null]) {
      expect(() => parseManifest({ ...base, statsBlocks: [{ id: bad, title: 'T' }] })).toThrow('needs an id')
    }
    for (const bad of ['', 7, undefined, 'x'.repeat(61)]) {
      expect(() => parseManifest({ ...base, statsBlocks: [{ id: 'a', title: bad }] })).toThrow('needs a title of at most 60')
    }
    expect(() => parseManifest({ ...base, statsBlocks: [block, block] })).toThrow('lists an id twice')
    const many = Array.from({ length: 11 }, (_, i) => ({ id: `b${i}`, title: `Block ${i}` }))
    expect(() => parseManifest({ ...base, statsBlocks: many })).toThrow('at most 10')
    expect(parseManifest({ ...base, statsBlocks: many.slice(0, 10) }).statsBlocks).toHaveLength(10)
    expect(() => parseManifest({ id: 'extra', name: 'x', version: '1', api: 1, main: 'main.js', statsBlocks: [block] })).toThrow('need a ui module')
  })
})

describe('graphViews', () => {
  const base = { id: 'maps', name: 'x', version: '1', api: 1, ui: 'ui.js' }
  const view = { id: 'radial', label: 'Radial' }

  it('reads them, defaults to none, and implies graph.view', () => {
    expect(parseManifest(base)).toMatchObject({ graphViews: [], extends: [] })
    const manifest = parseManifest({ ...base, graphViews: [view, { id: 'list-2', label: 'List' }] })
    expect(manifest.graphViews).toEqual([view, { id: 'list-2', label: 'List' }])
    expect(manifest.extends).toEqual(['graph.view'])
  })

  it('refuses bad ids, labels, duplicates, more than 10, and a missing ui module', () => {
    expect(() => parseManifest({ ...base, graphViews: 'x' })).toThrow('graphViews must be a list')
    for (const bad of ['', '1a', 'A', 'a b', 'a_b', 'x'.repeat(41), 7, null]) {
      expect(() => parseManifest({ ...base, graphViews: [{ id: bad, label: 'L' }] })).toThrow('needs an id')
    }
    expect(() => parseManifest({ ...base, graphViews: [{ id: 'a', label: '' }] })).toThrow('needs a label')
    expect(() => parseManifest({ ...base, graphViews: [{ id: 'a', label: 'x'.repeat(41) }] })).toThrow('needs a label')
    expect(() => parseManifest({ ...base, graphViews: [view, view] })).toThrow('lists an id twice')
    const eleven = Array.from({ length: 11 }, (_, i) => ({ id: `v${i}`, label: 'V' }))
    expect(() => parseManifest({ ...base, graphViews: eleven })).toThrow('at most 10')
    expect(parseManifest({ ...base, graphViews: eleven.slice(0, 10) }).graphViews).toHaveLength(10)
    expect(() => parseManifest({ id: 'maps', name: 'x', version: '1', api: 1, main: 'main.js', graphViews: [view] })).toThrow('need a ui module')
  })
})

describe('syncTargets', () => {
  const base = { id: 'store', name: 'x', version: '1', api: 1, main: 'main.js' }
  const target = { id: 'disk', label: 'Disk' }

  it('reads them, defaults to none, and implies sync.target', () => {
    expect(parseManifest(base)).toMatchObject({ syncTargets: [], extends: [] })
    const manifest = parseManifest({ ...base, syncTargets: [target, { id: 's3-2', label: 'S3' }] })
    expect(manifest.syncTargets).toEqual([target, { id: 's3-2', label: 'S3' }])
    expect(manifest.extends).toEqual(['sync.target'])
  })

  it('refuses bad ids and labels, an id twice, more than five, and targets without a main script', () => {
    expect(() => parseManifest({ ...base, syncTargets: 'x' })).toThrow('syncTargets must be a list')
    for (const bad of ['', '1a', 'A', 'a b', 'a_b', 'x'.repeat(41), 7, null]) {
      expect(() => parseManifest({ ...base, syncTargets: [{ id: bad, label: 'L' }] })).toThrow('needs an id')
    }
    for (const bad of ['', 7, undefined, 'x'.repeat(61)]) {
      expect(() => parseManifest({ ...base, syncTargets: [{ id: 'a', label: bad }] })).toThrow('needs a label of at most 60')
    }
    expect(() => parseManifest({ ...base, syncTargets: [target, target] })).toThrow('lists an id twice')
    const many = Array.from({ length: 6 }, (_, i) => ({ id: `t${i}`, label: `T${i}` }))
    expect(() => parseManifest({ ...base, syncTargets: many })).toThrow('at most 5')
    expect(parseManifest({ ...base, syncTargets: many.slice(0, 5) }).syncTargets).toHaveLength(5)
    expect(() => parseManifest({ id: 'store', name: 'x', version: '1', api: 1, ui: 'ui.js', syncTargets: [target] })).toThrow('need a main script')
  })
})
