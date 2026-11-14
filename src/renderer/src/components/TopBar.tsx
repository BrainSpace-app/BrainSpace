import { Fragment, useEffect, useState, type MouseEvent, type ReactNode } from 'react'
import { ChevronIcon, CloseIcon, MaximizeIcon, MinimizeIcon, RestoreIcon, SidebarIcon } from './Icons'
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from './shadcn/breadcrumb'
import { IconButton } from './ui'
import { hasOwnTitleBar, keys } from '../platform'
import styles from '../css/TopBar.module.css'

export interface Crumb {
  label: string
  icon?: ReactNode
  /** Missing for the current page. */
  onClick?: () => void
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
  /** Missing on pages without a sidebar. */
  onToggleSidebar?: () => void
  sidebarHidden: boolean
  actions?: ReactNode
  /** Whether the window buttons are here, where the top bar is the title bar (Linux). */
  showWindowControls?: boolean
}) {
  return (
    <header className="topbar" onMouseDown={hasOwnTitleBar ? onTitleBarMouseDown : undefined}>
      <div className="topbar-nav">
        {onToggleSidebar && (
          <IconButton small icon={<SidebarIcon />} title={`${sidebarHidden ? 'Show' : 'Hide'} sidebar (${keys('⌘\\')})`} onClick={onToggleSidebar} />
        )}
        <IconButton small icon={<ChevronIcon left />} title={`Back (${keys('⌘[')})`} disabled={!canBack} onClick={onBack} />
        <IconButton small icon={<ChevronIcon />} title={`Forward (${keys('⌘]')})`} disabled={!canForward} onClick={onForward} />
      </div>
      <Breadcrumb className={styles.crumbs}>
        <BreadcrumbList className={styles.list}>
          {crumbs.map((c, i) => (
            <Fragment key={i}>
              {i > 0 && <BreadcrumbSeparator>/</BreadcrumbSeparator>}
              <BreadcrumbItem className={styles.item}>
                {c.onClick ? (
                  <BreadcrumbLink asChild>
                    <button className={styles.link} onClick={c.onClick} title={c.label}>
                      {c.icon}
                      <span>{c.label}</span>
                    </button>
                  </BreadcrumbLink>
                ) : i === crumbs.length - 1 ? (
                  <BreadcrumbPage className={styles.link} title={c.label}>
                    {c.icon}
                    <span>{c.label}</span>
                  </BreadcrumbPage>
                ) : (
                  <span className={styles.link} title={c.label}>
                    {c.icon}
                    <span>{c.label}</span>
                  </span>
                )}
              </BreadcrumbItem>
            </Fragment>
          ))}
        </BreadcrumbList>
      </Breadcrumb>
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
      <IconButton small icon={<MinimizeIcon />} title="Minimize" onClick={() => void window.api.minimizeWindow()} />
      <IconButton
        small
        icon={maximized ? <RestoreIcon /> : <MaximizeIcon />}
        title={maximized ? 'Restore' : 'Maximize'}
        onClick={() => void window.api.toggleMaximizeWindow().then(setMaximized)}
      />
      <IconButton small className="window-close" icon={<CloseIcon />} title="Close" onClick={() => void window.api.closeWindow()} />
    </div>
  )
}
