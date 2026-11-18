import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { checkForUpdate } from '../updateCheck'

const URL = 'https://github.com/BrainSpace-app/BrainSpace/releases/tag/v1.0.0'

const asFetch = (fn: () => Promise<Response>): typeof fetch => fn as unknown as typeof fetch

const answering = (body: unknown, status = 200): typeof fetch =>
  asFetch(() => Promise.resolve(new Response(JSON.stringify(body), { status })))

const release = (tag: string, body = '', url = URL): unknown => ({ tag_name: tag, html_url: url, body })

it('reports a newer major version', async () => {
  expect(await checkForUpdate('0.1.0', answering(release('v1.0.0')))).toEqual({ version: '1.0.0', url: URL, security: false })
})

it('lets a newer patch version pass', async () => {
  expect(await checkForUpdate('1.0.0', answering(release('v1.0.3')))).toBeNull()
})

it('reports a newer patch version that fixes a security problem', async () => {
  expect(await checkForUpdate('1.0.0', answering(release('v1.0.1', '* fix(security): escape names')))).toEqual({
    version: '1.0.1',
    url: URL,
    security: true
  })
})

it('says nothing when up to date', async () => {
  expect(await checkForUpdate('1.0.0', answering(release('v1.0.0')))).toBeNull()
})

it('says nothing without a release, offline or with an odd answer', async () => {
  expect(await checkForUpdate('0.1.0', answering({ message: 'Not Found' }, 404))).toBeNull()
  expect(await checkForUpdate('0.1.0', answering({ tag_name: 'v9.0.0' }))).toBeNull()
  expect(await checkForUpdate('0.1.0', answering(release('v9.0.0', '', 'https://example.com/')))).toBeNull()
  expect(await checkForUpdate('0.1.0', asFetch(() => Promise.reject(new Error('offline'))))).toBeNull()
})

it('reads the release from a file, to try the notice', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'brainspace-update-'))
  try {
    const file = join(dir, 'release.json')
    writeFileSync(file, JSON.stringify(release('v2.0.0')))
    expect(await checkForUpdate('1.0.0', asFetch(() => Promise.reject(new Error('no network'))), file)).toEqual({
      version: '2.0.0',
      url: URL,
      security: false
    })
    expect(await checkForUpdate('1.0.0', fetch, join(dir, 'missing.json'))).toBeNull()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

it('looks for a relative file in the project folder, as the app does not run there', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'brainspace-update-'))
  try {
    writeFileSync(join(dir, 'release.json'), JSON.stringify(release('v2.0.0')))
    vi.stubEnv('BRAINSPACE_PROJECT_DIR', dir)
    expect(await checkForUpdate('1.0.0', fetch, 'release.json')).toMatchObject({ version: '2.0.0' })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

afterEach(() => vi.unstubAllEnvs())
