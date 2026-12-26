import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { extname } from 'node:path'
import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate'
import type { DeckInfo } from '../shared/api'
import { contentTree, decksBelow, findFolderNode } from '../shared/folders'
import {
  SPACE_FORMAT,
  SPACE_FORMAT_VERSION,
  below,
  fromFileSpace,
  readFileExams,
  toFileExams,
  toFileSpace,
  withExamIds,
  type ImportedIntoFolder,
  type SpaceFileAnnotations,
  type SpaceFileDeck,
  type SpaceFileExam,
  type SpaceFileSpace,
  type SpaceFileManifest
} from '../shared/spaceFile'
import { NOTE_EXTENSION, noteName, parentPath, relink, type NoteFile } from '../shared/notes'
import { isPdfPath, pdfName, readPdfAnnotations, relinkPdfRefs, type PdfFile } from '../shared/pdfs'
import { leftOutOf, readSharedSpaces, SHARED_SPACES_SETTING, sharedWith } from '../shared/sharedSpaces'
import { CALENDAR_SETTING, readCalendarEvents, toLocalDate, type CalendarEvent } from '../shared/calendar'
import { shownExam, withOwnExamDate } from '../shared/exam'
import { newId } from '../shared/spaces'
import { readSpaces, type Space } from '../shared/spaces'
import { readDeckFile, writeDeckFile } from './deckFile'
import type { MediaStore } from './media'
import { safeName, type Notes } from './notes'
import { PdfAnnotations } from './pdfAnnotations'
import type { FolderImport, Service } from './service'

// Packing a folder or a space into a .bsspace file and unpacking one into a folder. The format: shared/spaceFile.ts and
// docs/space-format.md. No Electrobun import.

/** Larger files are refused, so that a broken or hostile file cannot fill the memory. */
const MAX_FILE_BYTES = 1024 * 1024 * 1024
const MAX_JSON_BYTES = 50 * 1024 * 1024
/** What a file and the deck files in it may unpack to together. */
const MAX_UNPACKED_BYTES = 2 * MAX_FILE_BYTES
/** The most a zip can list without zip64, which fflate does not write. */
const MAX_ENTRIES = 65_535
const JSON_ENTRIES = ['manifest.json', 'decks.json', 'dirs.json', 'spaces.json', 'annotations.json']

const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e))

const joinPath = (root: string, rel: string): string => (rel ? (root ? `${root}/${rel}` : rel) : root)

const isNotePath = (path: string): boolean => path.toLowerCase().endsWith(NOTE_EXTENSION)

/** A path inside the file: relative, with `/`, no `.` or `..`, nothing hidden. */
function safeRelative(path: unknown): string | null {
  if (typeof path !== 'string' || !path || path.length > 400 || path.includes('\\') || path.includes('\0') || path.startsWith('/')) return null
  const parts = path.split('/')
  return parts.some((part) => !part || part === '.' || part === '..' || part.startsWith('.')) ? null : path
}

const withoutPaths = (space: Space, leftOut: (path: string) => boolean): Space => ({
  ...space,
  groups: space.groups.map((group) => ({ ...group, modules: group.modules.filter((m) => !('path' in m) || !leftOut(m.path)) }))
})

const withoutPrivateParts = (space: Space): Space => ({
  ...space,
  groups: space.groups.flatMap((group) => (group.private ? [] : [{ ...group, modules: group.modules.filter((m) => !m.private) }]))
})

export interface PackArguments {
  service: Service
  media: MediaStore
  notes: Notes
  /** The folder (or space) to pack, by its path in the notes folder. */
  root: string
  /** The BrainSpace version, written into the file. */
  app: string
  /** Include the learning progress of the cards; default true: the file is for moving a whole space. */
  progress?: boolean
  now?: () => number
  maxEntries?: number
}

