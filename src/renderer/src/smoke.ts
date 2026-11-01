// first, before the bridge and what it imports
import { smokeErrors, smokeMode } from './smokeCapture'
import { SMOKE_CHECK_FUNCTION, SMOKE_REPORT_CHANNEL, type SmokeReport } from '../../shared/smoke'
import { call } from './bridge'

// The window's part of the start check (see main/smoke.ts): answers the main process's question once the page has
// loaded. Only in the check; smokeCapture.ts collects the errors.

if (smokeMode)
  Object.assign(window, {
    [SMOKE_CHECK_FUNCTION]: () => {
      const report: SmokeReport = {
        api: typeof window.api === 'object',
        rendered: (document.getElementById('root')?.childElementCount ?? 0) > 0,
        errors: smokeErrors
      }
      void call(SMOKE_REPORT_CHANNEL)(report)
    }
  })
