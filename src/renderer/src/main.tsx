import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { loadSettings } from './settings'

// the window's own buttons sit in the top left corner on macOS (see the top bar's styles)
if (navigator.userAgent.includes('Mac')) document.documentElement.dataset.mac = ''
import './styles.css'

// A file dropped outside an editor would otherwise open in the window
for (const type of ['dragover', 'drop'])
  window.addEventListener(type, (e) => {
    if ((e as DragEvent).dataTransfer?.types.includes('Files')) e.preventDefault()
  })

void loadSettings().then(() =>
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>
  )
)
