import { expect, it, vi } from 'vitest'
import { repository } from '../../../package.json'
import { UPDATE_CHECK_SETTING } from '../../shared/version'
import { CHECK_INTERVAL, checkForUpdate, checkForUpdateIfOn, checkForUpdateNow, UPDATE_CACHE_SETTING, type ReleaseCache } from '../updateCheck'

const URL = `https://github.com/${repository}/releases/tag/v1.0.0`
const NOW = 1_000_000_000_000

const release = (tag: string, body = '', url = URL): unknown => ({ tag_name: tag, html_url: url, body })

/** A fetch that answers every call the same way and records what it was asked. */
function answering(response: () => Response): { fetchJson: typeof fetch; requests: RequestInit[] } {
  const requests: RequestInit[] = []
  const fetchJson = ((_url: string, init: RequestInit) => {
    requests.push(init)
    return Promise.resolve(response())
  }) as unknown as typeof fetch
  return { fetchJson, requests }
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}): (() => Response) => () =>
  new Response(JSON.stringify(body), { status, headers })

/** A cache that lives in memory; `kept` is what was written last. */
function memoryCache(stored?: unknown): ReleaseCache & { kept: unknown } {
  const cache = {
    kept: stored,
    read: () => cache.kept,
    write: (cached: unknown) => {
      cache.kept = cached
    }
  }
  return cache
}

const check = (current: string, cache: ReleaseCache, response: () => Response, now = NOW) => {
  const { fetchJson, requests } = answering(response)
  return checkForUpdate(current, cache, { fetchJson, now }).then((update) => ({ update, requests }))
}

it('reports a newer major version', async () => {
  const { update } = await check('0.1.0', memoryCache(), json(release('v1.0.0')))
  expect(update).toEqual({ version: '1.0.0', url: URL, security: false, ready: false })
})

it('lets a newer patch version pass, also when its notes only use the word security', async () => {
  expect((await check('1.0.0', memoryCache(), json(release('v1.0.3')))).update).toBeNull()
  expect((await check('1.0.0', memoryCache(), json(release('v1.0.3', '* docs: update the security policy')))).update).toBeNull()
})

it('reports a newer patch version that declares a security fix', async () => {
  const { update } = await check('1.0.0', memoryCache(), json(release('v1.0.1', 'Security: yes')))
  expect(update).toEqual({ version: '1.0.1', url: URL, security: true, ready: false })
})

it('reports a newer patch version once it is ready to install', async () => {
  const { fetchJson } = answering(json(release('v1.0.3')))
  const prepare = vi.fn(() => Promise.resolve(true))
  expect(await checkForUpdate('1.0.0', memoryCache(), { fetchJson, now: NOW, prepare })).toEqual({ version: '1.0.3', url: URL, security: false, ready: true })
  expect(prepare).toHaveBeenCalledWith('1.0.3')
})

it('does not prepare a release that is older than the app', async () => {
  const { fetchJson } = answering(json(release('v1.0.0')))
  const prepare = vi.fn(() => Promise.resolve(true))
  expect(await checkForUpdate('1.1.0-beta.1', memoryCache(), { fetchJson, now: NOW, prepare })).toBeNull()
  expect(prepare).not.toHaveBeenCalled()
})

it('says nothing when up to date', async () => {
  expect((await check('1.0.0', memoryCache(), json(release('v1.0.0')))).update).toBeNull()
})

it('says nothing without a release, offline or with an odd answer', async () => {
  expect((await check('0.1.0', memoryCache(), json({ message: 'Not Found' }, 404))).update).toBeNull()
  expect((await check('0.1.0', memoryCache(), json({ tag_name: 'v9.0.0' }))).update).toBeNull()
  expect((await check('0.1.0', memoryCache(), json(release('v9.0.0', '', 'https://example.com/')))).update).toBeNull()
  const offline = (() => Promise.reject(new Error('offline'))) as unknown as typeof fetch
  expect(await checkForUpdate('0.1.0', memoryCache(), { fetchJson: offline, now: NOW })).toBeNull()
})

it('only links to the releases of this repository', async () => {
  for (const url of [
    'https://github.com/evil/BrainSpace/releases/tag/v9.0.0',
    `https://github.com/${repository}-fork/releases/tag/v9.0.0`,
    `https://github.com/${repository}/issues/1`
  ])
    expect((await check('0.1.0', memoryCache(), json(release('v9.0.0', '', url)))).update).toBeNull()
})

it('keeps the answer and its ETag', async () => {
  const cache = memoryCache()
  await check('0.1.0', cache, json(release('v1.0.0'), 200, { etag: '"abc"' }))
  expect(cache.kept).toEqual({ checkedAt: NOW, etag: '"abc"', release: { tag: 'v1.0.0', url: URL, security: false } })
})

it('does not ask again within a day, and still tells about the release', async () => {
  const cache = memoryCache()
  await check('0.1.0', cache, json(release('v1.0.0')))
  const later = await check('0.1.0', cache, json(release('v2.0.0')), NOW + CHECK_INTERVAL - 1)
  expect(later.requests).toHaveLength(0)
  expect(later.update).toEqual({ version: '1.0.0', url: URL, security: false, ready: false })
})

