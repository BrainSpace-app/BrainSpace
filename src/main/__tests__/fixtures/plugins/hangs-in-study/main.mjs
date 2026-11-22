import { serve } from './backend.mjs'
serve({ 'study.afterAnswer': () => new Promise(() => {}) })
