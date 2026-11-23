import { serve } from './backend.mjs'
serve({ 'study.beforeAnswer': () => { throw new Error('exploded') } })
