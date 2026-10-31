import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { setMediaBase } from '../../shared/api'
import { App } from './App'
import { api } from './bridge'
import { loadSettings } from './settings'

// the main process's API, which the whole UI uses as window.api
window.api = api

// the window's own buttons sit in the top left corner on macOS (see the top bar's styles)
if (navigator.userAgent.includes('Mac')) document.documentElement.dataset.mac = ''
import './styles.css'

// A file dropped outside an editor would otherwise open in the window
for (const type of ['dragover', 'drop'])
  window.addEventListener(type, (e) => {
    if ((e as DragEvent).dataTransfer?.types.includes('Files')) e.preventDefault()
  })

// card images are served by the main process; where, it says first
void Promise.all([api.mediaBase().then(setMediaBase), loadSettings()]).then(() =>
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>
  )
)
