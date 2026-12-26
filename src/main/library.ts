import { existsSync, linkSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, watch, writeFileSync, type BigIntStats } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, sep } from 'node:path'
import { CALENDAR_SETTING, readCalendarEvents, relocateCalendar } from '../shared/calendar'
import { isWithin, movedPath, NOTE_EXTENSION, parentPath } from '../shared/notes'
import type { PdfAnnotation } from '../shared/pdfs'
import { SHARED_SPACES_SETTING } from '../shared/sharedSpaces'
import { readSpaces, relocateSpaces } from '../shared/spaces'
import type { ItemKind, LibraryItem } from '../sync/library'
import { safeName, type Notes } from './notes'
import { PdfAnnotations } from './pdfAnnotations'
import { runProgram, type Run } from './runProgram'
import type { Service } from './service'
import { SYNC_FILES_SETTING, SYNC_SETTING, type SyncLibrary } from '../sync/controller'

const SYNCED_SETTINGS = ['deckFolders', 'folderLimits', 'favoriteSpaces', 'spaceDefaults', CALENDAR_SETTING, 'spaces', SHARED_SPACES_SETTING]

const SYSTEM_FILES = new Set(['.DS_Store', '.localized', '.directory'])

const CLOUD_FOLDERS: [RegExp, string][] = [
  [/\/Library\/Mobile Documents\//, 'iCloud Drive'],
  [/\/Dropbox[^/]*\//i, 'Dropbox'],
  [/\/(OneDrive[^/]*)\//i, 'OneDrive'],
  [/\/(Google ?Drive[^/]*|My Drive)\//i, 'Google Drive'],
  [/\/iCloudDrive\//i, 'iCloud Drive'],
  [/\/Nextcloud\//i, 'Nextcloud'],
  [/\/Library\/CloudStorage\//, 'a cloud storage app']
]

export const cloudAppOf = (folder: string): string | null => CLOUD_FOLDERS.find(([pattern]) => pattern.test(folder.split(sep).join('/') + '/'))?.[1] ?? null

export async function documentsInICloud(platform: NodeJS.Platform = process.platform, run: Run = runProgram): Promise<boolean> {
  if (platform !== 'darwin') return false
  try {
    return (await run('defaults', ['read', 'com.apple.finder', 'FXICloudDriveDocuments'])).trim() === '1'
  } catch {
    return false
  }
}

export interface DiskLibraryDeps {
  service: Service
  notes: () => Notes
  trash: (file: string) => Promise<unknown>
}

export class DiskLibrary implements SyncLibrary {
  private iCloudDocuments = false

  constructor(private readonly deps: DiskLibraryDeps) {}

  async detectCloud(detect: () => Promise<boolean> = documentsInICloud): Promise<void> {
    this.iCloudDocuments = await detect()
  }

  cloudApp(): string | null {
    const root = this.root()
    if (this.iCloudDocuments && [join(homedir(), 'Documents'), join(homedir(), 'Desktop')].some((folder) => root.startsWith(folder + sep))) return 'iCloud Drive'
    return cloudAppOf(root)
  }

  root(): string {
    return this.deps.notes().root
  }

  rootId(): string {
    const stats = statSync(this.root(), { bigint: true, throwIfNoEntry: false })
    return `${this.root()}\n${stats?.ino ?? ''}`
  }

  withFiles(): boolean {
    const chosen = this.deps.service.settings()[SYNC_FILES_SETTING]
    return typeof chosen === 'boolean' ? chosen : this.cloudApp() === null
  }

  watchFolder(path: string, changed: () => void): () => void {
    const start = (folder: string, recursive: boolean): (() => void) => {
      try {
        const watcher = watch(join(this.root(), folder), { recursive, persistent: false }, changed)
        watcher.on('error', () => watcher.close())
        return () => watcher.close()
      } catch {
        return () => {}
      }
    }
    const stops = [start(path, true), start('.pdf-annotations', false)]
    return () => stops.forEach((stop) => stop())
  }

  signature(): string {
    const settings = this.deps.service.settings()
    const withFiles = this.withFiles()
    const { items: all, links } = this.scan()
    const items = all.filter((item) => withFiles || item.kind === 'folder')
    const marks = withFiles ? this.annotationFiles() : []
    return JSON.stringify([
      this.root(),
      withFiles,
      existsSync(this.root()),
      SYNCED_SETTINGS.map((key) => settings[key]),
      items.map((item) => (item.kind === 'folder' ? item.path : [item.path, item.modified, item.size])),
      links,
      marks
    ])
  }

  private annotationFiles(): [string, number][] {
    const folder = join(this.root(), '.pdf-annotations')
    if (!existsSync(folder)) return []
    return readdirSync(folder)
      .filter((name) => name.endsWith('.json'))
      .map((name) => [name, statSync(join(folder, name)).mtimeMs])
  }

  private describe(path: string, stats: BigIntStats): LibraryItem | null {
    const kind: ItemKind | null = stats.isDirectory() ? 'folder' : !stats.isFile() ? null : path.toLowerCase().endsWith(NOTE_EXTENSION) ? 'note' : 'file'
    return kind && { path, kind, fileId: stats.ino ? `${stats.dev}-${stats.ino}` : '', modified: Number(stats.mtimeMs), size: kind === 'folder' ? 0 : Number(stats.size) }
  }

  private syncFolder(): string | null {
    const sync = this.deps.service.settings()[SYNC_SETTING] as { cloud?: { target?: { kind?: unknown; path?: unknown } } | null } | undefined
    const target = sync?.cloud?.target
    return target?.kind === 'folder' && typeof target.path === 'string' ? target.path : null
  }

  item(path: string): LibraryItem | null {
    const folder = this.file(parentPath(path))
    const name = basename(path)
    const stats = lstatSync(join(folder, name), { bigint: true, throwIfNoEntry: false })
    const occupied: LibraryItem = { path, kind: 'file', fileId: '', modified: 0, size: 0 }
    if (stats) return this.describe(path, stats) ?? occupied
    return existsSync(join(folder, `.${name}.icloud`)) ? occupied : null
  }

  list(): LibraryItem[] | null {
    return existsSync(this.root()) ? this.scan().items : null
  }

  private scan(): { items: LibraryItem[]; links: string[] } {
    const items: LibraryItem[] = []
    const links: string[] = []
    if (!existsSync(this.root())) return { items, links }
    const syncFolder = this.syncFolder()
    const visit = (folder: string): void => {
      for (const entry of readdirSync(join(this.root(), folder), { withFileTypes: true })) {
        const path = folder ? `${folder}/${entry.name}` : entry.name
        if (entry.isSymbolicLink()) links.push(path)
        if (entry.name.startsWith('.') || (!entry.isDirectory() && !entry.isFile())) continue
        if (join(this.root(), path) === syncFolder) continue
        const stats = statSync(join(this.root(), path), { bigint: true, throwIfNoEntry: false })
        const item = stats && this.describe(path, stats)
        if (!item) continue
        items.push(item)
        if (item.kind === 'folder') visit(path)
      }
    }
    visit('')
    return { items, links }
  }

  nameWorks(name: string): boolean {
    return process.platform !== 'win32' || safeName(name) === name
  }

  private file(path: string): string {
    return this.deps.notes().absolute(path)
  }

  read(path: string): Uint8Array {
    return new Uint8Array(readFileSync(this.file(path)))
  }

  makeFolder(path: string): LibraryItem {
    mkdirSync(this.file(path), { recursive: true })
    return this.item(path)!
  }

  write(path: string, data: Uint8Array, replaces: LibraryItem | null): LibraryItem | null {
    const file = this.file(path)
    const partial = join(dirname(file), `.${crypto.randomUUID()}.tmp`)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(partial, data, { flag: 'wx' })
    try {
      const now = this.item(path)
      if (replaces ? now?.modified !== replaces.modified || now.size !== replaces.size : now) return null
      if (replaces) renameSync(partial, file)
      else this.moveNew(partial, file)
      return this.item(path)
    } finally {
      rmSync(partial, { force: true })
    }
  }

  private moveNew(from: string, to: string): void {
    try {
      linkSync(from, to)
    } catch (e) {
      if (existsSync(to)) throw e
      renameSync(from, to)
    }
  }

  move(from: string, to: string): void {
    renameSync(this.file(from), this.file(to))
  }

  async trash(path: string): Promise<void> {
    const file = this.file(path)
    if (basename(file) && existsSync(file)) await this.deps.trash(file)
  }

  holdsMore(path: string): boolean {
    const folder = this.file(path)
    if (folder === this.syncFolder()) return true
    return readdirSync(folder, { withFileTypes: true }).some((entry) => {
      if (entry.isSymbolicLink()) return true
      if (entry.name.startsWith('.')) return !SYSTEM_FILES.has(entry.name) && !entry.name.startsWith('._')
      return entry.isDirectory() && this.holdsMore(`${path}/${entry.name}`)
    })
  }

  relocate(from: string, to: string): void {
    const { service, notes } = this.deps
    service.relocateDeckFolders(from, to)
    service.relocatePdfRefs(from, to)
    const { spaces, favoriteSpaces, [CALENDAR_SETTING]: calendar } = service.settings()
    if (spaces !== undefined) this.setSetting('spaces', relocateSpaces(readSpaces(spaces), from, to))
    if (Array.isArray(favoriteSpaces)) this.setSetting('favoriteSpaces', favoriteSpaces.map((path: unknown) => (typeof path === 'string' && isWithin(path, from) ? movedPath(path, from, to) : path)))
    if (calendar !== undefined) this.setSetting(CALENDAR_SETTING, relocateCalendar(readCalendarEvents(calendar), from, to))
    const annotations = new PdfAnnotations(notes())
    for (const [path, list] of annotations.all()) {
      if (isWithin(path, from)) annotations.restore([{ path: movedPath(path, from, to), annotations: list }, { path, annotations: [] }])
    }
  }

  settings(): Record<string, unknown> {
    return this.deps.service.settings()
  }

  setSetting(key: string, value: unknown): void {
    this.deps.service.setSetting(key, value)
  }

  annotations(): Map<string, PdfAnnotation[]> {
    return new PdfAnnotations(this.deps.notes()).all()
  }

  setAnnotations(path: string, annotations: PdfAnnotation[]): void {
    new PdfAnnotations(this.deps.notes()).restore([{ path, annotations }])
  }
}
