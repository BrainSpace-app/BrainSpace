import { join } from 'node:path'
import { build } from 'vite'

const root = join(import.meta.dirname, '..', '..')

export async function buildPluginSandbox(outDir = join(root, 'build', 'plugin-sandbox')) {
  await build({
    root,
    configFile: false,
    envDir: false,
    logLevel: 'warn',
    ssr: { target: 'node', noExternal: true },
    build: {
      ssr: join(root, 'src', 'main', 'pluginSandbox.ts'),
      outDir,
      emptyOutDir: true,
      target: 'node22',
      copyPublicDir: false,
      rollupOptions: { external: [/^node:/], output: { format: 'es', entryFileNames: 'pluginSandbox.mjs', codeSplitting: false } }
    }
  })
  return join(outDir, 'pluginSandbox.mjs')
}
