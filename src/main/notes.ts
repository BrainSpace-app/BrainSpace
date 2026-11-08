import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { NOTE_EXTENSION, noteName, parentPath, type NoteEntry } from '../shared/notes'

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

function checkName(name: string): string {
  const trimmed = name.trim()
  if (!trimmed) throw new Error('Enter a name')
  if (/[/\\:*?"<>|]/.test(trimmed)) throw new Error('A name cannot contain / \\ : * ? " < > |')
  if (trimmed.startsWith('.')) throw new Error('A name cannot start with a dot')
  return trimmed
}

export class Notes {
  constructor(readonly root: string) {}

  absolute(path: string): string {
    if (path === '') return this.root
    const parts = path.split('/')
    if (parts.some((part) => part === '' || part === '.' || part === '..' || part.includes('\\')))
      throw new Error(`Not a path in the notes folder: ${path}`)
    return join(this.root, ...parts)
  }

  tree(): NoteEntry[] {
    mkdirSync(this.root, { recursive: true })
    return this.list('')
  }

  private list(folder: string): NoteEntry[] {
    const folders: NoteEntry[] = []
    const notes: NoteEntry[] = []
    for (const item of readdirSync(this.absolute(folder), { withFileTypes: true })) {
      if (item.name.startsWith('.')) continue
      const path = folder ? `${folder}/${item.name}` : item.name
      if (item.isDirectory()) folders.push({ kind: 'folder', path, name: item.name, children: this.list(path) })
      else if (item.isFile() && item.name.toLowerCase().endsWith(NOTE_EXTENSION))
        notes.push({ kind: 'note', path, name: noteName(item.name) })
    }
    const byName = (a: NoteEntry, b: NoteEntry): number => collator.compare(a.name, b.name)
    return [...folders.sort(byName), ...notes.sort(byName)]
  }

  read(path: string): string {
    return readFileSync(this.absolute(path), 'utf8')
  }

  /** Saves an existing note; a note that was renamed or deleted meanwhile is not created again. */
  write(path: string, text: string): void {
    const file = this.absolute(path)
    if (!existsSync(file)) throw new Error('This note was moved or deleted')
    writeFileSync(file, text, 'utf8')
  }

  createNote(folder: string, name: string): string {
    return this.create(folder, checkName(name) + NOTE_EXTENSION, (file) => writeFileSync(file, '', { flag: 'wx' }))
  }

  createFolder(parent: string, name: string): string {
    return this.create(parent, checkName(name), (file) => mkdirSync(file))
  }

  private create(folder: string, fileName: string, make: (file: string) => void): string {
    const path = folder ? `${folder}/${fileName}` : fileName
    const file = this.absolute(path)
    mkdirSync(this.absolute(folder), { recursive: true })
    if (existsSync(file)) throw new Error(`“${fileName}” already exists`)
    make(file)
    return path
  }

  rename(path: string, name: string): string {
    const from = this.absolute(path)
    const isNote = statSync(from).isFile()
    const fileName = checkName(name) + (isNote ? NOTE_EXTENSION : '')
    const folder = parentPath(path)
    const next = folder ? `${folder}/${fileName}` : fileName
    if (next === path) return path
    const to = this.absolute(next)
    // a change of case only is the same file on macOS and Windows
    if (existsSync(to) && next.toLowerCase() !== path.toLowerCase()) throw new Error(`“${fileName}” already exists`)
    renameSync(from, to)
    return next
  }
}
