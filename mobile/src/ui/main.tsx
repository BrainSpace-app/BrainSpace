import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { setMediaBase } from '../../../src/shared/api'
import { loadSettings } from '../../../src/renderer/src/settings'
import { api } from '../bridge'
import { App } from './App'
import '../../../src/renderer/src/styles.css'
import '../../../src/renderer/src/css/shadcnBase.module.css'
import './css/app.css'

window.api = api
// the desktop window's parts shown here (sync settings, the deck file import) have their phone layout under it
document.documentElement.dataset.mobile = ''

void Promise.all([api.mediaBase().then(setMediaBase), loadSettings()]).then(() =>
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>
  )
)
