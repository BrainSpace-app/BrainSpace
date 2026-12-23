import { repository } from '../../package.json'
import type { UpdateInfo } from '../shared/api'
import { declaresSecurityFix, UPDATE_CHECK_SETTING, updateLevel } from '../shared/version'

const RELEASES_PAGE = `https://github.com/${repository}/releases/`
const LATEST_RELEASE = `https://api.github.com/repos/${repository}/releases/latest`

/** GitHub lets an address ask 60 times an hour; the app asks once a day. */
export const CHECK_INTERVAL = 24 * 60 * 60 * 1000

/** The setting that holds the answer of the last check. */
export const UPDATE_CACHE_SETTING = 'updateCheckCache'

/** What the app keeps of the latest release. */
interface LatestRelease {
  tag: string
  url: string
  security: boolean
}

/** The last answer from GitHub, so that the next check can wait a day or ask whether it changed. */
interface CachedRelease {
  checkedAt: number
  etag: string | null
  release: LatestRelease | null
}

/** Where the last answer is kept between runs. */
export interface ReleaseCache {
  read(): unknown
  write(cached: CachedRelease): void
}

function readCache(stored: unknown): CachedRelease | null {
  const { checkedAt, etag, release } = (stored ?? {}) as Partial<CachedRelease>
  if (typeof checkedAt !== 'number') return null
  const { tag, url, security } = release ?? ({} as Partial<LatestRelease>)
  const kept = typeof tag === 'string' && typeof url === 'string' && typeof security === 'boolean' ? { tag, url, security } : null
  return { checkedAt, etag: typeof etag === 'string' ? etag : null, release: kept }
}

function parseRelease(json: { tag_name?: unknown; html_url?: unknown; body?: unknown }): LatestRelease | null {
  if (typeof json.tag_name !== 'string' || typeof json.html_url !== 'string') return null
  if (!json.html_url.startsWith(RELEASES_PAGE)) return null
  return { tag: json.tag_name, url: json.html_url, security: typeof json.body === 'string' && declaresSecurityFix(json.body) }
}

/**
 * The latest release: the one kept from the last check while it is less than a day old, else GitHub's answer. A
 * release that did not change is a 304, which does not count against GitHub's limit. When GitHub cannot be reached
 * the check is tried again at the next start; when it answers with an error, it waits for a day like any other answer.
 */
async function latestRelease(cache: ReleaseCache, fetchJson: typeof fetch, now: number): Promise<LatestRelease | null> {
  const cached = readCache(cache.read())
  if (cached && now - cached.checkedAt < CHECK_INTERVAL) return cached.release
  const headers: Record<string, string> = { Accept: 'application/vnd.github+json' }
  if (cached?.etag) headers['If-None-Match'] = cached.etag
  const response = await fetchJson(LATEST_RELEASE, { headers, signal: AbortSignal.timeout(10_000) })
  if (response.status === 304 && cached) {
    cache.write({ ...cached, checkedAt: now })
    return cached.release
  }
  if (!response.ok) {
    cache.write({ checkedAt: now, etag: null, release: null })
    return null
  }
  const release = parseRelease((await response.json()) as object)
  cache.write({ checkedAt: now, etag: response.headers.get('etag'), release })
  return release
}

/**
 * The newest release when it is newer than `current` and worth the user's attention (see `updateLevel`), else null.
 * Offline, rate-limited or without a release to read, there is nothing to tell: the check never fails the app.
 */
export async function checkForUpdate(
  current: string,
  cache: ReleaseCache,
  { fetchJson = fetch, now = Date.now() }: { fetchJson?: typeof fetch; now?: number } = {}
): Promise<UpdateInfo | null> {
  try {
    const release = await latestRelease(cache, fetchJson, now)
    if (!release || updateLevel(current, release.tag, release.security) !== 'major') return null
    return { version: release.tag.replace(/^v/, ''), url: release.url, security: release.security }
  } catch {
    return null
  }
}

/** Where the app keeps its settings, as the service does. */
interface SettingsStore {
  settings(): Record<string, unknown>
  setSetting(key: string, value: unknown): void
}

/** `checkForUpdate` unless the user switched the check off in Settings, with the last answer kept in the settings. */
export function checkForUpdateIfOn(
  current: string,
  store: SettingsStore,
  options?: { fetchJson?: typeof fetch; now?: number }
): Promise<UpdateInfo | null> {
  if (store.settings()[UPDATE_CHECK_SETTING] === false) return Promise.resolve(null)
  const cache: ReleaseCache = {
    read: () => store.settings()[UPDATE_CACHE_SETTING],
    write: (cached) => store.setSetting(UPDATE_CACHE_SETTING, cached)
  }
  return checkForUpdate(current, cache, options)
}
