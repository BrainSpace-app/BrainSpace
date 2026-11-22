import { serve } from './backend.mjs'
const live = !process.env.BRAINSPACE_PLUGIN_DATA.includes('brainspace-check-')
serve({ 'study.afterAnswer': () => { if (live) process.exit(1) } })
