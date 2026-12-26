import { createServer, request, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Permission } from '../../shared/plugins'
import { runPluginChecks } from '../pluginChecks'
import { PluginFetches } from '../pluginFetch'
import { hostHandler } from '../pluginHostApi'
import { PluginSettings } from '../pluginStore'
import { parseManifest, PluginProcess, type PluginProcessOptions } from '../plugins'
import { backendModule } from './pluginFixtures'

let dir: string
let processes: PluginProcess[]

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'brainspace-sandbox-'))
  processes = []
})
afterEach(() => {
  for (const p of processes) p.stop()
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
})

interface Script {
  api?: number
  permissions?: Permission[]
  extends?: string[]
  code: string
}

const write = ({ api = 2, permissions = [], extends: points = [], code }: Script) => {
  const folder = join(dir, 'demo')
  mkdirSync(folder, { recursive: true })
  const manifest = { id: 'demo', name: 'Demo', version: '1.0.0', api, main: 'main.mjs', permissions, extends: points }
  writeFileSync(join(folder, 'plugin.json'), JSON.stringify(manifest))
  writeFileSync(join(folder, 'main.mjs'), code)
  return { manifest: parseManifest(manifest), dir: folder }
}

const run = (script: Script, options: PluginProcessOptions = {}): PluginProcess => {
  const p = new PluginProcess(write(script), { timeoutMs: 10_000, ...options })
  processes.push(p)
  return p
}

const serving = (handlers: string, before = ''): string => `${backendModule()}\n${before}\nconst backend = serve({ ping: () => 'pong', ${handlers} })`

describe('a script in the sandbox', () => {
  it('answers a hook and passes the checks of the app', async () => {
    const script = { extends: ['study.outcome'], code: serving(`'study.outcome': (outcome) => ({ ...outcome, due: outcome.due + 60_000 })`) }
    const p = run(script)
    expect(await p.call('study.outcome', [{ due: 1, note: 'Grüße 👋 \ud800' }])).toEqual({ due: 60_001, note: 'Grüße 👋 \ud800' })
    expect(await runPluginChecks(write(script), { processMs: 10_000, scratchRoot: dir })).toMatchObject({ ok: true })
  })

  it('calls the app with its permissions only, several calls at once', async () => {
    const onHost = hostHandler('demo', {
      api: 2,
      permissions: ['cards.read'],
      handlers: () => ({ 'decks:list': () => ['Biology'], 'cards:add': () => 1 }),
      settings: new PluginSettings(join(dir, 'plugin-data'), null),
      mediaDir: dir,
      mcp: () => null,
      changed: vi.fn(),
      callPlugin: vi.fn()
    })
    const p = run(
      { permissions: ['cards.read'], code: serving(`decks: () => Promise.all([1, 2, 3].map(() => backend.host('invoke', 'decks:list'))), add: () => backend.host('invoke', 'cards:add', {})`) },
      { onHost }
    )
    expect(await p.call('decks')).toEqual([['Biology'], ['Biology'], ['Biology']])
    await expect(p.call('add')).rejects.toThrow('needs the permission “cards.write”')
  })

  it('has timers and a console, and tells the app events', async () => {
    const events: unknown[] = []
    const p = run(
      {
        code: serving(`wait: async () => {
          console.log('hello', { a: 1 }, new Error('shown'))
          clearTimeout(setTimeout(() => backend.emit('cleared'), 1))
          const value = await new Promise((done) => setTimeout(done, 30, 'waited'))
          backend.emit('done', value)
          return value
        }`)
      },
      { onEvent: (name, payload) => events.push([name, payload]) }
    )
    expect(await p.call('wait')).toBe('waited')
    expect(events).toEqual([['done', 'waited']])
  })

  it('reaches nothing of the computer', async () => {
    const p = run({
      code: serving(`
        names: () => ['fetch', 'require', 'Bun', 'Deno', 'global', 'module', 'WebSocket', 'XMLHttpRequest', 'WebAssembly', 'Worker', 'Buffer', 'navigator', 'std', 'os'].filter((name) => name in globalThis),
        process: () => [Object.keys(process), typeof process.env, typeof process.exit, typeof process.binding],
        escaped: () => {
          const functions = [setTimeout, clearTimeout, console.log, process.stdout.write, process.stdin.on, serve]
          return functions.map((f) => f.constructor('return typeof fetch + typeof require + typeof process.env + typeof globalThis.Bun')())
        },
        thrown: () => { try { process.stdout.write('half a line') } catch (e) { return e.constructor.constructor('return typeof process.env')() } }`)
    })
    expect(await p.call('names')).toEqual([])
    expect(await p.call('process')).toEqual([['stdin', 'stdout'], 'undefined', 'undefined', 'undefined'])
    expect(new Set((await p.call('escaped')) as string[])).toEqual(new Set(['undefinedundefinedundefinedundefined']))
    expect(await p.call('thrown')).toBe('undefined')
  })

  it.each(['node:fs', 'fs', 'node:child_process', 'bun', './other.mjs', 'https://example.com/x.js'])('refuses to import %s', async (name) => {
    const p = run({ code: serving(`load: () => import(${JSON.stringify(name)}).then(() => 'loaded')`) })
    writeFileSync(join(dir, 'demo', 'other.mjs'), 'export default 1')
    await expect(p.call('load')).rejects.toThrow(`cannot import “${name}”: it runs in a sandbox. It needs the permission “files”, “network” or “programs”`)
    expect(await p.call('ping')).toBe('pong')

    const atStart = run({ code: `import * as x from ${JSON.stringify(name)}\n${serving('')}` })
    await expect(atStart.call('ping')).rejects.toThrow(`cannot import “${name}”`)
  })

  it('says what is wrong with a script that does not load', async () => {
    await expect(run({ code: 'const = 1' }).call('ping')).rejects.toThrow(/Demo ended \(code 1\): SyntaxError: .*main\.mjs:1/)
    await expect(run({ code: `${serving('')}\nthrow new TypeError('broken at start')` }).call('ping')).rejects.toThrow('TypeError: broken at start')
    await expect(run({ code: `${serving('')}\nawait null\nthrow new TypeError('broken later')` }).call('ping')).rejects.toThrow('TypeError: broken later')
  })
})

