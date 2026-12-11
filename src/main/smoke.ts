import type { BrowserView } from 'electrobun/main'
import { existsSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import type { PluginInfo } from '../shared/plugins'
import { SMOKE_CHECK_FUNCTION, SMOKE_MODE_FLAG, type SmokeReport } from '../shared/smoke'

/**
 * Start check for CI (BRAINSPACE_SMOKE_TEST=1, see scripts/smoke.mjs): once the window has loaded
 * (dom-ready), asks it whether the UI rendered without errors (renderer/src/smoke.ts answers through the RPC),
 * checks that the database file exists, then quits with exit code 0 or 1. process.exit goes through Electrobun's
 * quit, so the before-quit cleanup in index.ts runs.
 *
 * The result is also written to smoke-result.json in the data folder: the main process runs in a worker of
 * Electrobun's launcher, and when that worker dies before it has seen the handlers below, the launcher still quits
 * with exit code 0. Without the file the check has failed.
 */
export const smokeTest = process.env.BRAINSPACE_SMOKE_TEST === '1'

/**
 * Tells the window it is in the check. A preload script, because it runs before the page's scripts, so
 * renderer/src/smokeCapture.ts can collect errors from the start; if it ever stops doing so, the window does not
 * answer and the check fails.
 */
export const smokePreload = `window.${SMOKE_MODE_FLAG} = true`

const TIMEOUT_MS = 60_000
// time for React to render and the first RPC calls to answer after the load event
const SETTLE_MS = 2_000
// the window answers right away; longer means its bridge or the check did not load
const ANSWER_MS = 10_000
// the plug-in that scripts/smoke.mjs installed is checked first and loaded by the window after that
const PLUGIN_MS = 20_000

const smokePlugin = process.env.BRAINSPACE_SMOKE_PLUGIN

const errors: string[] = []
let finished = false
let databasePath = ''
let listPlugins: () => PluginInfo[] = () => []
let answerTimer: ReturnType<typeof setTimeout> | undefined

function finish(): void {
  if (finished) return
  finished = true
  if (databasePath && !existsSync(databasePath)) errors.push(`database missing: ${databasePath}`)
  for (const e of errors) console.error(`[smoke] ${e}`)
  console.log(`[smoke] database: ${databasePath}`)
  console.log(`[smoke] ${errors.length ? 'FAILED' : 'OK'}`)
  if (databasePath)
    writeFileSync(join(dirname(databasePath), 'smoke-result.json'), JSON.stringify({ ok: !errors.length, errors }, null, 2))
  // the quit is held for the shutdown in index.ts, which quits again with this code
  process.exitCode = errors.length ? 1 : 0
  process.exit(process.exitCode)
}

// Fails on main-process errors and on a stuck start. Here at the top level, because index.ts imports this module
// first: its other imports' top-level code runs before any code of index.ts.
if (smokeTest) {
  const fail = (what: string) => (e: unknown) => {
    errors.push(`${what}: ${e instanceof Error ? e.stack : String(e)}`)
    finish()
  }
  process.on('uncaughtException', fail('uncaught exception in main'))
  process.on('unhandledRejection', fail('unhandled rejection in main'))
  setTimeout(() => {
    errors.push(`the window did not load within ${TIMEOUT_MS / 1000} s`)
    finish()
  }, TIMEOUT_MS).unref()
}

/** Watches the window and asks it for its report once it has loaded. */
export function watchSmokeTest(webview: BrowserView, database: string, plugins: () => PluginInfo[]): void {
  databasePath = database
  listPlugins = plugins
  let asked = false
  webview.on('dom-ready', () => {
    if (asked) return
    asked = true
    setTimeout(() => {
      webview.executeJavascript(`window.${SMOKE_CHECK_FUNCTION}?.()`)
      answerTimer = setTimeout(() => {
        errors.push(`the window did not answer within ${ANSWER_MS / 1000} s (its scripts did not load)`)
        finish()
      }, ANSWER_MS)
    }, SETTLE_MS)
  })
}

/** The window loaded the plug-in's module and styles (they come through the window's content security policy). */
async function waitForSmokePlugin(id: string): Promise<void> {
  const find = (): PluginInfo | undefined => listPlugins().find((p) => p.id === id)
  const loaded = (): boolean => find()?.status === 'ok' && !!find()?.check?.steps.some((s) => s.name === 'window' && s.ok)
  for (let waited = 0; waited < PLUGIN_MS && !loaded() && find()?.status !== 'failed'; waited += 200) await sleep(200)
  if (loaded()) return
  const info = find()
  errors.push(`the plug-in ${id} did not load in the window: ${info ? `${info.status}${info.check?.error ? `, ${info.check.error}` : ''}` : 'not found'}`)
}

/** The window's answer (the RPC channel SMOKE_REPORT_CHANNEL). */
export function smokeReport(report: SmokeReport): void {
  clearTimeout(answerTimer)
  if (!report.api) errors.push('window.api is missing')
  if (!report.rendered) errors.push('the UI did not render into #root')
  for (const e of report.errors) errors.push(`window: ${e}`)
  void (smokePlugin ? waitForSmokePlugin(smokePlugin) : Promise.resolve()).then(finish)
}
