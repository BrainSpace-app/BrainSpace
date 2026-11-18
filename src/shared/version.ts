// Comparing the app's version with the latest release's, to tell the user when the one they run is too old.

/** The setting that switches the check for updates on (the default) or off. */
export const UPDATE_CHECK_SETTING = 'checkForUpdates'

export interface Version {
  major: number
  minor: number
  patch: number
  prerelease: boolean
}

/** What a newer release means for the user: nothing to do, an update worth taking, or one that should not be skipped. */
export type UpdateLevel = 'none' | 'minor' | 'major'

/** A release tag (`v1.2.3`, `1.2.3-beta.1`), or null when it is not a version. */
export function parseVersion(tag: string): Version | null {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.exec(tag.trim())
  if (!match) return null
  return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]), prerelease: match[4] !== undefined }
}

const order = (v: Version): number[] => [v.major, v.minor, v.patch, v.prerelease ? 0 : 1]

/** Negative when `a` is older than `b`, positive when newer; a prerelease is older than its release. */
export function compareVersions(a: Version, b: Version): number {
  const [x, y] = [order(a), order(b)]
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] - y[i]
  return 0
}

/**
 * How far `current` is behind `latest`. Before 1.0 a change of the minor number is a breaking one, as in SemVer's
 * own 0.y.z rule, so it counts as major there. A newer patch or minor version is only worth an update: the app stays
 * usable without it unless the release says it fixes a security problem (`securityFix`).
 */
export function updateLevel(current: string, latest: string, securityFix = false): UpdateLevel {
  const [now, next] = [parseVersion(current), parseVersion(latest)]
  if (!now || !next || compareVersions(next, now) <= 0) return 'none'
  if (securityFix) return 'major'
  const breaking = now.major === 0 ? next.major > 0 || next.minor > now.minor : next.major > now.major
  return breaking ? 'major' : 'minor'
}

/** Whether a release's notes carry the marker `Security: yes` on a line of its own, which the maintainers write on purpose. */
export const declaresSecurityFix = (notes: string): boolean => /^[ \t>*+-]*security:[ \t]*yes[ \t]*$/im.test(notes)