describe('a script in the sandbox that names a host', () => {
  const ASK = `ask: async (url, text) => {
    const body = unescape(encodeURIComponent(text))
    const { id, status } = await backend.host('fetch.open', { url, method: 'POST', headers: { 'content-type': 'text/plain' }, body })
    let bytes = ''
    for (let part; (part = await backend.host('fetch.read', id)) !== null; ) {
      bytes += part
      backend.emit('part', bytes.length)
    }
    return { status, text: decodeURIComponent(escape(bytes)) }
  }`
  const script = (more = ''): Script => ({ permissions: ['net:api.example.com'], code: serving(`${ASK}${more}`) })
  const waiting: ServerResponse[] = []
  const server = createServer((incoming, response) => {
    incoming.pipe(response, { end: false })
    waiting.push(response)
  })

  beforeEach(async () => {
    waiting.length = 0
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  })
  afterEach(async () => {
    server.closeAllConnections()
    await new Promise((done) => server.close(done))
  })

  const connected = (more = '') => {
    const events: unknown[] = []
    const fetches = new PluginFetches(
      ['net:api.example.com'],
      (url, { method, headers, body, signal }) =>
        new Promise((resolve, reject) => {
          request({ host: '127.0.0.1', port: (server.address() as AddressInfo).port, path: url.pathname, method, headers, signal }).on('error', reject).on('response', resolve).end(body ?? undefined)
        })
    )
    const onHost = hostHandler('demo', { api: 2, permissions: [], handlers: () => ({}), settings: new PluginSettings(join(dir, 'plugin-data'), null), mediaDir: dir, mcp: () => null, changed: vi.fn(), callPlugin: vi.fn(), fetches })
    return { events, p: run(script(more), { onHost, onEvent: (name, payload) => events.push([name, payload]), onGone: () => fetches.stop() }) }
  }

  it('sends text to it and reads the answer in parts while the server is still sending', async () => {
    const { p, events } = connected()
    const answer = p.call('ask', ['https://api.example.com/', 'Grüße 👋'])
    await vi.waitFor(() => expect(events).toHaveLength(1))
    waiting[0].end(' Ende')
    expect(await answer).toEqual({ status: 200, text: 'Grüße 👋 Ende' })
    expect(events.length).toBeGreaterThan(1)
    await expect(p.call('ask', ['https://other.example.com/', ''])).rejects.toThrow('needs the permission “net:other.example.com”')
  })

  it.each<[string, (p: PluginProcess) => void]>([
    ['is stopped', (p) => p.stop()],
    ['crashes', (p) => void p.call('crash').catch(() => {})]
  ])('loses its connection when it %s', async (_what, end) => {
    const { p, events } = connected(`, crash: () => { setTimeout(() => { throw new Error('boom') }, 1) }`)
    const answer = expect(p.call('ask', ['https://api.example.com/', 'one'])).rejects.toThrow('Demo')
    await vi.waitFor(() => expect(events).toHaveLength(1))
    const closed = new Promise((done) => waiting[0].on('close', done))
    end(p)
    await closed
    await answer
  })

  it('starts no request that is still on its way when the script is stopped', async () => {
    const onHost = vi.fn()
    const lines = [{ event: 'now' }, { id: 1, host: 'fetch.open', args: [] }].map((line) => `${JSON.stringify(line)}\n`).join('')
    const p = run({ code: serving(`both: () => process.stdout.write(${JSON.stringify(lines)})`) }, { onHost, onEvent: () => p.stop() })
    await expect(p.call('both')).rejects.toThrow('was stopped')
    await new Promise((done) => setTimeout(done, 50))
    expect(onHost).not.toHaveBeenCalled()
  })

  it('reaches nothing while the plug-in is being checked', async () => {
    const asking = { ...script(`, 'study.outcome': () => backend.host('fetch.open', { url: 'https://api.example.com/' })`), extends: ['study.outcome'] }
    const check = await runPluginChecks(write(asking), { processMs: 10_000, scratchRoot: dir })
    expect(check.error).toContain('cannot connect to the internet while BrainSpace checks it')
  })
})

