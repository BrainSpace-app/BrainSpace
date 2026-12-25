export type NoteEntry = NoteFolder | NoteFile

export interface NoteFolder {
  kind: 'folder'
  path: string
  name: string
  children: NoteEntry[]
}

export interface NoteFile {
  kind: 'note'
  path: string
  name: string
}

/** When a note's file was made and last changed, epoch ms; `created` is null where the system does not keep it. */
export interface NoteDates {
  created: number | null
  modified: number
}

/** "today, 14:32", "yesterday, 09:05", or "12 Nov 2026" (in the system's language and format). */
export function noteDate(at: number, now: number, locale?: string): string {
  const day = (t: number): string => new Date(t).toDateString()
  const time = new Date(at).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })
  if (day(at) === day(now)) return `today, ${time}`
  if (day(at) === day(now - 86_400_000)) return `yesterday, ${time}`
  return new Date(at).toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' })
}

export const NOTE_EXTENSION = '.md'

export const noteName = (fileName: string): string =>
  fileName.toLowerCase().endsWith(NOTE_EXTENSION) ? fileName.slice(0, -NOTE_EXTENSION.length) : fileName

export const parentPath = (path: string): string => path.slice(0, Math.max(path.lastIndexOf('/'), 0))

export const isWithin = (path: string, folder: string): boolean => path === folder || path.startsWith(folder + '/')

export const movedPath = (path: string, from: string, to: string): string =>
  isWithin(path, from) ? to + path.slice(from.length) : path

export const foldersIn = (entries: readonly NoteEntry[]): NoteFolder[] =>
  entries.flatMap((entry) => (entry.kind === 'folder' ? [entry, ...foldersIn(entry.children)] : []))

export const allNotes = (entries: NoteEntry[]): NoteFile[] =>
  entries.flatMap((entry) => (entry.kind === 'note' ? [entry] : allNotes(entry.children)))

export const noteCount = (entry: NoteEntry): number =>
  entry.kind === 'note' ? 1 : entry.children.reduce((sum, child) => sum + noteCount(child), 0)

/** A note that links to another, with the line the link is on. */
export interface NoteBacklink {
  path: string
  name: string
  line: string
}

/** A note found by a search: by its name (`line` null) or by a line of its text (`line` counts from 1). */
export interface NoteMatch {
  path: string
  name: string
  line: number | null
  snippet: string
}

/** A `[[link]]`: the note, then an optional `#heading` and `|shown text`. */
const WIKI_LINK = /\[\[([^[\]|#\n]+)((?:#[^[\]|\n]*)?(?:\|[^[\]\n]*)?)\]\]/g

export const wikiLinkText = (text: string): string =>
  text.replace(WIKI_LINK, (_, target: string, rest: string) => rest.includes('|') ? rest.slice(rest.indexOf('|') + 1) : target)

export const plainLine = (markdown: string): string =>
  wikiLinkText(markdown.trim().replace(/^(?:(?:#{1,6}|[-*+])\s+|>\s*)+(?:\[[ xX]\]\s+)?/, ''))
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|~~)(?=\S)(.+?)(?<=\S)\1/g, '$2')
    .replace(/(?<!\w)__(?=\S)(.+?)(?<=\S)__(?!\w)/g, '$1')
    .replace(/(?<![\w*])\*(?=\S)([^*]+)(?<=\S)\*(?![\w*])/g, '$1')
    .replace(/(?<!\w)_(?=\S)([^_]+)(?<=\S)_(?!\w)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .trim()

export function plainMatch(markdown: string, query: string): string {
  const plain = plainLine(markdown)
  return plain.toLowerCase().includes(query.trim().toLowerCase()) ? plain : markdown
}

export function withoutTitle(markdown: string, name: string): string {
  const [heading, title] = /^\s*#[ \t]+(.+)(?:\r?\n|$)/.exec(markdown) ?? []
  return heading !== undefined && plainLine(title).toLowerCase() === name.toLowerCase() ? markdown.slice(heading.length) : markdown
}

export const noteExcerpt = (markdown: string): string => markdown.split('\n').map(plainLine).filter(Boolean).join(' ')

export const linkTargets = (text: string): string[] => [...text.matchAll(WIKI_LINK)].map((match) => match[1].trim())

/** The note a `[[link]]` means: the one at that path in the notes folder, or else one by that name. */
export const linkedNote = (notes: NoteFile[], link: string): NoteFile | undefined => {
  const wanted = noteName(link.trim()).toLowerCase()
  return notes.find((n) => noteName(n.path).toLowerCase() === wanted) ?? notes.find((n) => n.name.toLowerCase() === wanted)
}

/**
 * `text` with its links following the notes that got a new path. `before` is the notes as they were, and `moved`
 * gives a note's path now. A link by name stays a link by name, one by path stays one by path.
 */
export function relink(text: string, before: NoteFile[], moved: (path: string) => string): string {
  return text.replace(WIKI_LINK, (link, target: string, rest: string) => {
    const note = linkedNote(before, target)
    if (!note) return link
    const to = moved(note.path)
    if (to === note.path) return link
    const next = noteName(target.includes('/') ? to : to.split('/').at(-1)!)
    return next.toLowerCase() === noteName(target.trim()).toLowerCase() ? link : `[[${next}${rest}]]`
  })
}

/** Where a note's relative address (an image beside it) is in the notes folder; null when it leaves the folder. */
export function resolveNotePath(notePath: string, relative: string): string | null {
  const parts = parentPath(notePath).split('/').filter(Boolean)
  for (const part of relative.split('/')) {
    if (part === '' || part === '.') continue
    if (part !== '..') parts.push(part)
    else if (parts.pop() === undefined) return null
  }
  return parts.join('/')
}

export const NOTE_IMAGE_TYPES: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/gif': '.gif',
  'image/webp': '.webp'
}
export const NOTE_IMAGE_BYTES = 15 * 1024 * 1024

export const wordCount = (text: string): number => text.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu)?.length ?? 0

/** Names Windows keeps for devices: no file or folder can be called so there, with any extension. */
export const isReservedName = (name: string): boolean => /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(name)

export function nameProblem(name: string, getsExtension = false): string | null {
  const trimmed = name.trim()
  if (!trimmed) return 'Enter a name'
  if (/[/\\:*?"<>|]/.test(trimmed)) return 'A name cannot contain / \\ : * ? " < > |'
  if (trimmed.startsWith('.')) return 'A name cannot start with a dot'
  if (!getsExtension && trimmed.endsWith('.')) return 'A name cannot end with a dot'
  if (isReservedName(trimmed)) return `“${trimmed}” is a name Windows keeps for itself`
  return null
}
