// The start check for CI (BRAINSPACE_SMOKE_TEST=1, see main/smoke.ts and renderer/src/smoke.ts): what the window
// reports to the main process once it has loaded.

/** The request the window answers the check with (a channel of the RPC's `invoke`, only in the check). */
export const SMOKE_REPORT_CHANNEL = 'smoke:report'

/** The function the main process calls in the window once it has loaded. */
export const SMOKE_CHECK_FUNCTION = '__brainspaceSmokeCheck'

export interface SmokeReport {
  /** window.api is there, so the bridge to the main process loaded */
  api: boolean
  /** React rendered into #root */
  rendered: boolean
  /** uncaught errors, unhandled rejections, console.error calls and error toasts in the window since it loaded */
  errors: string[]
}
