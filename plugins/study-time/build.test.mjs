import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { readManifest, stageArchive } from '../../src/main/pluginInstall'
import { buildStudyTime } from './build.mjs'

describe('the built plug-in', () => {
  let work
  let built
  beforeAll(async () => {
    work = mkdtempSync(join(tmpdir(), 'brainspace-study-time-build-'))
    built = await buildStudyTime({ target: join(work, 'study-time'), pack: true })
  }, 120_000)
  afterAll(() => rmSync(work, { recursive: true, force: true }))

  it('has a valid manifest, as a folder and as a .bsplugin file', () => {
    expect(readManifest(built.outDir)).toMatchObject({ id: 'study-time', main: 'main.mjs', ui: 'ui.js', styles: 'ui.css' })
    expect(stageArchive(readFileSync(built.file), join(work, 'staging')).manifest.id).toBe('study-time')
  })

  it('has a window module that takes React from the app and imports nothing else', () => {
    const ui = readFileSync(join(built.outDir, 'ui.js'), 'utf8')
    expect(ui).toMatch(/^var BrainSpacePlugin=/)
    expect(ui).toContain('window.__brainspaceHost.react')
    expect(ui).not.toMatch(/\brequire\(|(^|[;}\n])import[\s({"']|process\.env/)
    expect(readFileSync(join(built.outDir, 'ui.css'), 'utf8')).toContain('study-time_')
  })

  it('has a script that answers $hello and keeps the days it is given in the settings', async () => {
    const child = spawn(process.execPath, [join(built.outDir, 'main.mjs')], { stdio: ['pipe', 'pipe', 'inherit'] })
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
    const send = (message) => child.stdin.write(JSON.stringify(message) + '\n')
    const next = async () => JSON.parse((await lines.next()).value)
    try {
      send({ id: 1, op: 'call', name: '$hello', args: [] })
      expect((await next()).result.handlers).toEqual(expect.arrayContaining(['save', 'saveNote']))

      send({ id: 2, op: 'call', name: 'save', args: ['decks:1,2', 'Spanish', [{ day: '2026-12-01', count: 3, ms: 9000 }]] })
      const read = await next()
      expect(read.host).toBe('settings.all')
      send({ reply: read.id, result: {} })
      const write = await next()
      expect(write).toMatchObject({ host: 'settings.set', args: ['log', { 'decks:1,2': { label: 'Spanish', days: { '2026-12-01': [3, 9000] } } }] })
      send({ reply: write.id, result: null })
      expect(await next()).toMatchObject({ id: 2, result: { label: 'Spanish', days: { '2026-12-01': [3, 9000] } } })
    } finally {
      child.kill()
    }
  }, 30_000)
})
