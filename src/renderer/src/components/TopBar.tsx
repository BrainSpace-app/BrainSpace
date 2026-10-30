import type { ReactNode } from 'react'
import { ChevronIcon, SidebarIcon } from './Icons'
import { IconButton } from './ui'
import { keys } from '../platform'

export interface Crumb {
  label: string
  icon?: ReactNode
  /** Missing for the current page. */
  onClick?: () => void
}

/**
 * The bar above every page: back and forward, showing and hiding the sidebar, and where you are.
 * It is also the area to drag the window by, as the window has no title bar of its own.
 */
export function TopBar({
  crumbs,
  canBack,
  canForward,
  onBack,
  onForward,
  onToggleSidebar,
  sidebarHidden,
  actions
}: {
  crumbs: Crumb[]
  canBack: boolean
  canForward: boolean
  onBack: () => void
  onForward: () => void
  onToggleSidebar: () => void
  sidebarHidden: boolean
  actions?: ReactNode
}) {
  return (
    <header className="topbar">
      <div className="topbar-nav">
        <IconButton small icon={<SidebarIcon />} title={`${sidebarHidden ? 'Show' : 'Hide'} sidebar (${keys('⌘\\')})`} onClick={onToggleSidebar} />
        <IconButton small icon={<ChevronIcon left />} title={`Back (${keys('⌘[')})`} disabled={!canBack} onClick={onBack} />
        <IconButton small icon={<ChevronIcon />} title={`Forward (${keys('⌘]')})`} disabled={!canForward} onClick={onForward} />
      </div>
      <nav className="topbar-crumbs" aria-label="Breadcrumb">
        {crumbs.map((c, i) => (
          <span key={i} className="crumb">
            {i > 0 && <span className="crumb-sep">›</span>}
            {c.onClick ? (
              <button className="crumb-link" onClick={c.onClick} title={c.label}>
                {c.icon}
                <span>{c.label}</span>
              </button>
            ) : (
              <span className="crumb-current" aria-current="page" title={c.label}>
                {c.icon}
                <span>{c.label}</span>
              </span>
            )}
          </span>
        ))}
      </nav>
      {actions && <div className="topbar-actions">{actions}</div>}
    </header>
  )
}
