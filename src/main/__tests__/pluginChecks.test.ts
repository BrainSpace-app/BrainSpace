import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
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
})
