import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runPluginChecks } from '../pluginChecks'
import { readManifest } from '../pluginInstall'
import { copyFixture } from './pluginFixtures'

const settingsMade = vi.hoisted(() => ({ keychains: [] as unknown[] }))

vi.mock('../pluginStore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../pluginStore')>()
  class RecordingSettings extends actual.PluginSettings {
    constructor(...args: ConstructorParameters<typeof actual.PluginSettings>) {
      super(...args)
      settingsMade.keychains.push(args[1] ?? null)
    }
  }
  return { ...actual, PluginSettings: RecordingSettings }
})

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'brainspace-checks-test-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const check = (name: string, options = {}) => {
  const folder = copyFixture(name, join(dir, 'plugins'))
  return runPluginChecks({ manifest: readManifest(folder), dir: folder }, { processMs: 3000, coreMs: 20_000, hookMs: 1000, scratchRoot: dir, ...options })
}

const checkWithPoints = (name: string, points: string[]) => {
  const folder = copyFixture(name, join(dir, 'plugins'))
  const file = join(folder, 'plugin.json')
  writeFileSync(file, JSON.stringify({ ...(JSON.parse(readFileSync(file, 'utf8')) as object), extends: points }))
  return runPluginChecks({ manifest: readManifest(folder), dir: folder }, { processMs: 3000, coreMs: 20_000, hookMs: 1000, scratchRoot: dir })
}

describe('runPluginChecks', () => {
  it('passes a working plug-in on every step', async () => {
    const result = await check('fake-hooks')
    expect(result).toMatchObject({ ok: true })
    expect(result.steps.map((s) => [s.name, s.ok])).toEqual([['manifest', true], ['process', true], ['core', true]])
    expect(result.error).toBeUndefined()
  })

  it('keeps the settings of the scratch run out of the keychain', async () => {
    settingsMade.keychains.length = 0
    await check('fake-hooks')
    expect(settingsMade.keychains).toEqual([null])
  })

  it('leaves no scratch folder behind', async () => {
    await check('fake-hooks')
    expect(readdirSync(dir).filter((f) => f.startsWith('brainspace-check-'))).toEqual([])
  })

  it('passes a plug-in with only a window module without starting anything', async () => {
    expect((await check('ui-only')).ok).toBe(true)
  })

  it('fails a plug-in whose script crashes at start, saying what it wrote', async () => {
    const result = await check('crash-at-start')
    expect(result.ok).toBe(false)
    expect(result.steps.find((s) => s.name === 'process')?.error).toMatch(/did not start properly.*ended \(code 3\).*boom/)
    expect(result.steps.some((s) => s.name === 'core')).toBe(false)
  })

  it('fails a plug-in that never answers', async () => {
    const result = await check('never-answers', { processMs: 400 })
    expect(result.error).toMatch(/did not answer in time/)
  })

  it('fails a plug-in that lacks the handler of a point it extends', async () => {
    expect((await check('missing-handler')).error).toMatch(/hooks into study\.outcome but does not answer it/)
  })

  it('fails a plug-in whose study hook throws, naming studying', async () => {
    expect((await check('throws-in-study')).error).toMatch(/^Studying broke: .*exploded/)
  })

  it('fails a plug-in that answers the scheduler with nonsense', async () => {
    expect((await check('garbage-outcome')).error).toMatch(/^Studying broke: .*study\.outcome.*cannot use/)
  })

  it('passes a plug-in that changes ratings, sets intervals and suspends cards', async () => {
    expect((await check('rating-filter')).ok).toBe(true)
  })

  it('fails a plug-in that answers study.rating with a rating that does not exist', async () => {
    expect((await check('garbage-rating')).error).toMatch(/^Studying broke: .*Garbage rating \(study\.rating\): it answered with something the app cannot use/)
  })

  it('fails a plug-in that declares study.rating without a handler', async () => {
    expect((await checkWithPoints('missing-handler', ['study.rating'])).error).toMatch(/hooks into study\.rating but does not answer it/)
  })

  it('fails a plug-in whose hook never returns, within the time given', async () => {
    const started = Date.now()
    const result = await check('hangs-in-study', { hookMs: 300 })
    expect(result.error).toMatch(/^Studying broke: .*did not answer in time/)
    expect(Date.now() - started).toBeLessThan(10_000)
  })

  it('fails a plug-in whose export format makes no file', async () => {
    expect((await check('breaks-export')).error).toMatch(/^Exporting as X broke/)
  })

  it('fails a plug-in whose manifest names a script that is not there', async () => {
    const folder = copyFixture('fake-hooks', join(dir, 'plugins'))
    const manifest = readManifest(folder)
    rmSync(join(folder, 'main.mjs'))
    const result = await runPluginChecks({ manifest, dir: folder }, { scratchRoot: dir })
    expect(result.error).toMatch(/files are not valid.*main script/)
  })

  describe('events', () => {
    it('passes a plug-in that takes in every event', async () => {
      expect((await check('fake-events')).ok).toBe(true)
    })

    it('fails a plug-in that declares an event point without a handler', async () => {
      expect((await check('missing-event-handler')).error).toMatch(/hooks into cards\.changed but does not answer it/)
    })

    it.each(['cards.changed', 'decks.changed', 'app.ready', 'deck.opened', 'folder.opened', 'study.ended'])('fails a plug-in whose %s handler throws, naming the point', async (point) => {
      const result = await checkWithPoints('throws-on-event', [point])
      expect(result.ok).toBe(false)
      expect(result.error).toMatch(new RegExp(`^Telling it about ${point.replace('.', '\\.')} broke: .*cannot take this in`))
    })
  })

  describe('plug-ins that need each other', () => {
    it('checks a plug-in that requires another alone, without the one it requires', async () => {
      const result = await check('adapter')
      expect(result).toMatchObject({ ok: true })
      expect(result.steps.map((s) => [s.name, s.ok])).toEqual([['manifest', true], ['process', true], ['core', true]])
    })

    it('refuses a call to another plug-in while it is being checked', async () => {
      const result = await check('calls-on-ready')
      expect(result.ok).toBe(false)
      expect(result.error).toMatch(/^Telling it about app\.ready broke: .*not available while the plug-in is being checked/)
    })

    it('passes a plug-in whose exports its script answers', async () => {
      expect((await check('base-provider')).ok).toBe(true)
    })

    it('fails a plug-in that exports a handler its script does not answer', async () => {
      const folder = copyFixture('base-provider', join(dir, 'plugins'))
      const file = join(folder, 'plugin.json')
      writeFileSync(file, JSON.stringify({ ...(JSON.parse(readFileSync(file, 'utf8')) as object), exports: ['listProviders', 'gone'] }))
      const result = await runPluginChecks({ manifest: readManifest(folder), dir: folder }, { processMs: 3000, scratchRoot: dir })
      expect(result.error).toMatch(/exports gone but does not answer it/)
    })
  })
})

describe('sync targets', () => {
  it('needs a handler for sync.target and passes one that answers it', async () => {
    expect((await checkWithPoints('fake-hooks', ['sync.target'])).error).toMatch(/hooks into sync\.target but does not answer it/)
    expect((await check('fake-sync-target')).ok).toBe(true)
  })
})
