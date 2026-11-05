import { errorText, SMOKE_MODE_FLAG } from '../../shared/smoke'

// The first code to run in the window (see smoke.ts): collects its errors for the start check, so it imports nothing
// that could fail before it. Outside the check it changes nothing.

export const smokeMode = (window as unknown as Record<string, unknown>)[SMOKE_MODE_FLAG] === true

/** Uncaught errors, unhandled rejections and console.error calls so far. */
export const smokeErrors: string[] = []

if (smokeMode) {
  window.addEventListener('error', (e) =>
    smokeErrors.push(`uncaught: ${errorText(e.error ?? e.message)} (${e.filename}:${e.lineno})`)
  )
  window.addEventListener('unhandledrejection', (e) => smokeErrors.push(`unhandled rejection: ${errorText(e.reason)}`))
  const consoleError = console.error.bind(console)
  console.error = (...args: unknown[]) => {
    if (smokeErrors.length < 50) smokeErrors.push(`console.error: ${args.map(errorText).join(' ')}`)
    consoleError(...args)
  }
}