/** The folder with its decks, notes, files and the pages of the spaces in it, as the bytes of a .bsspace file. */
export function packFolder({ service, media, notes, root, app, progress = true, now = Date.now, maxEntries = MAX_ENTRIES }: PackArguments): { bytes: Uint8Array; manifest: SpaceFileManifest } {
  if (!root) throw new Error('Choose a folder: the notes folder itself cannot be exported')
  const node = findFolderNode(contentTree(service.decks(), notes.tree()), root)
  if (!node) throw new Error(`There is no folder “${root}”`)

  const shared = readSharedSpaces(service.settings()[SHARED_SPACES_SETTING])
  const leftOut = leftOutOf(shared, root)

  const zip: Zippable = {}
  const decks: DeckInfo[] = decksBelow(node.children).filter((deck) => !deck.folderPath || !leftOut(deck.folderPath))
  const deckEntries: SpaceFileDeck[] = []
  decks.forEach((deck, i) => {
    zip[`decks/${i}.bsdeck`] = writeDeckFile(service.packDeck(media, deck.id, { progress }, app))
    deckEntries.push({ file: `decks/${i}.bsdeck`, folder: below(root, deck.folderPath ?? root) ?? '' })
  })

  // the folders and files on disk, hidden ones left out
  const dirs: string[] = []
  let files = 0
  let notesCount = 0
  let bytes = 0
  const walk = (rel: string): void => {
    for (const item of readdirSync(notes.absolute(joinPath(root, rel)), { withFileTypes: true })) {
      if (item.name.startsWith('.')) continue
      const child = rel ? `${rel}/${item.name}` : item.name
      if (leftOut(joinPath(root, child))) continue
      if (item.isDirectory()) {
        dirs.push(child)
        walk(child)
      } else if (item.isFile()) {
        const data = readFileSync(notes.absolute(joinPath(root, child)))
        bytes += data.length
        if (bytes > MAX_FILE_BYTES) throw new Error('This folder is too large to export as one file (over 1 GB)')
        zip[`files/${child}`] = data
        if (isNotePath(item.name)) notesCount++
        else files++
      }
    }
  }
  walk('')

  const imageKeys = new Map<string, string>()
  const imageKey = (image: string): string | null => {
    if (imageKeys.has(image)) return imageKeys.get(image)!
    const path = media.path(image)
    if (!path || !existsSync(path)) return null
    zip[`media/${image}`] = readFileSync(path)
    imageKeys.set(image, image)
    return image
  }
  const deckIndex = new Map(decks.map((d, i) => [d.id, i]))
  const folders = new Set(['', ...dirs])
  const events = readCalendarEvents(service.settings()[CALENDAR_SETTING])
  const today = toLocalDate(new Date())
  const withExamDates = (space: Space, path: string): Space => ({
    ...space,
    groups: space.groups.map((g) => ({
      ...g,
      modules: g.modules.map((m) => {
        if (m.kind !== 'exam') return m
        const shown = shownExam(m, path, events, today)
        return shown?.inCalendar && shown.event.space === path
          ? { ...m, title: shown.event.title || m.title, date: shown.event.date, eventId: shown.event.id }
          : withOwnExamDate(m, path, events, today)
      })
    }))
  })
  const spaces = Object.entries(readSpaces(service.settings().spaces)).flatMap(([path, space]): SpaceFileSpace[] => {
    const folder = below(root, path)
    if (folder === null || !folders.has(folder)) return []
    const page = withoutPaths(sharedWith(shared, path) ? withoutPrivateParts(space) : space, leftOut)
    const exams = toFileExams(events, path)
    return [{ folder, space: toFileSpace(withExamDates(page, path), root, deckIndex, imageKey), ...(exams.length && { exams }) }]
  })

  const pdfs = new PdfAnnotations(notes)
  const annotations = pdfs.listPdfs(root).filter((pdf) => !leftOut(pdf.path)).flatMap((pdf): SpaceFileAnnotations[] => {
    const list = pdfs.list(pdf.path)
    return list.length ? [{ pdf: below(root, pdf.path)!, annotations: list }] : []
  })

  const manifest: SpaceFileManifest = {
    format: SPACE_FORMAT,
    version: SPACE_FORMAT_VERSION,
    compatible: 1,
    app,
    exportedAt: now(),
    name: root.split('/').at(-1) ?? root,
    path: root,
    kind: spaces.some((s) => s.folder === '') ? 'space' : 'folder',
    decks: decks.length,
    notes: notesCount,
    files
  }
  zip['manifest.json'] = strToU8(JSON.stringify(manifest, null, 2))
  zip['decks.json'] = strToU8(JSON.stringify(deckEntries))
  zip['dirs.json'] = strToU8(JSON.stringify(dirs))
  if (annotations.length) zip['annotations.json'] = strToU8(JSON.stringify(annotations))
  if (spaces.length) zip['spaces.json'] = strToU8(JSON.stringify(spaces))
  if (Object.keys(zip).length > maxEntries) throw new Error(`This folder holds too many files to export as one file (over ${maxEntries.toLocaleString('en')})`)
  return { bytes: zipSync(zip, { level: 1 }), manifest }
}

