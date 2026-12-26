#!/usr/bin/env node
// `electrobun build` with its arguments (`pnpm build`, `pnpm dist`), printing its output without the noise of the
// tools it runs (scripts/lib/buildOutput.mjs). Exits with its exit code.
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { outputFilter } from './lib/buildOutput.mjs'
import { buildPluginSandbox } from './lib/pluginSandbox.mjs'

await buildPluginSandbox()

// Electrobun's own launcher, run with this Node: the same on every system, without a shell
const electrobun = join(import.meta.dirname, '..', 'node_modules', 'electrobun', 'bin', 'electrobun.cjs')
const build = spawn(process.execPath, [electrobun, 'build', ...process.argv.slice(2)], { stdio: ['inherit', 'pipe', 'pipe'] })

for (const [from, to] of [
  [build.stdout, process.stdout],
  [build.stderr, process.stderr]
]) {
  const filter = outputFilter()
  from.setEncoding('utf8')
  from.on('data', (chunk) => to.write(filter.push(chunk)))
  from.on('end', () => to.write(filter.end()))
}

for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => build.kill(signal))
build.on('error', (e) => {
  console.error(`could not start electrobun build: ${e.message}`)
  process.exit(1)
})
build.on('close', (code, signal) => process.exit(code ?? (signal ? 1 : 0)))
