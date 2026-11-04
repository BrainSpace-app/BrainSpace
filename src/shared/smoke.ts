// The start check for CI (BRAINSPACE_SMOKE_TEST=1, see main/smoke.ts and renderer/src/smoke.ts): what the window
// reports to the main process once it has loaded.

/** The request the window answers the check with (a channel of the RPC's `invoke`, only in the check). */
export const SMOKE_REPORT_CHANNEL = 'smoke:report'

/** The function the main process calls in the window once it has loaded. */
export const SMOKE_CHECK_FUNCTION = '__brainspaceSmokeCheck'

/**
 * Set on the window before any of its scripts run, only in the check (the preload script in main/smoke.ts). Normal
 * sessions do not have it, and renderer/src/smokeCapture.ts then changes nothing.
 */
export const SMOKE_MODE_FLAG = '__brainspaceSmokeTest'

export interface SmokeReport {
  /** window.api is there, so the bridge to the main process loaded */
  api: boolean
  /** React rendered into #root */
  rendered: boolean
  /** uncaught errors, unhandled rejections, console.error calls and error toasts in the window since it loaded */
  errors: string[]
}

/** Any value as text for the report. Never throws: a value that cannot be shown must not become an error itself. */
export function errorText(value: unknown): string {
  try {
    if (value instanceof Error) {
      // WebKit's stack does not hold the message
      const stack = value.stack ?? ''
      return stack.includes(value.message) ? stack : `${String(value)}\n${stack}`
    }
    if (typeof value !== 'object' || value === null) return String(value)
    const seen = new WeakSet<object>()
    const json: string | undefined = JSON.stringify(value, (_key, v: unknown) => {
      if (typeof v === 'bigint') return String(v)
      if (typeof v !== 'object' || v === null) return v
      if (seen.has(v)) return '[seen above]'
      seen.add(v)
      return v
    })
    // a toJSON may return nothing
    return json ?? 'undefined'
  } catch {
    // a throwing getter or toJSON; String() can throw too (Object.create(null))
    try {
      return String(value)
    } catch {
      return '[a value that cannot be shown]'
    }
  }
}
