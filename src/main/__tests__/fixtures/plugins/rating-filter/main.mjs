import { serve } from './backend.mjs'
serve({
  'study.rating': (e) => (e.rating === 1 ? { rating: 3 } : null),
  'study.outcome': () => ({ intervalDays: 3, suspend: true })
})