describe('the limits of the sandbox', () => {
  const TOO_LONG = 'worked for more than 2 seconds without a pause'
  const TOO_MUCH = 'used more than 64 MB of memory'

  const recovers = async (p: PluginProcess, call: Promise<unknown>, message: string | RegExp): Promise<void> => {
    const started = Date.now()
    await expect(call).rejects.toThrow(message)
    expect(Date.now() - started).toBeLessThan(6000)
    expect(await p.call('ping')).toBe('pong')
  }

  it('ends a script that never finishes loading', async () => {
    await expect(run({ code: `${serving('')}\nfor (;;);` }).call('ping')).rejects.toThrow(TOO_LONG)
  })

  it.each([
    ['in a handler', 'bad: () => { for (;;); }'],
    ['after an await', 'bad: async () => { await backend.host("wait"); for (;;); }'],
    ['in a timer', 'bad: () => new Promise(() => setTimeout(() => { for (;;); }, 1))'],
    ['in promises that never end', 'bad: async () => { for (;;) await null }'],
    ['that catches everything', 'bad: () => { for (;;) { try { for (;;); } catch {} } }'],
    ['inside a built-in function', 'bad: () => Array.prototype.indexOf.call({ length: 2 ** 53 - 1 }, 1)']
  ])('ends an endless loop %s, and starts again', async (_where, handler) => {
    const p = run({ code: serving(handler) }, { onHost: () => null })
    await recovers(p, p.call('bad'), TOO_LONG)
  })

  it.each([
    ['objects', 'const kept = []; for (let i = 0; ; i++) kept.push({ i, text: "abc" + i })'],
    ['strings', 'const kept = []; for (let i = 0; ; i++) kept.push("x".repeat(100_000) + i)'],
    ['typed arrays', 'const kept = []; for (;;) kept.push(new Uint8Array(1 << 20))'],
    ['one huge array', 'new Uint8Array(1 << 30)'],
    ['a script that catches the error and tries again', 'const kept = []; for (;;) { try { kept.push(new Uint8Array(1 << 20)) } catch {} }']
  ])('ends a script that fills the memory with %s, and starts again', async (_what, code) => {
    const p = run({ code: serving(`bad: () => { ${code} }`) })
    await recovers(p, p.call('bad'), TOO_MUCH)
  })

  it('ends a script that is sent more than fits into its memory', async () => {
    const p = run({ code: serving('size: (text) => text.length') })
    expect(await p.call('size', ['x'.repeat(5_000_000)])).toBe(5_000_000)
    await recovers(p, p.call('size', ['x'.repeat(70_000_000)]), TOO_MUCH)
  })

  it('stops endless recursion', async () => {
    const p = run({ code: serving('bad: () => { const f = () => f() + 1; return f() }, deep: (n) => { const f = (i) => (i ? f(i - 1) + 1 : 0); return f(n) }') })
    await recovers(p, p.call('bad'), 'stack overflow')
    expect(await p.call('deep', [500])).toBe(500)
  })

  it('ends a script that sends the app too much', async () => {
    let events = 0
    const p = run(
      { code: serving(`big: () => 'x'.repeat(17_000_000), many: () => { for (;;) backend.emit('more') }`) },
      { onEvent: () => events++ }
    )
    const message = 'sent the app more than 16 MB or 10,000 messages within a second'
    await recovers(p, p.call('big'), message)
    await recovers(p, p.call('many'), message)
    expect(events).toBeLessThanOrEqual(10_000)
  })

  it('refuses parts of a line, and drops what is too much for the console', async () => {
    const p = run({
      code: serving(`part: () => process.stdout.write('no end'), logs: () => { for (let i = 0; i < 20_000; i++) console.log('x'.repeat(1000)); return 'logged' }`)
    })
    await expect(p.call('part')).rejects.toThrow('only whole lines')
    expect(await p.call('logs')).toBe('logged')
  })

  it('refuses timers without end', async () => {
    const p = run({ code: serving('bad: () => { for (;;) setTimeout(() => {}, 60_000) }') })
    await expect(p.call('bad')).rejects.toThrow('at most 1,000 timers')
    expect(await p.call('ping')).toBe('pong')
  })
})