export interface ParsedSpaceFile {
  manifest: SpaceFileManifest
  spaces: { folder: string; space: unknown; exams: SpaceFileExam[] }[]
  /** `index`: the deck's place in decks.json, which the pages name it by. */
  decks: { index: number; entry: SpaceFileDeck; bytes: Uint8Array }[]
  dirs: string[]
  annotations: SpaceFileAnnotations[]
  files: Map<string, Uint8Array>
  media: Map<string, Uint8Array>
  /** Entries that were left out because their paths are not safe. */
  skipped: string[]
}

const json = (zip: Record<string, Uint8Array>, name: string, required: boolean): unknown => {
  const data = zip[name]
  if (!data) {
    if (required) throw new Error(`This is not a space file: ${name} is missing`)
    return null
  }
  try {
    return JSON.parse(strFromU8(data))
  } catch {
    throw new Error(`This space file is damaged: ${name} cannot be read`)
  }
}

/** The entries of a zip with what they unpack to, read without unpacking; null when it is not a zip. */
function zipEntries(bytes: Uint8Array): { name: string; bytes: number }[] | null {
  const entries: { name: string; bytes: number }[] = []
  try {
    unzipSync(bytes, {
      filter: ({ name, size, originalSize }) => {
        // an entry that is stored takes its packed size, whatever it says it unpacks to
        entries.push({ name, bytes: Math.max(size, originalSize) })
        return false
      }
    })
  } catch {
    return null
  }
  return entries
}

const unpackedBytes = (entries: readonly { bytes: number }[]): number => entries.reduce((sum, entry) => sum + entry.bytes, 0)

const isKnownEntry = (name: string): boolean => JSON_ENTRIES.includes(name) || /^(decks|files|media)\//.test(name)

