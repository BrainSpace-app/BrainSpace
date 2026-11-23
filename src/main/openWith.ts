import { execFile, spawn } from 'node:child_process'
import { existsSync, statSync } from 'node:fs'
import { basename, extname } from 'node:path'
import type { AppInfo } from '../shared/api'

/** Runs a program and gives back what it printed; throws with what it said on failure. */
export type Run = (command: string, args: string[]) => Promise<string>

const run: Run = (command, args) =>
  new Promise((resolve, reject) =>
    execFile(command, args, { timeout: 10_000 }, (error, stdout, stderr) => (error ? reject(new Error(stderr.trim() || error.message)) : resolve(stdout)))
  )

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

/** "Visual Studio Code" for its .app, "code" for code.exe or /usr/bin/code. */
export const appName = (path: string): string => basename(path, extname(path))

/** The apps the system offers for a file or folder, its default first. Only macOS says; elsewhere the user picks one. */
export async function appsFor(file: string, platform: NodeJS.Platform = process.platform, runner: Run = run): Promise<AppInfo[]> {
  if (platform !== 'darwin') return []
  const paths = JSON.parse(await runner('osascript', ['-l', 'JavaScript', '-e', MAC_APPS, file])) as unknown
  if (!Array.isArray(paths)) return []
  return [...new Set(paths.filter((p): p is string => typeof p === 'string'))].map((path) => ({ path, name: appName(path) }))
}

/** Whether `app` is something that can open files here: an .app bundle on the Mac, a program elsewhere. */
export function isApp(app: string, platform: NodeJS.Platform = process.platform): boolean {
  if (!existsSync(app)) return false
  return platform === 'darwin' ? app.endsWith('.app') && statSync(app).isDirectory() : statSync(app).isFile()
}

/** Opens a file or folder with an app: through `open -a` on the Mac, elsewhere by starting the program with it. */
export async function openWith(file: string, app: string, platform: NodeJS.Platform = process.platform, runner: Run = run): Promise<void> {
  if (!isApp(app, platform)) throw new Error(`${appName(app)} is not there any more`)
  if (platform === 'darwin') {
    await runner('open', ['-a', app, file])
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
