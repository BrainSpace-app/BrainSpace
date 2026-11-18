// When the notice about a newer release shows again after the user dismissed it.

const DAY = 24 * 60 * 60 * 1000

/** A security notice dismissed comes back after this long. */
export const SECURITY_REMINDER = 3 * DAY

/** What the user dismissed: a release, and when. */
export interface DismissedUpdate {
  version: string
  at: number
}

/** The stored dismissal (possibly missing or from another format), or null. */
export function readDismissed(stored: unknown): DismissedUpdate | null {
  const { version, at } = (stored ?? {}) as Partial<DismissedUpdate>
  return typeof version === 'string' && typeof at === 'number' ? { version, at } : null
}

/** A newer release shows until it is dismissed; a security one shows again after SECURITY_REMINDER. */
export function showUpdateNotice(update: { version: string; security: boolean }, dismissed: DismissedUpdate | null, now: number): boolean {
  if (dismissed?.version !== update.version) return true
  return update.security && now - dismissed.at >= SECURITY_REMINDER
}