/** Reads a .bsspace file; an error says what is wrong with it. Nothing is written. */
export function readSpaceFile(bytes: Uint8Array): ParsedSpaceFile {
  if (bytes.length > MAX_FILE_BYTES) throw new Error('This file is too large to import')
  const entries = zipEntries(bytes)
  if (!entries) throw new Error('This is not a space file (it is not a zip)')
  if (entries.length > MAX_ENTRIES) throw new Error('This space file holds too many files')
  const large = entries.find((entry) => JSON_ENTRIES.includes(entry.name) && entry.bytes > MAX_JSON_BYTES)
  if (large) throw new Error(`${large.name} is too large`)
  let unpacked = unpackedBytes(entries)
  if (unpacked > MAX_UNPACKED_BYTES) throw new Error('This file is too large to import')
  let zip: Record<string, Uint8Array>
  try {
    zip = unzipSync(bytes, { filter: (entry) => isKnownEntry(entry.name) })
  } catch {
    throw new Error('This space file is damaged')
  }
  const raw = json(zip, 'manifest.json', true) as Partial<SpaceFileManifest> | null
  if (!raw || raw.format !== SPACE_FORMAT) throw new Error('This is not a BrainSpace space file')
  if (typeof raw.compatible === 'number' && raw.compatible > SPACE_FORMAT_VERSION) {
    throw new Error('This space file was made by a newer BrainSpace: update the app to import it')
  }
  const manifest: SpaceFileManifest = {
    format: SPACE_FORMAT,
    version: typeof raw.version === 'number' ? raw.version : 1,
    compatible: typeof raw.compatible === 'number' ? raw.compatible : 1,
    app: typeof raw.app === 'string' ? raw.app : '',
    exportedAt: typeof raw.exportedAt === 'number' ? raw.exportedAt : 0,
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : 'Imported space',
    path: safeRelative(raw.path) ?? '',
    kind: raw.kind === 'space' ? 'space' : 'folder',
    decks: typeof raw.decks === 'number' ? raw.decks : 0,
    notes: typeof raw.notes === 'number' ? raw.notes : 0,
    files: typeof raw.files === 'number' ? raw.files : 0
  }
  const skipped: string[] = []
  const listed = json(zip, 'decks.json', false)
  const decks = (Array.isArray(listed) ? listed : []).flatMap((item: unknown, index) => {
    const entry = item as Partial<SpaceFileDeck> | null
    const file = typeof entry?.file === 'string' ? entry.file : ''
    const folder = typeof entry?.folder === 'string' ? entry.folder : ''
    const data = zip[file]
    if (!file.startsWith('decks/') || !data || (folder && !safeRelative(folder))) {
      skipped.push(file || 'a deck')
      return []
    }
    unpacked += unpackedBytes(zipEntries(data) ?? [])
    if (unpacked > MAX_UNPACKED_BYTES) throw new Error('This file is too large to import')
    return [{ index, entry: { file, folder }, bytes: data }]
  })
  const dirsList = json(zip, 'dirs.json', false)
  const dirs = (Array.isArray(dirsList) ? dirsList : []).flatMap((d: unknown) => {
    const safe = safeRelative(d)
    if (safe === null) skipped.push(String(d))
    return safe === null ? [] : [safe]
  })
  const spacesList = json(zip, 'spaces.json', false)
  const spaces = (Array.isArray(spacesList) ? spacesList : []).flatMap((item: unknown) => {
    const { folder, space, exams } = (item ?? {}) as { folder?: unknown; space?: unknown; exams?: unknown }
    if (folder === '' || safeRelative(folder) !== null) return [{ folder: folder as string, space, exams: readFileExams(exams) }]
    skipped.push(`the page of ${String(folder)}`)
    return []
  })
  const annotationsList = json(zip, 'annotations.json', false)
  const annotations = (Array.isArray(annotationsList) ? annotationsList : []).flatMap((item: unknown): SpaceFileAnnotations[] => {
    const { pdf, annotations: raw } = (item ?? {}) as { pdf?: unknown; annotations?: unknown }
    const path = safeRelative(pdf)
    const list = readPdfAnnotations(raw)
    const left = Array.isArray(raw) ? raw.length - list.length : 0
    if (path === null || left) skipped.push(`annotations of ${String(pdf)}`)
    return path === null || !list.length ? [] : [{ pdf: path, annotations: list }]
  })
  const files = new Map<string, Uint8Array>()
  const media = new Map<string, Uint8Array>()
  for (const [name, data] of Object.entries(zip)) {
    if (name.startsWith('files/') && !name.endsWith('/')) {
      const rel = safeRelative(name.slice('files/'.length))
      if (rel === null) skipped.push(name)
      else files.set(rel, data)
    } else if (name.startsWith('media/') && !name.endsWith('/')) media.set(name.slice('media/'.length), data)
  }
  return { manifest, spaces, decks, dirs, annotations, files, media, skipped }
}

export interface ApplyArguments {
  file: ParsedSpaceFile
  /** The folder to put it in ('' for the top level): the file makes a folder of its own name there. */
  into: string
  service: Service
  media: MediaStore
  notes: Notes
}

