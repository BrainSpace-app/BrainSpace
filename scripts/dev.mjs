// `pnpm dev`: the window from Vite's dev server (with hot reload), the main process built and started by
// `electrobun dev`, which rebuilds it on changes. The app uses the project's data/ folder, not the real one.
import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { createServer } from 'vite'

const root = join(import.meta.dirname, '..')
const data = join(root, 'data')
mkdirSync(data, { recursive: true })

const vite = await createServer({ configFile: join(root, 'vite.config.ts') })
await vite.listen()
const url = vite.resolvedUrls?.local[0]
if (!url) throw new Error('the Vite dev server has no address')

const app = spawn('pnpm', ['exec', 'electrobun', 'dev', '--watch'], {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, BRAINSPACE_RENDERER_URL: url, BRAINSPACE_DATA_DIR: data, BRAINSPACE_PROJECT_DIR: root }
})
const stop = () => {
  app.kill()
  void vite.close().then(() => process.exit())
}
app.on('exit', stop)
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
