import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { setMediaBase } from '../../../src/shared/api'
import { loadSettings } from '../../../src/renderer/src/settings'
import { api } from '../bridge'
import { App } from './App'
import '../../../src/renderer/src/styles.css'
import '../../../src/renderer/src/shadcnBase.css'
import './css/app.css'

window.api = api
// the desktop window's parts shown here (sync settings, the deck file import) have their phone layout under it
document.documentElement.dataset.mobile = ''

const loadMediaBase = (): Promise<void> =>
  api
    .mediaBase()
    .then(setMediaBase)
    .catch((e: unknown) => console.error('finding the media folder', e))

const loadSettingsOrDefaults = (): Promise<void> =>
  loadSettings().catch((e: unknown) => console.error('reading the settings', e))

void Promise.all([loadMediaBase(), loadSettingsOrDefaults()]).then(() =>
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>
  )
)
