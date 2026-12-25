import { closeSync, copyFileSync, constants, createWriteStream, existsSync, lstatSync, openSync, rmSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, extname, relative, sep } from 'node:path'
import type { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { join } from 'node:path'
import {
  allNotes,
  isReservedName,
  isWithin,
  linkedNote,
  linkTargets,
  movedPath,
  NOTE_EXTENSION,
  NOTE_IMAGE_BYTES,
  NOTE_IMAGE_TYPES,
  noteName,
  parentPath,
  relink,
  type NoteBacklink,
  type NoteDates,
  type NoteEntry,
  type NoteMatch
} from '../shared/notes'
import { conflictName, mergeText } from '../shared/mergeText'
import { writeFileSafely } from './safeWrite'

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

/** The name, or one like it that is allowed here: `checkName` takes it, and Windows can have a file of that name. */
export function safeName(name: string, fallback = 'Untitled'): string {
  const clean = name.replace(/[/\\:*?"<>|]/g, '-').replace(/^[.\s]+|[.\s]+$/g, '') || fallback
  return isReservedName(clean) ? clean.replace(/^[^.]+/, '$&-') : clean
}

/** `extension`: a note's name, which gets ".md" after it, so that a dot at its end is fine. */
function checkName(name: string, extension = false): string {
  const trimmed = name.trim()
  if (!trimmed) throw new Error('Enter a name')
  if (/[/\\:*?"<>|]/.test(trimmed)) throw new Error('A name cannot contain / \\ : * ? " < > |')
  if (trimmed.startsWith('.')) throw new Error('A name cannot start with a dot')
  // such names would not open on Windows, where the folder may be synced to
  if (!extension && trimmed.endsWith('.')) throw new Error('A name cannot end with a dot')
  if (isReservedName(trimmed)) throw new Error(`“${trimmed}” is a name Windows keeps for itself`)
  return trimmed
}

/** A file in the notes folder that is not a note. */
export interface NoteFile {
  path: string
  name: string
  bytes: number
}

export class Notes {
  constructor(readonly root: string) {}

  absolute(path: string): string {
    if (path === '') return this.root
    const parts = path.split('/')
    if (parts.some((part) => part === '' || part === '.' || part === '..' || part.includes('\\') || part.includes('\0')))
      throw new Error(`Not a path in the notes folder: ${path}`)
    const file = join(this.root, ...parts)
    if (!staysInside(file, this.root)) throw new Error(`Not a path in the notes folder: ${path}`)
    return file
  }

  tree(): NoteEntry[] {
    mkdirSync(this.root, { recursive: true })
    return this.list('')
  }

  treeWithoutImageFolders(foldersInUse: readonly string[]): NoteEntry[] {
    mkdirSync(this.root, { recursive: true })
    return this.list('', (folder) => this.holdsOnlyNoteImages(folder) && !foldersInUse.some((used) => isWithin(used, folder)))
  }

  private list(folder: string, hidden: (folder: string) => boolean = () => false): NoteEntry[] {
    const folders: NoteEntry[] = []
    const notes: NoteEntry[] = []
    for (const item of readdirSync(this.absolute(folder), { withFileTypes: true })) {
      if (item.name.startsWith('.')) continue
      const path = folder ? `${folder}/${item.name}` : item.name
      if (item.isDirectory()) {
        if (item.name === ATTACHMENTS && hidden(path)) continue
        folders.push({ kind: 'folder', path, name: item.name, children: this.list(path, hidden) })
      } else if (item.isFile() && item.name.toLowerCase().endsWith(NOTE_EXTENSION))
        notes.push({ kind: 'note', path, name: noteName(item.name) })
    }
    const byName = (a: NoteEntry, b: NoteEntry): number => collator.compare(a.name, b.name)
    return [...folders.sort(byName), ...notes.sort(byName)]
  }

  private holdsOnlyNoteImages(folder: string): boolean {
    const items = readdirSync(this.absolute(folder), { withFileTypes: true }).filter((item) => !item.name.startsWith('.'))
    return items.length > 0 && items.every((item) => item.isFile() && NOTE_IMAGE_EXTENSIONS.has(extname(item.name).toLowerCase()))
  }

  /** The files in a folder and the folders inside it that are not notes, like slides or PDFs, by name. */
  files(folder: string): NoteFile[] {
    const dir = this.absolute(folder)
    if (!existsSync(dir)) return []
    const found: NoteFile[] = []
    for (const item of readdirSync(dir, { withFileTypes: true })) {
      if (item.name.startsWith('.')) continue
      const path = folder ? `${folder}/${item.name}` : item.name
      if (item.isDirectory()) found.push(...this.files(path))
      else if (item.isFile() && !item.name.toLowerCase().endsWith(NOTE_EXTENSION)) found.push({ path, name: item.name, bytes: statSync(`${dir}/${item.name}`).size })
    }
    return found.sort((a, b) => collator.compare(a.path, b.path))
  }

  /** Copies files into a folder; a name that is taken gets a number. Returns their paths. */
  addFiles(folder: string, sources: readonly string[]): string[] {
    return sources.map((source) => this.place(folder, basename(source), (file) => copyFileSync(source, file, constants.COPYFILE_EXCL)))
  }

  /** Writes a file dropped into the app into a folder; a name that is taken gets a number. Returns its path. */
  saveFile(folder: string, name: string, data: Uint8Array): string {
    return this.place(folder, checkName(basename(name)), (file) => writeFileSync(file, data, { flag: 'wx' }))
  }

  /**
   * Writes a file that arrives as a stream (a dropped one, however big) into a folder, as `saveFile` does but never
   * holding it in memory. A file that breaks off half way is removed again. Returns its path.
   */
  async saveStream(folder: string, name: string, body: Readable): Promise<string> {
    const path = this.place(folder, checkName(basename(name)), (file) => closeSync(openSync(file, 'wx')))
    try {
      await pipeline(body, createWriteStream(this.absolute(path)))
    } catch (e) {
      rmSync(this.absolute(path), { force: true })
      throw e
    }
    return path
  }

  private place(folder: string, fileName: string, make: (file: string) => void): string {
    mkdirSync(this.absolute(folder), { recursive: true })
    const ext = extname(fileName)
    const stem = basename(fileName, ext)
    for (let n = 1; ; n++) {
      const name = n === 1 ? `${stem}${ext}` : `${stem} ${n}${ext}`
      const path = folder ? `${folder}/${name}` : name
      if (existsSync(this.absolute(path))) continue
      make(this.absolute(path))
      return path
    }
  }

  read(path: string): string {
    return readFileSync(this.absolute(path), 'utf8')
  }

  /** When the note's file was made and last changed, epoch ms; `created` is null where the system does not keep it. */
  dates(path: string): NoteDates {
    const { birthtimeMs, mtimeMs } = statSync(this.absolute(path))
    return { created: birthtimeMs > 0 ? birthtimeMs : null, modified: mtimeMs }
  }

  /** Saves an existing note; a note that was renamed or deleted meanwhile is not created again. */
  write(path: string, text: string): void {
    const file = this.absolute(path)
    if (!existsSync(file)) throw new Error('This note was moved or deleted')
    writeFileSafely(file, text)
  }

  save(path: string, text: string, base: string, onConflict: () => void = () => {}): string {
    if (!existsSync(this.absolute(path))) throw new Error('This note was moved or deleted')
    const theirs = this.read(path)
    const merged = mergeText(base, text, theirs)
    if (merged === null) {
      const folder = parentPath(path)
      const other = conflictName(path.split('/').at(-1)!, Date.now(), (name) => existsSync(this.absolute(folder ? `${folder}/${name}` : name)))
      writeFileSync(this.absolute(folder ? `${folder}/${other}` : other), theirs, { encoding: 'utf8', flag: 'wx' })
      onConflict()
    }
    const next = merged ?? text
    if (next !== theirs) this.write(path, next)
    return next
  }

  createNote(folder: string, name: string): string {
    return this.create(folder, checkName(name, true) + NOTE_EXTENSION, (file) => writeFileSync(file, '', { flag: 'wx' }))
  }

  createFolder(parent: string, name: string): string {
    return this.create(parent, checkName(name), (file) => mkdirSync(file))
  }

  /** Makes a folder and the folders above it that are not there yet. Returns its path. */
  ensureFolder(path: string): string {
    let at = ''
    for (const part of path.split('/').filter(Boolean)) {
      const next = at ? `${at}/${part}` : part
      const file = this.absolute(next)
      if (!existsSync(file)) this.createFolder(at, part)
      else if (!statSync(file).isDirectory()) throw new Error(`“${next}” is a file, not a folder`)
      at = next
    }
    return at
  }

  private create(folder: string, fileName: string, make: (file: string) => void): string {
    const path = folder ? `${folder}/${fileName}` : fileName
    const file = this.absolute(path)
    mkdirSync(this.root, { recursive: true })
    this.ensureFolder(folder)
    if (existsSync(file)) throw new Error(`“${fileName}” already exists`)
    make(file)
    return path
  }

  rename(path: string, name: string): string {
    const from = this.absolute(path)
    const extension = statSync(from).isFile() ? (/\.[^./]+$/.exec(path)?.[0] ?? '') : ''
    const fileName = checkName(name, extension !== '') + extension
    const folder = parentPath(path)
    const next = folder ? `${folder}/${fileName}` : fileName
    if (next === path) return path
    const to = this.absolute(next)
    // a change of case only is the same file on macOS and Windows
    if (existsSync(to) && next.toLowerCase() !== path.toLowerCase()) throw new Error(`“${fileName}” already exists`)
    this.relocate(path, next)
    return next
  }

  /** Moves a note or folder into `folder` ('' for the top level). Returns its new path. */
  move(path: string, folder: string): string {
    if (parentPath(path) === folder) return path
    if (isWithin(folder, path)) throw new Error('A folder cannot be moved into itself')
    const fileName = path.split('/').at(-1)!
    const next = folder ? `${folder}/${fileName}` : fileName
    if (!statSync(this.absolute(folder)).isDirectory()) throw new Error('That is not a folder')
    if (existsSync(this.absolute(next))) throw new Error(`“${fileName}” already exists there`)
    this.relocate(path, next)
    return next
  }

  /** Moves the file or folder, then points the links in every note at the notes' new places. */
  private relocate(from: string, to: string): void {
    const before = allNotes(this.tree())
    renameSync(this.absolute(from), this.absolute(to))
    for (const note of allNotes(this.tree())) {
      const file = this.absolute(note.path)
      const text = readFileSync(file, 'utf8')
      const next = relink(text, before, (path) => movedPath(path, from, to))
      if (next !== text) writeFileSafely(file, next)
    }
  }

  /** The notes that link to this one, each with the first line that does. */
  backlinks(path: string): NoteBacklink[] {
    const notes = allNotes(this.tree())
    const found: NoteBacklink[] = []
    for (const note of notes) {
      if (note.path === path) continue
      const line = this.read(note.path).split('\n').find((l) => linkTargets(l).some((target) => linkedNote(notes, target)?.path === path))
      if (line !== undefined) found.push({ path: note.path, name: note.name, line: line.trim().slice(0, 200) })
    }
    return found
  }

  /** Notes whose name holds the query, then notes with a line that does; capitals do not matter. */
  search(query: string, limit = 30, folder = ''): NoteMatch[] {
    const needle = query.trim().toLowerCase()
    if (!needle || !existsSync(this.absolute(folder))) return []
    const notes = allNotes(this.list(folder))
    const byName = notes.filter((note) => note.name.toLowerCase().includes(needle))
    const matches: NoteMatch[] = byName.map((note) => ({ path: note.path, name: note.name, line: null, snippet: '' }))
    for (const note of notes) {
      if (matches.length >= limit) break
      if (byName.includes(note)) continue
      const match = firstLineWith(this.read(note.path), needle)
      if (match) matches.push({ path: note.path, name: note.name, ...match })
    }
    return matches.slice(0, limit)
  }

  /** Keeps a pasted image in `attachments` beside the note. Returns its address for the note's Markdown. */
  saveImage(notePath: string, mediaType: string, bytes: Uint8Array, now = new Date()): string {
    const extension = NOTE_IMAGE_TYPES[mediaType]
    if (!extension) throw new Error('Only PNG, JPEG, GIF and WebP images can be added to a note')
    if (bytes.length > NOTE_IMAGE_BYTES) throw new Error('This image is too large for a note')
    const folder = parentPath(notePath)
    const dir = this.absolute(folder ? `${folder}/${ATTACHMENTS}` : ATTACHMENTS)
    mkdirSync(dir, { recursive: true })
    const stamp = now.toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-')
    for (let n = 1; ; n++) {
      const name = `image-${stamp}${n > 1 ? `-${n}` : ''}${extension}`
      if (existsSync(join(dir, name))) continue
      writeFileSync(join(dir, name), bytes, { flag: 'wx' })
      return `${ATTACHMENTS}/${name}`
    }
  }
}

const ATTACHMENTS = 'attachments'
const NOTE_IMAGE_EXTENSIONS = new Set(Object.values(NOTE_IMAGE_TYPES))

function firstLineWith(text: string, needle: string): { line: number; snippet: string } | null {
  const lines = text.split('\n')
  const index = lines.findIndex((l) => l.toLowerCase().includes(needle))
  if (index < 0) return null
  const line = lines[index].trim()
  const at = line.toLowerCase().indexOf(needle)
  const from = Math.max(0, at - 40)
  return { line: index + 1, snippet: (from > 0 ? '…' : '') + line.slice(from, from + 160) }
}

function staysInside(file: string, root: string): boolean {
  try {
    return insideFolder(realPathOf(file), realPathOf(root))
  } catch {
    return false
  }
}

function insideFolder(file: string, folder: string): boolean {
  return file === folder || file.startsWith(folder.endsWith(sep) ? folder : folder + sep)
}

function realPathOf(file: string): string {
  let existing = file
  while (!lstatExists(existing)) {
    const parent = dirname(existing)
    if (parent === existing) return file
    existing = parent
  }
  return join(realpathSync(existing), relative(existing, file))
}

function lstatExists(file: string): boolean {
  try {
    lstatSync(file)
    return true
  } catch {
    return false
  }
}
