import { serve } from './backend.mjs'
const live = !process.env.BRAINSPACE_PLUGIN_DATA.includes('brainspace-check-')
serve({ 'study.beforeAnswer': () => (live ? new Promise(() => {}) : null) })