it('does not tell about a release the app has caught up with', async () => {
  const cache = memoryCache()
  await check('0.1.0', cache, json(release('v1.0.0')))
  const later = await check('1.0.0', cache, json(release('v1.0.0')), NOW + 1)
  expect(later.requests).toHaveLength(0)
  expect(later.update).toBeNull()
})

it('asks after a day with the ETag, and keeps the release on a 304', async () => {
  const cache = memoryCache()
  await check('0.1.0', cache, json(release('v1.0.0'), 200, { etag: '"abc"' }))
  const later = await check('0.1.0', cache, () => new Response(null, { status: 304 }), NOW + CHECK_INTERVAL)
  expect(later.requests).toHaveLength(1)
  expect(later.requests[0].headers).toMatchObject({ 'If-None-Match': '"abc"' })
  expect(later.update).toEqual({ version: '1.0.0', url: URL, security: false, ready: false })
  expect(cache.kept).toMatchObject({ checkedAt: NOW + CHECK_INTERVAL, etag: '"abc"' })
})

it('takes a new release after a day', async () => {
  const cache = memoryCache()
  await check('0.1.0', cache, json(release('v1.0.0'), 200, { etag: '"abc"' }))
  const later = await check('0.1.0', cache, json(release('v2.0.0'), 200, { etag: '"def"' }), NOW + CHECK_INTERVAL)
  expect(later.update).toMatchObject({ version: '2.0.0' })
  expect(cache.kept).toMatchObject({ etag: '"def"' })
})

it('waits a day also after an error answer, but not after a failed connection', async () => {
  const rateLimited = memoryCache()
  await check('0.1.0', rateLimited, json({ message: 'rate limit' }, 403))
  expect((await check('0.1.0', rateLimited, json(release('v1.0.0')), NOW + 1)).requests).toHaveLength(0)

  const offline = memoryCache()
  const failing = (() => Promise.reject(new Error('offline'))) as unknown as typeof fetch
  await checkForUpdate('0.1.0', offline, { fetchJson: failing, now: NOW })
  expect((await check('0.1.0', offline, json(release('v1.0.0')), NOW + 1)).requests).toHaveLength(1)
})

it('ignores a cache it does not understand', async () => {
  const { update, requests } = await check('0.1.0', memoryCache({ checkedAt: 'yesterday' }), json(release('v1.0.0')))
  expect(requests).toHaveLength(1)
  expect(update).toMatchObject({ version: '1.0.0' })
})

/** Settings kept in memory, as the service keeps them in the database. */
const memorySettings = (initial: Record<string, unknown> = {}) => {
  const values = { ...initial }
  return { values, settings: () => values, setSetting: (key: string, value: unknown) => void (values[key] = value) }
}

it('makes no request when the check is switched off in Settings', async () => {
  const store = memorySettings({ [UPDATE_CHECK_SETTING]: false })
  const { fetchJson, requests } = answering(json(release('v9.0.0')))
  expect(await checkForUpdateIfOn('0.1.0', store, { fetchJson, now: NOW })).toBeNull()
  expect(requests).toHaveLength(0)
  expect(store.values[UPDATE_CACHE_SETTING]).toBeUndefined()
})

it('checks by default and keeps the answer in the settings', async () => {
  const store = memorySettings()
  const { fetchJson, requests } = answering(json(release('v9.0.0'), 200, { etag: '"abc"' }))
  expect(await checkForUpdateIfOn('0.1.0', store, { fetchJson, now: NOW })).toMatchObject({ version: '9.0.0' })
  expect(requests).toHaveLength(1)
  expect(store.values[UPDATE_CACHE_SETTING]).toMatchObject({ checkedAt: NOW, etag: '"abc"' })
  await checkForUpdateIfOn('0.1.0', store, { fetchJson, now: NOW + 1 })
  expect(requests).toHaveLength(1)
})

it('asks at once when the user wants to know, and tells also about a patch version', async () => {
  const store = memorySettings({ [UPDATE_CHECK_SETTING]: false, [UPDATE_CACHE_SETTING]: { checkedAt: NOW, etag: null, release: null } })
  const { fetchJson, requests } = answering(json(release('v1.0.3')))
  expect(await checkForUpdateNow('1.0.0', store, { fetchJson, now: NOW })).toMatchObject({ version: '1.0.3', ready: false })
  expect(await checkForUpdateNow('1.0.3', store, { fetchJson, now: NOW })).toBeNull()
  expect(requests).toHaveLength(2)
})

it('fails a check the user asked for when GitHub gives no release, and keeps the last answer', async () => {
  const store = memorySettings({ [UPDATE_CACHE_SETTING]: 'kept' })
  const limited = answering(json({ message: 'rate limit' }, 403)).fetchJson
  await expect(checkForUpdateNow('1.0.0', store, { fetchJson: limited, now: NOW })).rejects.toThrow('403')
  expect(store.values[UPDATE_CACHE_SETTING]).toBe('kept')
})
