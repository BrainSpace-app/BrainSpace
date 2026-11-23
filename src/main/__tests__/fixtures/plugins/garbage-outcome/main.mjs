import { serve } from './backend.mjs'
serve({ 'study.outcome': () => ({ due: 'tomorrow' }) })
