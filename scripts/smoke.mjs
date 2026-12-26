#!/usr/bin/env node
// Starts the packaged app in its start-check mode (BRAINSPACE_SMOKE_TEST=1, see src/main/smoke.ts) with a data folder
// that holds one tiny plug-in with a window module (scripts/fixtures/smoke-plugin, which the window must load under
// its content security policy) and waits for it to quit. Exit code 0 if the app reported success, otherwise 1 (2 on wrong usage).
//
//   node scripts/smoke.mjs <app> [--timeout <seconds>]
//
// <app> is a package (.deb, .zip, .tar.zst: unpacked into a temp folder first; .AppImage: run as it is), an app
// folder or .app bundle, or Electrobun's launcher itself. Not the stable build in out/app/: that launcher only
// installs the app into the user's folders and quits. On Linux the app runs under xvfb-run when it is installed,
// otherwise on $DISPLAY.
//
// Success needs both exit code 0 and the app's smoke-result.json saying ok: the app runs in a worker of
// Electrobun's launcher, which quits with 0 even when that worker died while loading.
import { spawn, spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { unpackPackage } from './lib/archive.mjs'

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { timeout: { type: 'string', default: '120' } }
})
if (positionals.length !== 1) {
  console.error('usage: smoke.mjs <package, app folder or launcher> [--timeout <seconds>]')
  process.exit(2)
}
const timeoutMs = Number(values.timeout) * 1000
const target = resolve(positionals[0])
if (!existsSync(target)) {
  console.error(`not found: ${target}`)
  process.exit(2)
}

const temps = []
const tempDir = (prefix) => {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  temps.push(dir)
  return dir
}
const cleanup = () => temps.forEach((dir) => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }))
const LAUNCHER = process.platform === 'win32' ? 'launcher.exe' : 'launcher'

/** Electrobun's launcher in an app folder: bin/launcher, Contents/MacOS/launcher, one or two levels down. */
function findLauncher(dir, depth = 0) {
  for (const sub of [['bin'], ['Contents', 'MacOS']]) {
    const path = join(dir, ...sub, LAUNCHER)
    if (existsSync(path)) return path
  }
  if (depth >= 3) return null
  for (const entry of readdirSync(dir, { withFileTypes: true }))
    if (entry.isDirectory()) {
      const found = findLauncher(join(dir, entry.name), depth + 1)
      if (found) return found
    }
  return null
}

let app = target
if (/\.(deb|zip|tar\.zst)$/i.test(target)) {
  const dir = tempDir('brainspace-smoke-app-')
  console.log(`unpacking ${target}`)
  unpackPackage(target, dir)
  app = dir
}
if (statSync(app).isDirectory()) {
  const launcher = findLauncher(app)
  if (!launcher) {
    console.error(`no ${LAUNCHER} in ${app}`)
    cleanup()
    process.exit(2)
  }
  app = launcher
}

const dataDir = tempDir('brainspace-smoke-data-')
const SMOKE_PLUGIN = 'smoke-plugin'
cpSync(join(import.meta.dirname, 'fixtures', SMOKE_PLUGIN), join(dataDir, 'plugins', SMOKE_PLUGIN), { recursive: true })
writeFileSync(join(dataDir, 'plugins.json'), JSON.stringify({ developerMode: true }))
const env = { ...process.env, BRAINSPACE_SMOKE_TEST: '1', BRAINSPACE_DATA_DIR: dataDir, BRAINSPACE_SMOKE_PLUGIN: SMOKE_PLUGIN }

let cmd = app
let args = []
if (process.platform === 'linux') {
  // an AppImage needs FUSE to mount itself; this unpacks it to a temp folder instead
  if (app.toLowerCase().endsWith('.appimage')) env.APPIMAGE_EXTRACT_AND_RUN = '1'
  if (spawnSync('xvfb-run', ['--help'], { stdio: 'ignore' }).error === undefined) {
    args = ['--auto-servernum', '--server-args=-screen 0 1280x800x24', cmd, ...args]
    cmd = 'xvfb-run'
  } else if (!env.DISPLAY && !env.WAYLAND_DISPLAY) {
    console.error('no display and xvfb-run is not installed (apt-get install xvfb)')
    cleanup()
    process.exit(2)
  } else console.log('xvfb-run is not installed; using the current display')
}

console.log(`starting ${cmd} ${args.join(' ')}`)
console.log(`data folder ${dataDir}`)
// in a process group of its own, for stopApp (not on Windows, where detached means a console of its own)
const child = spawn(cmd, args, { env, stdio: ['ignore', 'inherit', 'inherit'], detached: process.platform !== 'win32' })

/**
 * Kills the app and what it started. The child alone is not enough: it is the launcher, or xvfb-run around that,
 * and the launcher keeps the app in a child process.
 */
function stopApp() {
  if (process.platform === 'win32') {
    // no process groups; taskkill follows the child processes
    if (spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' }).status !== 0) child.kill('SIGKILL')
    return
  }
  try {
    process.kill(-child.pid, 'SIGKILL')
  } catch {
    // already gone
  }
}

const timer = setTimeout(() => {
  console.error(`FAIL the app did not quit within ${timeoutMs / 1000} s`)
  stopApp()
}, timeoutMs)
// in its own group the app does not get a Ctrl-C or a cancelled CI job's signal; 'close' below then ends this script
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, stopApp)

child.on('error', (e) => console.error(`FAIL could not start the app: ${e.message}`))
child.on('close', (code, signal) => {
  clearTimeout(timer)
  let result = null
  try {
    result = JSON.parse(readFileSync(join(dataDir, 'smoke-result.json'), 'utf8'))
  } catch {
    console.error('FAIL the app wrote no smoke-result.json (it did not get as far as its window)')
  }
  cleanup()
  const ok = code === 0 && result?.ok === true
  if (result && !result.ok) for (const e of result.errors) console.error(`  ${e}`)
  console.log(ok ? 'OK the app started, rendered and quit cleanly' : `FAIL exit code ${code}${signal ? `, signal ${signal}` : ''}`)
  process.exit(ok ? 0 : 1)
})
