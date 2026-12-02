import { spawn } from 'node:child_process'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, extname, join } from 'node:path'
import type { AppInfo } from '../shared/api'
import { systemIcons } from './fileIcons'
import { runProgram, type Run } from './runProgram'

/** An app's icon in the Open with menu is 16 points, drawn for a Retina screen. */
const APP_ICON_PIXELS = 32

// Finder's "Open With" list: the default app first, then every app that says it opens such a file or folder
// (URLsForApplicationsToOpenURL needs macOS 12). JavaScript for Automation reaches AppKit without a helper to build.
const MAC_APPS = `ObjC.import('AppKit')
function run(argv) {
  const url = $.NSURL.fileURLWithPath(argv[0])
  const ws = $.NSWorkspace.sharedWorkspace
  const found = []
  const first = ws.URLForApplicationToOpenURL(url)
  if (!first.isNil()) found.push(first.path.js)
  const all = ws.URLsForApplicationsToOpenURL(url)
  for (let i = 0; i < all.count; i++) found.push(all.objectAtIndex(i).path.js)
  return JSON.stringify(found)
}`

/** Where Linux keeps the launchers (.desktop files) of its apps, also those from Flatpak and Snap. */
export function desktopDirs(env: NodeJS.ProcessEnv = process.env, home: string = homedir()): string[] {
  const data = env.XDG_DATA_HOME || join(home, '.local', 'share')
  const system = (env.XDG_DATA_DIRS || '/usr/local/share:/usr/share').split(':').filter(Boolean)
  return [
    ...new Set([
      join(data, 'applications'),
      ...system.map((dir) => join(dir, 'applications')),
      join(data, 'flatpak', 'exports', 'share', 'applications'),
      '/var/lib/flatpak/exports/share/applications',
      '/var/lib/snapd/desktop/applications'
    ])
  ]
}

/** The launcher's own name ("Name=Document Viewer"), null when it is hidden or has none. */
export function launcherName(file: string): string | null {
  const entry = readFileSync(file, 'utf8').split(/\r?\n\[/)[0]
  if (/^NoDisplay=true$/m.test(entry) || /^Hidden=true$/m.test(entry)) return null
  return /^Name=(.+)$/m.exec(entry)?.[1].trim() ?? null
}

/**
 * The apps Linux offers for a file or folder, its default first: its type from `gio info`, the apps of the type
 * from `gio mime`, each found as a .desktop file in the launchers' folders.
 */
async function linuxApps(file: string, runner: Run, dirs: readonly string[]): Promise<AppInfo[]> {
  const type = /standard::content-type: (\S+)/.exec(await runner('gio', ['info', '-a', 'standard::content-type', file]))?.[1]
  if (!type) return []
  const listing = await runner('gio', ['mime', type])
  const ids = [
    /Default application for .*?: (\S+\.desktop)/.exec(listing)?.[1],
    ...[...listing.matchAll(/^[ \t]+(\S+\.desktop)\s*$/gm)].map((m) => m[1])
  ].filter((id): id is string => id !== undefined)
  const apps: AppInfo[] = []
  for (const id of new Set(ids)) {
    const path = dirs.map((dir) => join(dir, id)).find((candidate) => existsSync(candidate))
    const name = path ? launcherName(path) : null
    if (path && name) apps.push({ path, name })
  }
  return apps
}

/** "Visual Studio Code" for its .app, "code" for code.exe or /usr/bin/code; a .desktop launcher is named by its file. */
export const appName = (path: string): string => basename(path, extname(path))

/** What an app is called in the menu: a launcher's own name, else its file's. */
export const displayName = (path: string): string => (path.endsWith('.desktop') ? (launcherName(path) ?? appName(path)) : appName(path))

/** The apps the system offers for a file or folder, its default first. macOS and Linux say; on Windows the user picks one. */
export async function appsFor(
  file: string,
  platform: NodeJS.Platform = process.platform,
  runner: Run = runProgram,
  dirs: readonly string[] = desktopDirs()
): Promise<AppInfo[]> {
  if (platform === 'linux') return linuxApps(file, runner, dirs).catch((): AppInfo[] => [])
  if (platform !== 'darwin') return []
  const found = JSON.parse(await runner('osascript', ['-l', 'JavaScript', '-e', MAC_APPS, file])) as unknown
  if (!Array.isArray(found)) return []
  const paths = [...new Set(found.filter((p): p is string => typeof p === 'string'))]
  // the menu shows each app's icon, as Finder's does; without them it still lists the apps
  const icons = await systemIcons(paths, APP_ICON_PIXELS, platform, runner).catch((): Record<string, string> => ({}))
  return paths.map((path) => ({ path, name: appName(path), ...(icons[path] && { icon: icons[path] }) }))
}

/** Whether `app` is something that can open files here: an .app bundle on the Mac, a program elsewhere. */
export function isApp(app: string, platform: NodeJS.Platform = process.platform): boolean {
  if (!existsSync(app)) return false
  return platform === 'darwin' ? app.endsWith('.app') && statSync(app).isDirectory() : statSync(app).isFile()
}

/** Opens a file or folder with an app: through `open -a` on the Mac, elsewhere by starting the program with it. */
export async function openWith(file: string, app: string, platform: NodeJS.Platform = process.platform, runner: Run = runProgram): Promise<void> {
  if (!isApp(app, platform)) throw new Error(`${appName(app)} is not there any more`)
  if (platform === 'darwin') {
    await runner('open', ['-a', app, file])
    return
  }
  // a launcher (also of a Flatpak, Snap or AppImage app) is started by the system, which knows how
  if (platform === 'linux' && app.endsWith('.desktop')) {
    await runner('gio', ['launch', app, file])
    return
  }
  await new Promise<void>((resolve, reject) => {
    const child = spawn(app, [file], { detached: true, stdio: 'ignore' })
    child.once('error', reject)
    child.once('spawn', () => {
      child.unref()
      resolve()
    })
  })
}
