import { expect, it } from 'vitest'
import { checkForUpdate } from '../updateCheck'

const URL = 'https://github.com/BrainSpace-app/BrainSpace/releases/tag/v1.0.0'

const asFetch = (fn: () => Promise<Response>): typeof fetch => fn as unknown as typeof fetch

const answering = (body: unknown, status = 200): typeof fetch =>
  asFetch(() => Promise.resolve(new Response(JSON.stringify(body), { status })))

const release = (tag: string, body = '', url = URL): unknown => ({ tag_name: tag, html_url: url, body })

it('reports a newer major version', async () => {
  expect(await checkForUpdate('0.1.0', answering(release('v1.0.0')))).toEqual({ version: '1.0.0', url: URL, security: false })
})

it('lets a newer patch version pass, also when its notes only use the word security', async () => {
  expect(await checkForUpdate('1.0.0', answering(release('v1.0.3')))).toBeNull()
  expect(await checkForUpdate('1.0.0', answering(release('v1.0.3', '* docs: update the security policy')))).toBeNull()
})

it('reports a newer patch version that declares a security fix', async () => {
  expect(await checkForUpdate('1.0.0', answering(release('v1.0.1', 'Security: yes')))).toEqual({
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

it('only links to the releases of this repository', async () => {
  for (const url of [
    'https://github.com/evil/BrainSpace/releases/tag/v9.0.0',
    'https://github.com/BrainSpace-app/BrainSpace-fork/releases/tag/v9.0.0',
    'https://github.com/BrainSpace-app/BrainSpace/issues/1'
  ])
    expect(await checkForUpdate('0.1.0', answering(release('v9.0.0', '', url)))).toBeNull()
})
