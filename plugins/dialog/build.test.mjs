import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { readManifest, stageArchive } from '../../src/main/pluginInstall'
import { buildDialog } from './build.mjs'

describe('the built plug-in', () => {
  let work
  let built
  beforeAll(async () => {
    work = mkdtempSync(join(tmpdir(), 'brainspace-dialog-build-'))
    built = await buildDialog({ target: join(work, 'dialog'), pack: true })
  }, 120_000)
  afterAll(() => rmSync(work, { recursive: true, force: true }))

  it('has a valid manifest, as a folder and as a .bsplugin file', () => {
    expect(readManifest(built.outDir)).toMatchObject({ id: 'dialog', main: 'main.mjs', ui: 'ui.js', styles: 'ui.css' })
    const staged = stageArchive(readFileSync(built.file), join(work, 'staging'))
    expect(staged.manifest.id).toBe('dialog')
    expect(existsSync(join(staged.dir, 'main.mjs'))).toBe(true)
  })

  it('has a window module that takes React from the app and imports nothing else', () => {
    const ui = readFileSync(join(built.outDir, 'ui.js'), 'utf8')
    expect(ui).toMatch(/^var BrainSpacePlugin=/)
    expect(ui).toContain('window.__brainspaceHost.react')
    expect(ui).toContain('window.__brainspaceHost.jsxRuntime')
    expect(ui).not.toMatch(/\brequire\(|(^|[;}\n])import[\s({"']|process\.env/)
    expect(readFileSync(join(built.outDir, 'ui.css'), 'utf8')).toContain('dialog_')
  })

  it('has a script that answers $hello and asks the app for its settings', async () => {
    const child = spawn(process.execPath, [join(built.outDir, 'main.mjs')], { stdio: ['pipe', 'pipe', 'inherit'] })
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
    const send = (message) => child.stdin.write(JSON.stringify(message) + '\n')
    const next = async () => JSON.parse((await lines.next()).value)
    try {
      send({ id: 1, op: 'call', name: '$hello', args: [] })
      const hello = await next()
      expect(hello.result.handlers).toEqual(expect.arrayContaining(['status', 'configure', 'setKey', 'question', 'deckLanguage', 'setDeckLanguage', 'grade', 'listen', 'stopListening', 'voice', 'say', 'stopSaying']))

      const speechAvailable = process.platform === 'darwin' && existsSync(join(built.outDir, 'native', 'speech', 'brainspace-speech'))
      send({ id: 2, op: 'call', name: 'status', args: [] })
      let answer = await next()
      while (answer.host) {
        expect(answer.host).toBe('settings.all')
        send({ reply: answer.id, result: { _openaiKey: 'sk-abcd1234' } })
        answer = await next()
      }
      expect(answer).toMatchObject({ id: 2, result: { hasKey: true, keyEnd: '1234', speechAvailable } })
    } finally {
      child.kill()
    }
  }, 30_000)
})
