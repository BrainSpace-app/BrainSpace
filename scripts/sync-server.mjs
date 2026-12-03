// The sync server's program for the tests that run the app against it (src/sync/__tests__/serverHarness.ts), from
// server-version.json: with `ref` (e.g. "main"), the repository is checked out at that ref and built with Go, because
// the newest functions are in no release yet; without it, the release `version` is downloaded and checked against
// the `sha256` pinned for the machine's architecture (a mismatch fails). The repository is private for now: GH_TOKEN,
// else `gh auth token`, must be able to read it. Releases have Linux programs only.
//
//   node scripts/sync-server.mjs                     the pinned release, its hash verified; prints its path
//   node scripts/sync-server.mjs --version 0.2.0     download that release instead (checked against its SHA256SUMS)
//   node scripts/sync-server.mjs --to <folder>       put it into that folder (else a temporary one)
//   node scripts/sync-server.mjs --latest            print the newest released version, pre-releases included
//
// Which commit or release was used is printed to stderr, for the CI log.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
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

async function download(version, folder, pinnedSum) {
  if (process.platform !== 'linux') throw new Error('Releases have Linux programs only: build the server with Go (BRAINSPACE_SERVER_SRC).')
  const arch = process.arch === 'arm64' ? 'arm64' : 'amd64'
  const name = `brainspace-sync_${version}_linux_${arch}`
  const { assets } = await (await github(`releases/tags/v${version}`)).json()
  const archive = await asset(assets, `${name}.tar.gz`)
  const sum = createHash('sha256').update(archive).digest('hex')
  if (pinnedSum && sum !== pinnedSum) throw new Error(`${name}.tar.gz does not match the sha256 pinned in server-version.json (${pinnedSum})`)
  const sums = new TextDecoder().decode(await asset(assets, 'SHA256SUMS'))
  const expected = sums.split('\n').find((line) => line.trim().endsWith(`  ${name}.tar.gz`))?.split(' ')[0]
  if (sum !== expected) throw new Error(`${name}.tar.gz does not match SHA256SUMS`)
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, `${name}.tar.gz`), archive)
  execFileSync('tar', ['-xzf', `${name}.tar.gz`], { cwd: folder })
  console.error(`sync server: release v${version} of ${pinned.repository}`)
  return join(folder, name, 'brainspace-sync')
}

/** Checks the repository out at `ref` (its commit, with the token) and builds the program with Go. */
async function buildAtRef(ref, folder) {
  if (process.platform !== 'linux') throw new Error('Building from source needs Linux.')
  try {
    execFileSync('go', ['version'], { stdio: 'ignore' })
  } catch {
    throw new Error('Building the server from source needs Go in PATH.')
  }
  const commit = await (await github(`commits/${encodeURIComponent(ref)}`)).json()
  const archive = new Uint8Array(await (await github(`tarball/${commit.sha}`, 'application/octet-stream')).arrayBuffer())
  mkdirSync(folder, { recursive: true })
  const packed = join(folder, 'server.tar.gz')
  writeFileSync(packed, archive)
  execFileSync('tar', ['-xzf', packed, '--strip-components=1'], { cwd: folder })
  const binary = join(folder, 'brainspace-sync')
  execFileSync('go', ['build', '-o', binary, './cmd/brainspace-sync'], { cwd: folder, stdio: 'inherit' })
  console.error(`sync server: ${pinned.repository} ref ${ref} @ ${commit.sha}`)
  return binary
}

const { values } = parseArgs({ options: { latest: { type: 'boolean' }, version: { type: 'string' }, to: { type: 'string' } } })
// absolute: the build runs tar and go with the folder as their working directory
const folder = resolve(values.to ?? mkdtempSync(join(tmpdir(), 'brainspace-sync-server-')))
const arch = process.arch === 'arm64' ? 'arm64' : 'amd64'
console.log(values.latest ? await latest() : values.version ? await download(values.version, folder) : pinned.ref ? await buildAtRef(pinned.ref, folder) : await download(pinned.version ?? await latest(), folder, pinned.sha256?.[arch]))
