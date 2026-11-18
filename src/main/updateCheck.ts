import type { UpdateInfo } from '../shared/api'
import { mentionsSecurityFix, updateLevel } from '../shared/version'

const LATEST_RELEASE = 'https://api.github.com/repos/BrainSpace-app/BrainSpace/releases/latest'

/**
 * The newest release when it is newer than `current` and worth the user's attention (see `updateLevel`), else null.
 * Offline, rate-limited or without a release to read, there is nothing to tell: the check never fails the app.
 */
export async function checkForUpdate(current: string, fetchJson: typeof fetch = fetch): Promise<UpdateInfo | null> {
  try {
    const response = await fetchJson(LATEST_RELEASE, {
      headers: { Accept: 'application/vnd.github+json' },
      signal: AbortSignal.timeout(10_000)
    })
    if (!response.ok) return null
    const release = (await response.json()) as { tag_name?: unknown; html_url?: unknown; body?: unknown }
    if (typeof release.tag_name !== 'string' || typeof release.html_url !== 'string') return null
    if (!release.html_url.startsWith('https://github.com/')) return null
    const security = typeof release.body === 'string' && mentionsSecurityFix(release.body)
    const level = updateLevel(current, release.tag_name, security)
    if (level !== 'major') return null
    return { version: release.tag_name.replace(/^v/, ''), url: release.html_url, security }
  } catch {
    return null
  }
}
