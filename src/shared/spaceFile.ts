import { inSpace, readCalendarEvents, type CalendarEvent, type EventOf } from './calendar'
import { isExam } from './exam'
import { isWithin } from './notes'
import type { PdfAnnotation } from './pdfs'
import { readSpaces, type Space, type SpaceModule } from './spaces'

// Space files (.bsspace): a space or a plain folder with everything in it, to share or to move to another device. A zip
// with manifest.json, decks/<n>.bsdeck (each deck of the folder as a deck file), decks.json (which folder each one was
// filed in), files/… (the notes and files of the folder), dirs.json (its folders, also the empty ones), spaces.json (the
// pages of the spaces in it), annotations.json (what was marked in its PDFs) and media/… (the pictures of its image modules). See docs/space-format.md. Every later
// version of BrainSpace must read every earlier file.

export const SPACE_FORMAT = 'brainspace-space'
/** The version this BrainSpace writes. Raise it when the format gains something; old files must still import. */
export const SPACE_FORMAT_VERSION = 2
export const SPACE_EXTENSION = 'bsspace'
/** The kinds of files BrainSpace can import into a folder. */
export const IMPORT_EXTENSIONS = ['bsdeck', SPACE_EXTENSION, 'apkg', 'colpkg'] as const

export const isImportable = (name: string): boolean => IMPORT_EXTENSIONS.some((ext) => name.toLowerCase().endsWith(`.${ext}`))

export interface SpaceFileManifest {
  format: typeof SPACE_FORMAT
  version: number
  /** The oldest format version that can read this file's essentials. */
  compatible: number
  /** The BrainSpace version that wrote it. */
  app: string
  /** Epoch ms. */
  exportedAt: number
  /** The folder's name; the import makes a folder of that name. */
  name: string
  /** Where the folder was in the notes folder it came from: the references to PDFs in notes and cards hold such paths. */
  path: string
  /** Whether the exported folder itself is a space; folders in it can be spaces either way. */
  kind: 'space' | 'folder'
  decks: number
  notes: number
  files: number
}

/** Where a deck of the file was filed: the folder below the exported one ('' for the exported folder itself). */
export interface SpaceFileDeck {
  file: string
  folder: string
}

/** The page of a space in the file: its folder below the exported one ('' for the exported folder itself). */
export interface SpaceFileSpace {
  folder: string
  space: FileSpace
  exams?: SpaceFileExam[]
}

export type SpaceFileExam = Pick<EventOf<'exam'>, 'id' | 'title' | 'date' | 'time' | 'room'>

const asFileExam = ({ id, title, date, time, room }: EventOf<'exam'>): SpaceFileExam => ({ id, title, date, time, room })

export const toFileExams = (events: CalendarEvent[], space: string): SpaceFileExam[] => inSpace(events, space).filter(isExam).map(asFileExam)

export const readFileExams = (raw: unknown): SpaceFileExam[] =>
  readCalendarEvents((Array.isArray(raw) ? raw : []).map((e) => ({ ...(e as object), kind: 'exam', space: null }))).filter(isExam).map(asFileExam)

export function withExamIds(space: Space, ids: ReadonlyMap<string, string>): Space {
  return {
    ...space,
    groups: space.groups.map((g) => ({
      ...g,
      modules: g.modules.map((m) => {
        if (m.kind !== 'exam') return m
        const { eventId, ...rest } = m
        const linked = eventId === undefined ? undefined : ids.get(eventId)
        return linked === undefined ? rest : { ...rest, date: null, eventId: linked }
      })
    }))
  }
}

/** What was marked in a PDF of the file, by its path below the exported folder. */
export interface SpaceFileAnnotations {
  pdf: string
  annotations: PdfAnnotation[]
}

/** A space as the file keeps it: modules point at decks by their place in the file, at folders, notes and files by paths below the exported folder, and at pictures by their name in `media/`. */
type FileModule = { id: string; w: number; collapsed: boolean } & (
  | { kind: 'deck'; deck: number }
  | { kind: 'folder' | 'note' | 'file'; path: string }
  | { kind: 'image'; image: string | null; size: string }
  | { kind: Exclude<SpaceModule['kind'], 'deck' | 'folder' | 'note' | 'file' | 'image'>; [key: string]: unknown }
)
export interface FileSpace extends Omit<Space, 'groups' | 'seen'> {
  groups: { id: string; title: string; collapsed: boolean; modules: FileModule[] }[]
}

