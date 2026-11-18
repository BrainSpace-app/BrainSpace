import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import type { UpdateInfo } from '../shared/api'
import { mentionsSecurityFix, updateLevel } from '../shared/version'

const LATEST_RELEASE = 'https://api.github.com/repos/BrainSpace-app/BrainSpace/releases/latest'

/**
 * The release JSON from GitHub's API, or from the web address or file BRAINSPACE_UPDATE_URL names (to try the notice).
 * The app does not run in the project's folder, so a relative file is looked for in BRAINSPACE_PROJECT_DIR (`pnpm dev`).
 */
async function readRelease(source: string, fetchJson: typeof fetch): Promise<unknown> {
  if (!/^https?:/i.test(source)) return JSON.parse(await readFile(resolve(process.env.BRAINSPACE_PROJECT_DIR ?? '', source), 'utf8'))
  const response = await fetchJson(source, {
    headers: { Accept: 'application/vnd.github+json' },
    signal: AbortSignal.timeout(10_000)
  })
  return response.ok ? response.json() : null
}

/**
 * The newest release when it is newer than `current` and worth the user's attention (see `updateLevel`), else null.
 * Offline, rate-limited or without a release to read, there is nothing to tell: the check never fails the app.
 */
export async function checkForUpdate(
  current: string,
  fetchJson: typeof fetch = fetch,
  source: string = process.env.BRAINSPACE_UPDATE_URL || LATEST_RELEASE
): Promise<UpdateInfo | null> {
  try {
    const release = (await readRelease(source, fetchJson)) as { tag_name?: unknown; html_url?: unknown; body?: unknown } | null
    if (typeof release?.tag_name !== 'string' || typeof release.html_url !== 'string') return null
    if (!release.html_url.startsWith('https://github.com/')) return null
    const security = typeof release.body === 'string' && mentionsSecurityFix(release.body)
    const level = updateLevel(current, release.tag_name, security)
    if (level !== 'major') return null
    return { version: release.tag_name.replace(/^v/, ''), url: release.html_url, security }
  } catch {
    return null
  }
}
