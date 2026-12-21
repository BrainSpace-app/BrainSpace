import { existsSync, linkSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync, type BigIntStats } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, sep } from 'node:path'
import { CALENDAR_SETTING } from '../shared/calendar'
import { NOTE_EXTENSION } from '../shared/notes'
import type { PdfAnnotation } from '../shared/pdfs'
import type { ItemKind, LibraryHost, LibraryItem } from '../sync/library'
import { safeName, type Notes } from './notes'
import { PdfAnnotations } from './pdfAnnotations'
import { runProgram, type Run } from './runProgram'
import type { Service } from './service'
import { SYNC_SETTING } from './sync'

export const SYNC_FILES_SETTING = 'syncFiles'
const SYNCED_SETTINGS = ['deckFolders', 'folderLimits', 'favoriteSpaces', 'spaceDefaults', CALENDAR_SETTING, 'spaces']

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

export class DiskLibrary implements LibraryHost {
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

  signature(): string {
    const settings = this.deps.service.settings()
    const withFiles = this.withFiles()
    const items = (this.list() ?? []).filter((item) => withFiles || item.kind === 'folder')
    const marks = withFiles ? this.annotationFiles() : []
    return JSON.stringify([
      this.root(),
      withFiles,
      existsSync(this.root()),
      SYNCED_SETTINGS.map((key) => settings[key]),
      items.map((item) => (item.kind === 'folder' ? item.path : [item.path, item.modified, item.size])),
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
    const stats = statSync(this.file(path), { bigint: true, throwIfNoEntry: false })
    return stats ? this.describe(path, stats) : null
  }

  list(): LibraryItem[] | null {
    if (!existsSync(this.root())) return null
    const found: LibraryItem[] = []
    const syncFolder = this.syncFolder()
    const visit = (folder: string): void => {
      for (const entry of readdirSync(join(this.root(), folder), { withFileTypes: true })) {
        if (entry.name.startsWith('.') || (!entry.isDirectory() && !entry.isFile())) continue
        const path = folder ? `${folder}/${entry.name}` : entry.name
        if (join(this.root(), path) === syncFolder) continue
        const stats = statSync(join(this.root(), path), { bigint: true, throwIfNoEntry: false })
        const item = stats && this.describe(path, stats)
        if (!item) continue
        found.push(item)
        if (item.kind === 'folder') visit(path)
      }
    }
    visit('')
    return found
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
