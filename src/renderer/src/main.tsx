// first, so the start check sees errors from the start (smokeCapture.ts)
import './smoke'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { setMediaBase } from '../../shared/api'
import { App } from './App'
import { api } from './bridge'
import { isLinux, isMac, isMobile, setOwnTitleBar } from './platform'
import { loadSettings } from './settings'

// the main process's API, which the whole UI uses as window.api
window.api = api

// the window's own buttons sit in the top left corner on macOS (see the top bar's styles)
if (isMac) document.documentElement.dataset.mac = ''
// Linux draws the window with WebKitGTK, which scrolls slowly under blur and large shadows (see styles.css)
else if (isLinux) document.documentElement.dataset.linux = ''
// the mobile app: phone layout and touch (see mobile/src/mobile.css)
else if (isMobile) {
  document.documentElement.dataset.mobile = ''
  // the on-screen keyboard's height, which the page does not shrink by on iOS: dialogs keep their buttons above it
  const viewport = window.visualViewport
  const onResize = (): void => {
    const covered = viewport ? Math.max(0, Math.round(window.innerHeight - viewport.height - viewport.offsetTop)) : 0
    document.documentElement.style.setProperty('--keyboard', `${covered}px`)
    if (covered > 80) document.documentElement.dataset.keyboard = ''
    else delete document.documentElement.dataset.keyboard
  }
  viewport?.addEventListener('resize', onResize)
  viewport?.addEventListener('scroll', onResize)
}
import './styles.css'
import './css/shadcnBase.module.css'

// A file dropped outside an editor would otherwise open in the window
for (const type of ['dragover', 'drop'])
  window.addEventListener(type, (e) => {
    if ((e as DragEvent).dataTransfer?.types.includes('Files')) e.preventDefault()
  })

// Electrobun always turns on the webview's developer extras, so its own right-click menu offers Inspect Element.
// The app's right-click menus are its own (RowMenu.tsx); the built app keeps the webview's closed.
if (!import.meta.env.DEV) window.addEventListener('contextmenu', (e) => e.preventDefault())

// WKWebView passes keys the page does not mark as handled on to macOS, which answers with the system beep (e.g.
// 1–4 or Escape while studying). Outside text fields, letters, digits and Escape count as handled, as in
// Chromium; keys with their own effect (space, tab, arrows, Enter on a button) keep it.
window.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey) return
  const target = e.target as HTMLElement
  if (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return
  // A dialog dismisses itself on Escape only when the key is still unhandled
  if (e.key === 'Escape' && document.querySelector('[role="dialog"], [role="menu"]')) return
  const plain = (e.key.length === 1 && e.key !== ' ') || e.key === 'Escape'
  // Enter on a button or link presses it; with nothing focused it has nothing to do
  if (plain || (e.key === 'Enter' && target === document.body)) e.preventDefault()
  // capture: dialogs stop their keys from reaching the window
}, true)

// card images are served by the main process; where, it says first
// and whether the top bar is the title bar (Linux)
void Promise.all([api.mediaBase().then(setMediaBase), api.ownTitleBar().then(setOwnTitleBar), loadSettings()]).then(() =>
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>
  )
)