describe('the process of the sandbox', () => {
  it('runs outside the plug-in’s folder and gets no more of the environment than it needs', async () => {
    const sandbox = join(dir, 'sandbox.mjs')
    writeFileSync(sandbox, `${backendModule()}\nserve({ seen: () => ({ cwd: process.cwd(), script: process.argv[2], env: Object.keys(process.env) }) })`)
    const p = run({ code: '' }, { sandbox, env: { BRAINSPACE_PLUGIN_ID: 'demo' } })
    const seen = (await p.call('seen')) as { cwd: string; script: string; env: string[] }
    expect(realpathSync(seen.cwd)).toBe(realpathSync(dir))
    expect(seen.script).toBe(join(dir, 'demo', 'main.mjs'))
    expect(seen.env.filter((name) => /^(PATH|HOME|USERPROFILE|BRAINSPACE_.*)$/i.test(name))).toEqual([])
  })
})

describe('which scripts run in the sandbox', () => {
  const code = `import { readFileSync } from 'node:fs'\n${serving('read: () => [typeof readFileSync, process.env.BRAINSPACE_PLUGIN_ID]')}`

  it.each<[string, Script]>([
    ['an api 1 script', { api: 1, code }],
    ['a script with the permission programs', { permissions: ['programs'], code }],
    ['a script with the permission files', { permissions: ['files'], code }],
    ['a script with the permission network', { permissions: ['cards.read', 'network'], code }]
  ])('leaves %s an ordinary program', async (_what, script) => {
    expect(await run(script, { env: { BRAINSPACE_PLUGIN_ID: 'demo' } }).call('read')).toEqual(['function', 'demo'])
  })
})
