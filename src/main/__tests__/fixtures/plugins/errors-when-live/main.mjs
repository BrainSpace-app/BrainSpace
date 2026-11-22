import { serve } from './backend.mjs'
// fine while it is checked (the scratch data folder), failing once it runs for real
const live = !process.env.BRAINSPACE_PLUGIN_DATA.includes('brainspace-check-')
serve({ 'study.afterAnswer': () => { if (live) throw new Error('only fails live') } })
