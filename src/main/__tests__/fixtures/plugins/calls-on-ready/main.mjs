// Asks the base plug-in as soon as it is told the app is ready, and does not catch the answer.
import { serve } from './backend.mjs'

const backend = serve({
  'app.ready': () => backend.host('plugin.call', 'base-provider', 'listProviders')
})
