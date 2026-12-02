// A plug-in others build on: its script exports `listProviders`, its window module exports `register`. `secret` is not exported.
import { serve } from './backend.mjs'

serve({
  listProviders: (prefix = '') => ['alpha', 'beta'].map((name) => prefix + name),
  secret: () => 'hidden'
})
