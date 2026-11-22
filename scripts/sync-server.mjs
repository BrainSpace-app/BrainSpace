// The sync server's program from a release of its repository (server-version.json), for the tests that run the app
// against it (src/sync/__tests__/serverHarness.ts). The repository is private for now: GH_TOKEN, else `gh auth token`,
// must be able to read it. Releases have Linux programs only.
//
//   node scripts/sync-server.mjs                     download the version server-version.json names; prints the program
//   node scripts/sync-server.mjs --version 0.2.0     download that version instead
//   node scripts/sync-server.mjs --to <folder>       download into that folder (else a temporary one)
//   node scripts/sync-server.mjs --latest            print the newest released version, pre-releases included
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'

const root = join(import.meta.dirname, '..')
const pinned = JSON.parse(readFileSync(join(root, 'server-version.json'), 'utf8'))

function token() {
  if (process.env.GH_TOKEN) return process.env.GH_TOKEN
  try {
    return execFileSync('gh', ['auth', 'token'], { encoding: 'utf8' }).trim()
  } catch {
    throw new Error(`Set GH_TOKEN to a token that can read ${pinned.repository}, or sign in with gh.`)
  }
}

async function github(path, accept = 'application/vnd.github+json') {
  const response = await fetch(new URL(path, `https://api.github.com/repos/${pinned.repository}/`), {
    headers: { Authorization: `Bearer ${token()}`, Accept: accept, 'User-Agent': 'brainspace-scripts', 'X-GitHub-Api-Version': '2022-11-28' }
  })
  if (!response.ok) throw new Error(`GitHub answered ${response.status} for ${path}`)
  return response
}

async function latest() {
  const releases = await (await github('releases?per_page=30')).json()
  const newest = releases.find((release) => !release.draft)
  if (!newest) throw new Error(`${pinned.repository} has no release yet`)
  return newest.tag_name.replace(/^v/, '')
}

const asset = async (assets, name) => {
  const found = assets.find((a) => a.name === name)
  if (!found) throw new Error(`The release has no ${name}`)
  return new Uint8Array(await (await github(`releases/assets/${found.id}`, 'application/octet-stream')).arrayBuffer())
}

async function download(version, folder) {
  if (process.platform !== 'linux') throw new Error('Releases have Linux programs only: build the server with Go (BRAINSPACE_SERVER_SRC).')
  const arch = process.arch === 'arm64' ? 'arm64' : 'amd64'
  const name = `brainspace-sync_${version}_linux_${arch}`
  const { assets } = await (await github(`releases/tags/v${version}`)).json()
  const archive = await asset(assets, `${name}.tar.gz`)
  const sums = new TextDecoder().decode(await asset(assets, 'SHA256SUMS'))
  const expected = sums.split('\n').find((line) => line.trim().endsWith(`  ${name}.tar.gz`))?.split(' ')[0]
  if (createHash('sha256').update(archive).digest('hex') !== expected) throw new Error(`${name}.tar.gz does not match SHA256SUMS`)
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, `${name}.tar.gz`), archive)
  execFileSync('tar', ['-xzf', `${name}.tar.gz`], { cwd: folder })
  return join(folder, name, 'brainspace-sync')
}

const { values } = parseArgs({ options: { latest: { type: 'boolean' }, version: { type: 'string' }, to: { type: 'string' } } })
console.log(values.latest ? await latest() : await download(values.version ?? pinned.version, values.to ?? mkdtempSync(join(tmpdir(), 'brainspace-sync-server-'))))
