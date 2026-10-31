import { SMOKE_CHECK_FUNCTION, SMOKE_REPORT_CHANNEL, type SmokeReport } from '../../shared/smoke'
import { call } from './bridge'

// The window's part of the start check (see main/smoke.ts): collects errors from the start, and answers the main
// process's question once the page has loaded. Outside the check nobody asks, and the list stays empty.

const errors: string[] = []
const text = (value: unknown): string =>
  value instanceof Error ? (value.stack ?? value.message) : typeof value === 'string' ? value : JSON.stringify(value)

window.addEventListener('error', (e) => errors.push(`uncaught: ${text(e.error ?? e.message)} (${e.filename}:${e.lineno})`))
window.addEventListener('unhandledrejection', (e) => errors.push(`unhandled rejection: ${text(e.reason)}`))
const consoleError = console.error.bind(console)
console.error = (...args: unknown[]) => {
  if (errors.length < 50) errors.push(`console.error: ${args.map(text).join(' ')}`)
  consoleError(...args)
}

Object.assign(window, {
  [SMOKE_CHECK_FUNCTION]: () => {
    const report: SmokeReport = {
      api: typeof window.api === 'object',
      rendered: (document.getElementById('root')?.childElementCount ?? 0) > 0,
      errors
    }
    void call(SMOKE_REPORT_CHANNEL)(report)
  }
})
