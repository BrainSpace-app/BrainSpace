// A plug-in that builds on `base-provider`: its handlers ask the base through the host call `plugin.call`.
import { serve } from './backend.mjs'

const backend = serve({
  providers: (prefix) => backend.host('plugin.call', 'base-provider', 'listProviders', prefix),
  undeclared: () => backend.host('plugin.call', 'base-provider', 'secret'),
  unrequired: () => backend.host('plugin.call', 'fake-hooks', 'anything')
})