/** A folder name that is free in `into`, made from `name` ("Name", "Name 2", …). */
function freeFolder(notes: Notes, into: string, name: string): string {
  const clean = safeName(name, 'Imported space')
  for (let n = 1; ; n++) {
    const candidate = n === 1 ? clean : `${clean} ${n}`
    const path = joinPath(into, candidate)
    if (!existsSync(notes.absolute(path))) return path
  }
}

/**
 * What each path of the file is called here: the same, except that names that are not allowed get one that is, and that no
 * two names in a folder differ only in capitals. The paths include the folders above them.
 */
function pathsHere(paths: Iterable<string>): Map<string, string> {
  const inFolder = new Map<string, Set<string>>()
  for (const path of paths) {
    const parts = path.split('/')
    parts.forEach((part, i) => {
      const folder = parts.slice(0, i).join('/')
      inFolder.set(folder, (inFolder.get(folder) ?? new Set()).add(part))
    })
  }
  const here = new Map([['', '']])
  const visit = (folder: string): void => {
    const taken = new Set<string>()
    const tries = new Map<string, number>()
    const free = (name: string): string => {
      const key = (s: string): string => s.normalize('NFC').toLowerCase()
      const extension = extname(name)
      let candidate = name
      for (let n = tries.get(key(name)) ?? 2; taken.has(key(candidate)); n++) {
        candidate = `${name.slice(0, name.length - extension.length)} ${n}${extension}`
        tries.set(key(name), n + 1)
      }
      taken.add(key(candidate))
      return candidate
    }
    const names = [...(inFolder.get(folder) ?? [])]
    // names that are allowed keep theirs
    for (const name of [...names.filter((n) => safeName(n) === n), ...names.filter((n) => safeName(n) !== n)]) {
      here.set(joinPath(folder, name), joinPath(here.get(folder)!, free(safeName(name))))
      visit(joinPath(folder, name))
    }
  }
  visit('')
  return here
}

/** Points the links of an imported note at the notes and PDFs that came with it, where they are here. */
function relinkNotes(file: ParsedSpaceFile, moved: (path: string) => string): (text: string) => string {
  const from = file.manifest.path
  const paths = [...file.files.keys()].map((rel) => ({ path: joinPath(from, rel), name: rel.split('/').at(-1)! }))
  const notes = paths.filter((f) => isNotePath(f.path)).map((f): NoteFile => ({ kind: 'note', path: f.path, name: noteName(f.name) }))
  const pdfs = paths.filter((f) => isPdfPath(f.path)).map((f): PdfFile => ({ kind: 'pdf', path: f.path, name: pdfName(f.name) }))
  return (text) => relinkPdfRefs(relink(text, notes, moved), pdfs, moved)
}

/**
 * Unpacks the file into a new folder in `into`: its folders, notes and files, its decks filed in them, and its page.
 * Should that fail, it takes back what it made.
 */
export async function applySpaceFile(args: ApplyArguments): Promise<ImportedIntoFolder> {
  const { file, into, service, notes } = args
  if (into) notes.ensureFolder(into)
  const target = notes.ensureFolder(freeFolder(notes, into, file.manifest.name))
  const done: FolderImport = { decks: [], folder: target }
  try {
    return await unpackInto(target, done, args)
  } catch (e) {
    rmSync(notes.absolute(target), { recursive: true, force: true })
    new PdfAnnotations(notes).remove(target)
    service.undoFolderImport(done)
    throw e
  }
}

