import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

// The real sync server (github.com/BrainSpace-app/BrainSpace-Server) for tests. They need its binary:
// BRAINSPACE_SYNC_SERVER names one (the CI job gets it from scripts/sync-server.mjs, which builds the ref that
// server-version.json names or downloads the newest release), else it is built with Go from a checkout of the
// server's repository that BRAINSPACE_SERVER_SRC names, else the tests are skipped.

const source = process.env.BRAINSPACE_SERVER_SRC
const go = [process.env.GO, 'go', join(homedir(), 'sdk/go/bin/go')].find((candidate) => {
  if (!candidate || process.env.CI) return false
  try {
    execFileSync(candidate, ['version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
})
const given = process.env.BRAINSPACE_SYNC_SERVER

/** Whether the tests can run here. */
export const available = !!(given && existsSync(given)) || !!(go && source && existsSync(source))

const freePort = (): Promise<number> =>
  new Promise((resolve) => {
    const probe = createServer()
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as { port: number }
      probe.close(() => resolve(port))
    })
  })

export interface TestServer {
  url: string
  /** Where the server keeps its database and images. */
  data: string
  /** Stops the server, waits for it to exit, then removes its files. */
  stop(): Promise<void>
}

/** Only what the server needs from the environment: no tokens of the test run (e.g. GH_TOKEN in CI) reach it. */
const ALLOWED_ENV = ['PATH', 'HOME', 'TMPDIR', 'LANG', 'TZ']

const exited = (child: ChildProcess): Promise<void> =>
  child.exitCode !== null || child.signalCode !== null ? Promise.resolve() : new Promise((resolve) => child.once('exit', () => resolve()))

/** Starts a server with accounts for `users`, each with the password `password of <name>`; `extraEnv` sets more of its configuration. */
export async function startTestServer(users: string[], extraEnv: Record<string, string> = {}): Promise<TestServer> {
  const work = mkdtempSync(join(tmpdir(), 'brainspace-server-'))
  let server: ChildProcess | null = null
  const stop = async (): Promise<void> => {
    if (server) {
      server.kill()
      await exited(server)
    }
    rmSync(work, { recursive: true, force: true })
  }
  try {
    const binary = given && existsSync(given) ? given : join(work, 'brainspace-sync')
    if (binary !== given) {
      const commit = execFileSync('git', ['-C', source!, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
      console.log(`sync server: ${source} @ ${commit}`)
      execFileSync(go!, ['build', '-o', binary, './cmd/brainspace-sync'], { cwd: source, stdio: 'inherit' })
    }
    const url = `http://127.0.0.1:${await freePort()}`
    const inherited = Object.fromEntries(Object.entries(process.env).filter(([name, value]) => ALLOWED_ENV.includes(name) && value !== undefined))
    const env = { ...inherited, DATA_DIR: join(work, 'data'), PUBLIC_URL: url, PORT: new URL(url).port, CONFIG_FILE: '', RATE_LIMIT: '0', ...extraEnv }
    for (const user of users) execFileSync(binary, ['user', 'add', user], { env: { ...env, PASSWORD: `password of ${user}` } })
    server = spawn(binary, [], { env, stdio: 'ignore' })
    for (let tries = 0; ; tries++) {
      if (await fetch(`${url}/healthz`).then((r) => r.ok, () => false)) break
      if (tries > 100 || server.exitCode !== null) throw new Error('the sync server did not start')
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    return { url, data: join(work, 'data'), stop }
  } catch (e) {
    await stop()
    throw e
  }
}

/** Fills in the server's sign-in page as a user would; returns the address the server sends the window back to. */
export async function fillInSignIn(page: string, name: string, password: string): Promise<URL> {
  const shown = await fetch(page)
  const cookie = shown.headers.get('set-cookie')!.split(';')[0]
  const request = /name="request" value="([^"]+)"/.exec(await shown.text())![1]
  const answer = await fetch(`${new URL(page).origin}/login`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: cookie },
    body: new URLSearchParams({ request, username: name, password }).toString()
  })
  const location = answer.headers.get('location')
  if (!location) throw new Error(`signing in as ${name} failed: ${answer.status}`)
  return new URL(location)
}
