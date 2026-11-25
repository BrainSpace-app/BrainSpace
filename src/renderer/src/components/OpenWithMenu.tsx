import { AppWindow, Check } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import type { AppInfo } from '../../../shared/api'
import { FILE_MANAGER_TITLE, openWithType, typeLabel, type Opener } from '../openWith'
import { isMac } from '../platform'
import styles from '../css/OpenWithMenu.module.css'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from './shadcn/dropdown-menu'
import { Spinner } from './shadcn/spinner'

const capitalized = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1)

/**
 * The apps a file or folder can be opened with, as Finder's "Open With": the one ticked is what "Open" uses for
 * this type, and the one picked is ticked from then on. `children` is what the menu opens from.
 */
export function OpenWithMenu({
  path,
  folder,
  opener,
  open,
  onOpenChange,
  children
}: {
  path: string
  folder: boolean
  opener: Opener
  open?: boolean
  onOpenChange?: (open: boolean) => void
  children: ReactNode
}) {
  const [shown, setShown] = useState(false)
  const isOpen = open ?? shown
  const [apps, setApps] = useState<AppInfo[] | null>(null)
  useEffect(() => {
    if (!isOpen) return
    let live = true
    setApps(null)
    window.api.noteApps(path).then(
      (list) => live && setApps(list),
      () => live && setApps([])
    )
    return () => {
      live = false
    }
  }, [isOpen, path])

  const chosen = opener.chosen(path, folder)
  const fallback = isMac ? apps?.[0] : undefined
  const others = (apps ?? []).filter((app) => app.path !== fallback?.path && app.path !== chosen?.path)
  const name = path.split('/').at(-1) ?? path
  const kind = typeLabel(openWithType(path, folder))
  const tick = (on: boolean): ReactNode => (on ? <Check /> : <span className={styles.blank} />)
  const iconOf = (app: AppInfo): ReactNode => {
    const icon = app.icon ?? apps?.find((a) => a.path === app.path)?.icon
    return icon ? <img className={styles.appIcon} src={icon} alt="" /> : <AppWindow />
  }
  return (
    <DropdownMenu
      open={isOpen}
      onOpenChange={(next) => {
        setShown(next)
        onOpenChange?.(next)
      }}
    >
      <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
      <DropdownMenuContent align="end" collisionPadding={12} className={styles.menu}>
        <DropdownMenuLabel className={styles.title}>Open “{name}” with</DropdownMenuLabel>
        <div className={styles.apps}>
          <DropdownMenuItem onSelect={() => opener.openDefault(path, folder)}>
            {tick(!chosen)}
            {fallback && iconOf(fallback)}
            {fallback ? `${fallback.name} (default)` : folder ? FILE_MANAGER_TITLE : 'The system’s app for it'}
          </DropdownMenuItem>
          {chosen && chosen.path !== fallback?.path && (
            <DropdownMenuItem onSelect={() => opener.openWith(path, folder, chosen)}>
              {tick(true)}
              {iconOf(chosen)}
              {chosen.name}
            </DropdownMenuItem>
          )}
          {apps === null && (
            <DropdownMenuItem disabled>
              <Spinner /> Looking for apps…
            </DropdownMenuItem>
          )}
          {others.map((app) => (
            <DropdownMenuItem key={app.path} title={app.path} onSelect={() => opener.openWith(path, folder, app)}>
              {tick(false)}
              {iconOf(app)}
              {app.name}
            </DropdownMenuItem>
          ))}
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => opener.chooseAndOpen(path, folder)}>
          <AppWindow /> Other app…
        </DropdownMenuItem>
        <p className={styles.note}>{chosen ? `${capitalized(kind)} open with ${chosen.name}` : `The app you pick opens ${kind} from now on`}</p>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
