import { ChevronLeftIcon, ChevronRightIcon, CopyIcon, MinusIcon, PanelLeftIcon, SquareIcon, XIcon } from 'lucide-react'
import { useEffect, useState, type MouseEvent, type ReactNode } from 'react'
import styles from '../css/TopBar.module.css'
import { IconButton } from './ui'
import { hasOwnTitleBar, isMobile, keys } from '../platform'

export interface Crumb {
  label: string
  icon?: ReactNode
  /** Missing for the current page. */
  onClick?: () => void
  /** A space: stands out from the folders and decks around it. */
  space?: boolean
}

/**
 * The bar above every page: back and forward, showing and hiding the sidebar, and where you are.
 * It is also the area to drag the window by, as the window has no title bar of its own. On Linux it is the title
 * bar: it has the buttons to minimize, maximize and close the window (unless `showWindowControls` is false, when the
 * study companion is open and has them), and a double click maximizes it.
 */
export function TopBar({
  crumbs,
  canBack,
  canForward,
  onBack,
  onForward,
  onToggleSidebar,
  sidebarHidden,
  actions,
  showWindowControls = true
}: {
  crumbs: Crumb[]
  canBack: boolean
  canForward: boolean
  onBack: () => void
  onForward: () => void
  /** Missing while studying, when the sidebar cannot be shown. */
  onToggleSidebar?: () => void
  sidebarHidden: boolean
  actions?: ReactNode
  /** Whether the window buttons are here, where the top bar is the title bar (Linux). */
  showWindowControls?: boolean
}) {
  return (
    <header className={`topbar ${styles.header}`} onMouseDown={hasOwnTitleBar ? onTitleBarMouseDown : undefined}>
      <div className="topbar-nav">
        {onToggleSidebar && <IconButton className={styles.toggle} small icon={<PanelLeftIcon size={18} />} title={`${sidebarHidden ? 'Show' : 'Hide'} sidebar${isMobile ? '' : ` (${keys('⌘\\')})`}`} onClick={onToggleSidebar} />}
        <IconButton small icon={<ChevronLeftIcon size={18} />} title={`Back (${keys('⌘[')})`} disabled={!canBack} onClick={onBack} />
        {!isMobile && <IconButton small icon={<ChevronRightIcon size={18} />} title={`Forward (${keys('⌘]')})`} disabled={!canForward} onClick={onForward} />}
      </div>
      <nav className="topbar-crumbs" aria-label="Breadcrumb">
        {crumbs.map((c, i) => (
          <span key={i} className="crumb">
            {i > 0 && <span className="crumb-sep">/</span>}
            {c.onClick ? (
              <button className={`crumb-link ${c.space ? 'crumb-space' : ''}`} onClick={c.onClick} title={c.label}>
                {c.icon}
                <span>{c.label}</span>
              </button>
            ) : (
              <span className={`crumb-current ${c.space ? 'crumb-space' : ''}`} aria-current="page" title={c.label}>
                {c.icon}
                <span>{c.label}</span>
              </span>
            )}
          </span>
        ))}
      </nav>
      {actions && <div className="topbar-actions">{actions}</div>}
      {hasOwnTitleBar && showWindowControls && <WindowControls />}
    </header>
  )
}

/** When the bar was last pressed, to tell a double click. */
let lastPress = 0

/**
 * A double click on the bar itself, not on one of its buttons, maximizes or restores the window (Linux). It is told
 * on the second press, not by `dblclick`: each press on the bar starts moving the window (Electrobun's drag
 * regions), and GTK then hands the mouse to the window manager, so the page never sees the second release.
 */
export function onTitleBarMouseDown(e: MouseEvent) {
  if (e.button !== 0 || (e.target as Element).closest('button, a, input, select, textarea, [role="button"]')) return
  const now = e.timeStamp
  if (now - lastPress < 400) {
    lastPress = 0
    // React's handler runs before the drag regions' listener on the document: no window move for this press
    e.stopPropagation()
    void window.api.toggleMaximizeWindow()
  } else lastPress = now
}

/**
 * Whether the window was maximized when last heard. The buttons start with it when they move between the top bar and
 * the study companion's header, so Restore does not briefly turn into Maximize.
 */
let lastMaximized = false

/**
 * Minimize, maximize or restore, and close: the window buttons where the system's title bar is not shown (Linux).
 * They sit at the right end of the top bar, or of the study companion's header when it is open.
 */
export function WindowControls() {
  const [maximized, setMaximizedState] = useState(lastMaximized)
  const setMaximized = (m: boolean) => {
    lastMaximized = m
    setMaximizedState(m)
  }
  useEffect(() => {
    let current = true
    void window.api.isWindowMaximized().then((m) => current && setMaximized(m))
    const off = window.api.onWindowMaximized(setMaximized)
    return () => {
      current = false
      off()
    }
  }, [])
  return (
    <div className="window-controls">
      <IconButton small icon={<MinusIcon size={18} />} title="Minimize" onClick={() => void window.api.minimizeWindow()} />
      <IconButton
        small
        icon={maximized ? <CopyIcon size={18} /> : <SquareIcon size={18} />}
        title={maximized ? 'Restore' : 'Maximize'}
        onClick={() => void window.api.toggleMaximizeWindow().then(setMaximized)}
      />
      <IconButton small className="window-close" icon={<XIcon size={18} />} title="Close" onClick={() => void window.api.closeWindow()} />
    </div>
  )
}
