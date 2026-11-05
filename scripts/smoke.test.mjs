import { spawn, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const smoke = join(import.meta.dirname, 'smoke.mjs')

const alive = (pid) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

async function gone(pid) {
  for (let i = 0; i < 40 && alive(pid); i++) await sleep(50)
  return !alive(pid)
}

// process groups are POSIX; what smoke.mjs does on Windows instead, taskkill, has no test
describe.skipIf(process.platform === 'win32')('smoke.mjs stopping the app', () => {
  let dir, launcher, pidFile, env

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'brainspace-smoke-test-'))
    pidFile = join(dir, 'app.pid')
    // a launcher that, like Electrobun's, keeps the app in a child process and does not quit
    launcher = join(dir, 'launcher')
    writeFileSync(launcher, `#!/bin/sh\nsleep 60 &\necho $! > "${pidFile}"\nwait\n`)
    chmodSync(launcher, 0o755)
    // xvfb-run is a wrapper too: a stand-in, so that the test does not need Xvfb or a display
    const wrapper = join(dir, 'xvfb-run')
    writeFileSync(wrapper, '#!/bin/sh\n[ "$1" = --help ] && exit 0\nshift 2\n"$@"\n')
    chmodSync(wrapper, 0o755)
    env = { ...process.env, PATH: `${dir}:${process.env.PATH}` }
  })

  afterEach(() => {
    if (existsSync(pidFile) && alive(Number(readFileSync(pidFile, 'utf8')))) process.kill(Number(readFileSync(pidFile, 'utf8')), 'SIGKILL')
    rmSync(dir, { recursive: true, force: true })
  })

  it('kills the app and its children on timeout', { timeout: 30_000 }, async () => {
    const { status, stderr } = spawnSync(process.execPath, [smoke, launcher, '--timeout', '2'], { env, encoding: 'utf8' })
    expect(stderr).toContain('did not quit within 2 s')
    expect(status).toBe(1)
    expect(await gone(Number(readFileSync(pidFile, 'utf8')))).toBe(true)
  })

  // the app has its own process group, so a Ctrl-C in the terminal or a cancelled CI job does not reach it by itself
  it('kills the app and its children when stopped itself', { timeout: 30_000 }, async () => {
    const child = spawn(process.execPath, [smoke, launcher, '--timeout', '30'], { env, stdio: 'ignore' })
    const exited = new Promise((resolve) => child.on('close', resolve))
    while (!existsSync(pidFile) || !readFileSync(pidFile, 'utf8').trim()) await sleep(50)
    child.kill('SIGTERM')
    await exited
    expect(await gone(Number(readFileSync(pidFile, 'utf8')))).toBe(true)
  })
})
