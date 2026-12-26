import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { stripTypeScriptTypes } from 'node:module'

// The plug-ins under fixtures/plugins are copied into a test's own folder; a script that uses `serve` gets the plug-in
// side of the protocol (src/shared/pluginBackend.ts) next to it as backend.mjs, as a real plug-in bundles it.

const FIXTURES = join(import.meta.dirname, 'fixtures', 'plugins')
const BACKEND = join(import.meta.dirname, '..', '..', 'shared', 'pluginBackend.ts')

let backendSource: string | null = null

function backendModule(): string {
  backendSource ??= stripTypeScriptTypes(readFileSync(BACKEND, 'utf8'))
  return backendSource
}

/** Copies the fixture `name` to `<parent>/<as>` (default: its own name) and gives it `backend.mjs`; returns the folder. */
export function copyFixture(name: string, parent: string, as: string = name): string {
  const dir = join(parent, as)
  mkdirSync(parent, { recursive: true })
  cpSync(join(FIXTURES, name), dir, { recursive: true })
  writeFileSync(join(dir, 'backend.mjs'), backendModule())
  return dir
}

export function turnOnDeveloperMode(dataDir: string): void {
  mkdirSync(dataDir, { recursive: true })
  writeFileSync(join(dataDir, 'plugins.json'), JSON.stringify({ developerMode: true }))
}