/** The path below `root`, or null when `path` is not in it; '' for the root itself. */
export const below = (root: string, path: string): string | null => (isWithin(path, root) ? path.slice(root.length).replace(/^\//, '') : null)

/**
 * The space made independent of where it is: decks become their index in `deckIndex`, paths become relative to `root`, and
 * pictures become the names `imageKey` gives them. Modules that point at something that is not in the file are left out.
 */
export function toFileSpace(space: Space, root: string, deckIndex: ReadonlyMap<number, number>, imageKey: (image: string) => string | null): FileSpace {
  const { seen: _seen, ...page } = space
  return {
    ...page,
    groups: space.groups.map(({ private: _private, ...group }) => ({
      ...group,
      modules: group.modules.flatMap(({ private: _hidden, ...m }): FileModule[] => {
        const base = { id: m.id, w: m.w, collapsed: m.collapsed }
        if (m.kind === 'deck') return deckIndex.has(m.deckId) ? [{ ...base, kind: 'deck', deck: deckIndex.get(m.deckId)! }] : []
        if (m.kind === 'folder' || m.kind === 'note' || m.kind === 'file') {
          const rel = below(root, m.path)
          return rel === null ? [] : [{ ...base, kind: m.kind, path: rel }]
        }
        if (m.kind === 'image') return [{ ...base, kind: 'image', image: m.image ? imageKey(m.image) : null, size: m.size }]
        return [{ ...m }]
      })
    }))
  }
}

/**
 * The space of a file as it is in this app: decks by the ids `deckId` gives, paths as `pathOf` gives them, pictures by the
 * names `imageName` gives (saved from the file). What cannot be read, or points at something that did not come in, is left out.
 */
export function fromFileSpace(raw: unknown, pathOf: (rel: string) => string | null, deckId: (index: number) => number | null, imageName: (key: string) => string | null): Space | null {
  if (!raw || typeof raw !== 'object') return null
  const groups = Array.isArray((raw as { groups?: unknown }).groups) ? ((raw as { groups: unknown[] }).groups) : []
  const converted = groups.map((g) => {
    const group = (g && typeof g === 'object' ? g : {}) as Record<string, unknown>
    const modules = (Array.isArray(group.modules) ? group.modules : []).flatMap((m: unknown): unknown[] => {
      const mod = (m && typeof m === 'object' ? m : {}) as Record<string, unknown>
      if (mod.kind === 'deck') {
        const id = typeof mod.deck === 'number' ? deckId(mod.deck) : null
        return id === null ? [] : [{ ...mod, deckId: id, deck: undefined }]
      }
      if (mod.kind === 'folder' || mod.kind === 'note' || mod.kind === 'file') {
        const path = typeof mod.path === 'string' ? pathOf(mod.path) : null
        return path === null ? [] : [{ ...mod, path }]
      }
      if (mod.kind === 'image') {
        const name = typeof mod.image === 'string' ? imageName(mod.image) : null
        return [{ ...mod, image: name }]
      }
      return [mod]
    })
    return { ...group, modules }
  })
  // readSpaces keeps only what it understands: colors, patterns, icon and the modules of the kinds it knows
  return readSpaces({ at: { ...(raw), seen: undefined, groups: converted } }).at ?? null
}

/** What importing a file into a folder made: the window says it, and takes it back with `undoToken` and `folder`. */
export interface ImportedIntoFolder {
  kind: 'deck' | 'space' | 'anki'
  /** What was imported, for the message: the deck's, the space's or the package's name. */
  name: string
  /** The folder it went into ('' for the top level). */
  into: string
  /** For a space or folder file: the folder it made. */
  folder: string | null
  /** Whether that folder is a space now. */
  isSpace: boolean
  deckIds: number[]
  /** Cards that came in. */
  cards: number
  /** How many of the decks were here before: they stay in the folders they are in. */
  stayed: number
  /** `undoChange` takes back the decks and spaces of the import with this; null when it cannot be taken back. */
  undoToken: number | null
  /** Things that did not come in, with the reason, for the message. */
  skipped: string[]
}
