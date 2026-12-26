// `pnpm dev`: the window from Vite's dev server (with hot reload), the main process built and started by
// `electrobun dev`, which rebuilds it on changes. The app uses the project's data/ folder, not the real one.
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'vite'
import { buildPluginSandbox } from './lib/pluginSandbox.mjs'

const root = join(import.meta.dirname, '..')
const data = join(root, 'data')
mkdirSync(data, { recursive: true })
await buildPluginSandbox()

const vite = await createServer({ configFile: join(root, 'vite.config.ts') })
await vite.listen()
const url = vite.resolvedUrls?.local[0]
if (!url) throw new Error('the Vite dev server has no address')

const quitFile = join(tmpdir(), `brainspace-dev-${process.pid}.quit`)
rmSync(quitFile, { force: true })

// its own process group, so that stopping takes the build tool and the app with it, not only `pnpm`
const app = spawn('pnpm', ['exec', 'electrobun', 'dev', '--watch'], {
  cwd: root,
  stdio: 'inherit',
  detached: process.platform !== 'win32',
  env: { ...process.env, BRAINSPACE_RENDERER_URL: url, BRAINSPACE_DATA_DIR: data, BRAINSPACE_PROJECT_DIR: root, BRAINSPACE_DEV_QUIT_FILE: quitFile }
})
const stop = () => {
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(app.pid), '/t', '/f'])
  else
    try {
      process.kill(-app.pid)
    } catch {
      // already gone
    }
  rmSync(quitFile, { force: true })
  void vite.close().then(() => process.exit())
}
app.on('exit', stop)
process.on('SIGINT', stop)
process.on('SIGTERM', stop)

// `electrobun dev --watch` keeps waiting for changes after the app quits, so closing the window does not end it. The
// app leaves quitFile when it quits and removes it when it starts: after a rebuild it is gone within seconds.
const RESTART_WAIT_MS = 10_000
let quitAt = null
setInterval(() => {
  if (!existsSync(quitFile)) quitAt = null
  else if (Date.now() - (quitAt ??= Date.now()) > RESTART_WAIT_MS) stop()
}, 1000)
