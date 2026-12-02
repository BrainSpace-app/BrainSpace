import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { systemIcons } from '../fileIcons'
import { appName, appsFor, desktopDirs, isApp, openWith } from '../openWith'
import type { Run } from '../runProgram'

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
  it('asks macOS for the apps, the default first, each once, with their icons', async () => {
    const runner = vi.fn<Run>((_command, args) =>
      Promise.resolve(
        args.includes('/notes/a.h')
          ? JSON.stringify(['/Applications/Xcode.app', '/Applications/Xcode.app', '/System/Applications/TextEdit.app'])
          : JSON.stringify({ '/Applications/Xcode.app': 'iVBORw0' })
      )
    )
    expect(await appsFor('/notes/a.h', 'darwin', runner)).toEqual([
      { path: '/Applications/Xcode.app', name: 'Xcode', icon: 'data:image/png;base64,iVBORw0' },
      { path: '/System/Applications/TextEdit.app', name: 'TextEdit' }
    ])
    const [command, args] = runner.mock.calls[0]
    expect(command).toBe('osascript')
    expect(args.at(-1)).toBe('/notes/a.h')
  })

  it('lists the apps without icons when they cannot be drawn', async () => {
    let calls = 0
    const runner = vi.fn<Run>(() => (calls++ === 0 ? Promise.resolve(JSON.stringify(['/Applications/Xcode.app'])) : Promise.reject(new Error('no AppKit'))))
    expect(await appsFor('/notes/a.h', 'darwin', runner)).toEqual([{ path: '/Applications/Xcode.app', name: 'Xcode' }])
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

describe('systemIcons', () => {
  it('draws the icons of many files in one go, at the size asked for, as data URLs', async () => {
    const runner = vi.fn<Run>(() => Promise.resolve(JSON.stringify({ '/notes/a.pdf': 'iVBORw0', '/notes/b.h': '' })))
    expect(await systemIcons(['/notes/a.pdf', '/notes/b.h'], 64, 'darwin', runner)).toEqual({ '/notes/a.pdf': 'data:image/png;base64,iVBORw0' })
    expect(runner.mock.calls[0][1].slice(-3)).toEqual(['64', '/notes/a.pdf', '/notes/b.h'])
  })

  it('draws none off the Mac, nor for no files', async () => {
    const runner = vi.fn<Run>()
    expect(await systemIcons(['/notes/a.pdf'], 64, 'linux', runner)).toEqual({})
    expect(await systemIcons([], 64, 'darwin', runner)).toEqual({})
    expect(runner).not.toHaveBeenCalled()
  })
})

describe('on Linux', () => {
  const launcher = (name: string, extra = ''): string => `[Desktop Entry]\nName=${name}\nExec=${name.toLowerCase()} %f\n${extra}\n[Desktop Action new]\nName=Other\n`

  it('lists the apps of the file type, the default first, by their launchers', async () => {
    const apps = join(dir, 'applications')
    mkdirSync(apps)
    writeFileSync(join(apps, 'org.gnome.Evince.desktop'), launcher('Document Viewer'))
    writeFileSync(join(apps, 'firefox.desktop'), launcher('Firefox'))
    writeFileSync(join(apps, 'hidden.desktop'), launcher('Hidden', 'NoDisplay=true'))
    const runner = vi.fn<Run>((_command, args) =>
      Promise.resolve(
        args[0] === 'info'
          ? '  standard::content-type: application/pdf\n'
          : 'Registered applications:\n\tfirefox.desktop\n\torg.gnome.Evince.desktop\n\thidden.desktop\n\tgone.desktop\nDefault application for “application/pdf”: org.gnome.Evince.desktop\n'
      )
    )
    expect(await appsFor('/notes/a.pdf', 'linux', runner, [apps])).toEqual([
      { path: join(apps, 'org.gnome.Evince.desktop'), name: 'Document Viewer' },
      { path: join(apps, 'firefox.desktop'), name: 'Firefox' }
    ])
    expect(runner.mock.calls[0]).toEqual(['gio', ['info', '-a', 'standard::content-type', '/notes/a.pdf']])
    expect(runner.mock.calls[1]).toEqual(['gio', ['mime', 'application/pdf']])
  })

  it('lists none when the system cannot say', async () => {
    expect(await appsFor('/notes/a.pdf', 'linux', () => Promise.reject(new Error('no gio')), [])).toEqual([])
  })

  it('looks in the launchers of Flatpak and Snap too', () => {
    const dirs = desktopDirs({ XDG_DATA_HOME: '/home/me/data', XDG_DATA_DIRS: '/usr/share' }, '/home/me')
    expect(dirs).toEqual([
      join('/home/me/data', 'applications'),
      join('/usr/share', 'applications'),
      join('/home/me/data', 'flatpak', 'exports', 'share', 'applications'),
      '/var/lib/flatpak/exports/share/applications',
      '/var/lib/snapd/desktop/applications'
    ])
  })

  it('starts a launcher through gio, which knows how', async () => {
    const launcherFile = join(dir, 'viewer.desktop')
    writeFileSync(launcherFile, launcher('Viewer'))
    const runner = vi.fn<Run>(() => Promise.resolve(''))
    await openWith('/notes/a b.pdf', launcherFile, 'linux', runner)
    expect(runner).toHaveBeenCalledWith('gio', ['launch', launcherFile, '/notes/a b.pdf'])
  })
})
