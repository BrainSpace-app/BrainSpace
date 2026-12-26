import type { AppInfo } from '../../shared/api'
import { isLinux, isMac } from './platform'
import { useSetting } from './settings'
import { errorMessage } from './util'

/** The apps chosen to open things with, by type (`openWithType`), in the setting `openWith`. */
export type OpenWithApps = Record<string, AppInfo>

/**
 * What an app is remembered for: folders, files by their last extension (".h", ".filters"), or by their whole name
 * when they have none, so every Makefile opens alike.
 */
export function openWithType(path: string, folder: boolean): string {
  if (folder) return 'folder'
  const name = (path.split('/').at(-1) ?? path).toLowerCase()
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot) : name
}

/** How a type reads in the menu: "folders", ".h files", "files named makefile". */
export const typeLabel = (type: string): string => (type === 'folder' ? 'folders' : type.startsWith('.') ? `${type} files` : `files named ${type}`)

/** What opens a folder off the Mac when no app is chosen; on the Mac the system names it (Finder). */
export const FILE_MANAGER = isMac ? 'Finder' : isLinux ? 'the file manager' : 'File Explorer'

/** The same at the start of a menu item: "The file manager". */
export const FILE_MANAGER_TITLE = FILE_MANAGER[0].toUpperCase() + FILE_MANAGER.slice(1)

export function readOpenWith(stored: unknown): OpenWithApps {
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return {}
  const out: OpenWithApps = {}
  for (const [type, app] of Object.entries(stored as Record<string, unknown>)) {
    const { path, name } = (app ?? {}) as Partial<AppInfo>
    if (typeof path === 'string' && typeof name === 'string') out[type] = { path, name }
  }
  return out
}

export interface Opener {
  /** The app chosen for this file or folder's type, if one is. */
  chosen(path: string, folder: boolean): AppInfo | undefined
  /** Opens a file with the app chosen for its type, else with the system's app for it. */
  open(path: string): void
  /** Opens with this app, which is used for this type from now on. */
  openWith(path: string, folder: boolean, app: AppInfo): void
  /** Opens with the system's app, which is used for this type again from now on. */
  openDefault(path: string, folder: boolean): void
  /** Asks for an app, then opens with it and keeps it for this type. */
  chooseAndOpen(path: string, folder: boolean): void
}

/** Opens files and folders of the notes folder with the apps the user chose for their types, and remembers them. */
export function useOpener(onError: (message: string) => void): Opener {
  const [apps, setApps] = useSetting('openWith', readOpenWith)
  const fail = (e: unknown): void => onError(errorMessage(e))
  const keep = (type: string, app: AppInfo | null): void =>
    setApps((now) => {
      const next = { ...now }
      if (app) next[type] = { path: app.path, name: app.name }
      else delete next[type]
      return next
    })
  const openWith = (path: string, folder: boolean, app: AppInfo): void => {
    keep(openWithType(path, folder), app)
    window.api.openNoteWith(path, app.path).catch(fail)
  }
  return {
    chosen: (path, folder) => apps[openWithType(path, folder)],
    open: (path) => {
      const app = apps[openWithType(path, false)]
      ;(app ? window.api.openNoteWith(path, app.path) : window.api.openNoteFile(path)).catch(fail)
    },
    openWith,
    openDefault: (path, folder) => {
      keep(openWithType(path, folder), null)
      window.api.openNoteFile(path).catch(fail)
    },
    chooseAndOpen: (path, folder) =>
      void window.api.chooseApp().then((app) => app && openWith(path, folder, app), fail)
  }
}