async function unpackInto(target: string, done: FolderImport, { file, into, service, media, notes }: ApplyArguments): Promise<ImportedIntoFolder> {
  const skipped = [...file.skipped]
  const here = pathsHere([...file.dirs, ...file.files.keys()])
  const pathOf = (rel: string): string | null => (here.has(rel) ? joinPath(target, here.get(rel)!) : null)

  const from = file.manifest.path
  const moved = (path: string): string => {
    const rel = from ? below(from, path) : null
    return (rel && pathOf(rel)) || path
  }
  const relinked = relinkNotes(file, moved)

  for (const dir of file.dirs) {
    try {
      notes.ensureFolder(pathOf(dir)!)
    } catch (e) {
      skipped.push(`${dir}: ${errorText(e)}`)
    }
  }
  for (const [rel, data] of file.files) {
    try {
      const path = pathOf(rel)!
      notes.ensureFolder(parentPath(path))
      const text = isNotePath(rel) ? Buffer.from(data).toString('utf8') : ''
      const next = relinked(text)
      writeFileSync(notes.absolute(path), next === text ? data : next, { flag: 'wx' })
    } catch (e) {
      skipped.push(`${rel}: ${errorText(e)}`)
    }
  }

  for (const { pdf, annotations } of file.annotations) {
    const path = pathOf(pdf)
    if (path === null || !existsSync(notes.absolute(path))) continue
    try {
      new PdfAnnotations(notes).restore([{ path, annotations }])
    } catch (e) {
      skipped.push(`annotations of ${pdf}: ${errorText(e)}`)
    }
  }

  const deckIds = new Map<number, number>()
  let stayed = 0
  let cards = 0
  for (const { index, entry, bytes } of file.decks) {
    try {
      const { file: deckFile } = readDeckFile(bytes)
      const wanted = pathOf(entry.folder)
      const result = await service.importDeckInto(media, deckFile, wanted !== null && existsSync(notes.absolute(wanted)) ? wanted : target, () => notes.tree(), done)
      deckIds.set(index, result.deckId)
      if (result.stayed) stayed++
      cards += result.added
    } catch (e) {
      skipped.push(`${entry.file}: ${errorText(e)}`)
    }
  }

  service.relocateImportedPdfRefs(done, moved)

  const images = new Map<string, string | null>()
  const imageName = (key: string): string | null => {
    if (!images.has(key)) {
      const data = file.media.get(key)
      try {
        images.set(key, data ? media.saveImage(key, data) : null)
      } catch (e) {
        images.set(key, null)
        skipped.push(`${key}: ${errorText(e)}`)
      }
    }
    return images.get(key) ?? null
  }
  const stored = service.settings()[CALENDAR_SETTING]
  const calendar = readCalendarEvents(stored)
  const addedExams: CalendarEvent[] = []
  const examIds = (path: string, exams: SpaceFileExam[]): Map<string, string> => {
    const ids = new Map<string, string>()
    for (const exam of exams) {
      const known = [...calendar, ...addedExams].find((e) => e.kind === 'exam' && e.space === path && e.title === exam.title && e.date === exam.date && e.time === exam.time)
      if (known) ids.set(exam.id, known.id)
      else {
        let id = newId()
        while ([...calendar, ...addedExams].some((e) => e.id === id)) id = newId()
        addedExams.push({ ...exam, id, kind: 'exam', space: path })
        ids.set(exam.id, id)
      }
    }
    return ids
  }
  const spaces: Record<string, Space> = {}
  for (const { folder, space: raw, exams } of file.spaces) {
    const path = pathOf(folder)
    if (path === null || !existsSync(notes.absolute(path))) continue
    const space = fromFileSpace(raw, pathOf, (index) => deckIds.get(index) ?? null, imageName)
    if (space) spaces[path] = withExamIds(space, examIds(path, exams))
  }
  if (Object.keys(spaces).length) service.setSetting('spaces', { ...readSpaces(service.settings().spaces), ...spaces })
  if (addedExams.length) {
    service.setSetting(CALENDAR_SETTING, [...(Array.isArray(stored) ? (stored as unknown[]) : []), ...addedExams])
    done.events = addedExams.map((e) => e.id)
  }
  return {
    kind: 'space',
    name: file.manifest.name,
    into,
    folder: target,
    isSpace: Object.hasOwn(spaces, target),
    deckIds: [...deckIds.values()],
    cards,
    stayed,
    undoToken: service.rememberFolderImport(done),
    skipped
  }
}
