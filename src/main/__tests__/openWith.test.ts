import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { appName, appsFor, isApp, openWith, type Run } from '../openWith'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'brainspace-apps-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

it('names an app by its file without the extension', () => {
  expect(appName('/Users/me/Applications/Visual Studio Code.app')).toBe('Visual Studio Code')
  expect(appName('C:\\Program Files\\Notepad++\\notepad++.exe'.replace(/\\/g, '/'))).toBe('notepad++')
  expect(appName('/usr/bin/gedit')).toBe('gedit')
})

describe('appsFor', () => {
  it('asks macOS for the apps, the default first, each once', async () => {
    const runner = vi.fn<Run>(() => Promise.resolve(JSON.stringify(['/Applications/Xcode.app', '/Applications/Xcode.app', '/System/Applications/TextEdit.app'])))
    expect(await appsFor('/notes/a.h', 'darwin', runner)).toEqual([
      { path: '/Applications/Xcode.app', name: 'Xcode' },
      { path: '/System/Applications/TextEdit.app', name: 'TextEdit' }
    ])
    const [command, args] = runner.mock.calls[0]
    expect(command).toBe('osascript')
    expect(args.at(-1)).toBe('/notes/a.h')
  })

  it('knows none off the Mac, where an app is chosen', async () => {
    const runner = vi.fn<Run>()
    expect(await appsFor('/notes/a.h', 'win32', runner)).toEqual([])
    expect(runner).not.toHaveBeenCalled()
  })
})

describe('openWith', () => {
  it('opens through open -a on the Mac, with the file as its own argument', async () => {
    const app = join(dir, 'Code Editor.app')
    mkdirSync(app)
    const runner = vi.fn<Run>(() => Promise.resolve(''))
    await openWith('/notes/a file; rm -rf.h', app, 'darwin', runner)
    expect(runner).toHaveBeenCalledWith('open', ['-a', app, '/notes/a file; rm -rf.h'])
  })

  it('refuses what is not an app', async () => {
    const runner = vi.fn<Run>()
    await expect(openWith('/notes/a.h', join(dir, 'Gone.app'), 'darwin', runner)).rejects.toThrow('Gone is not there any more')
    writeFileSync(join(dir, 'tool.app'), '')
    expect(isApp(join(dir, 'tool.app'), 'darwin')).toBe(false)
    expect(isApp(join(dir, 'tool.app'), 'linux')).toBe(true)
    expect(runner).not.toHaveBeenCalled()
  })
})
