import { existsSync, statSync, writeFileSync } from 'node:fs'
import { basename } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Utils } from 'electrobun/main'
import { dialogFileTypes } from './fileDialog'
import { FolderWatch } from './folderWatch'
import { Notes } from './notes'
import { PdfAnnotations, type PdfAnnotationBackup } from './pdfAnnotations'
import { systemIcons } from './fileIcons'
import { appName, appsFor, displayName, isApp, openWith } from './openWith'
import { moveToTrash, putBack } from './trash'
import type { AppInfo } from '../shared/api'
import type { PdfAnnotation, PdfAnnotationInput, PdfAnnotationPatch } from '../shared/pdfs'
import { appVersion, chooseFile, chooseSavePath, safeFileName, type Handlers } from './handlers'
import { importIntoFolder } from './importInto'
import type { MediaStore } from './media'
import { packFolder } from './spaceFile'
import { copyOut } from './copyOut'
import { readSharedSpaces, SHARED_SPACES_SETTING } from '../shared/sharedSpaces'
import { IMPORT_EXTENSIONS, SPACE_EXTENSION, type ImportedIntoFolder } from '../shared/spaceFile'
import type { ImportResult } from '../shared/api'
import type { Service } from './service'

const FOLDER_SETTING = 'notesFolder'
/** Where apps are looked for when one is chosen to open files with. */
const appDialog = (platform: NodeJS.Platform): { startingFolder: string; allowedFileTypes: string } =>
  platform === 'darwin'
    ? { startingFolder: '/Applications', allowedFileTypes: 'app' }
    : platform === 'win32'
      ? { startingFolder: 'C:\\Program Files', allowedFileTypes: 'exe' }
      : { startingFolder: '/usr/share/applications', allowedFileTypes: '*' }

/** The notes folder as it is now: the one chosen in the notes view, else the default. */
export const currentNotes = (service: Service, defaultFolder: string): Notes => {
  const chosen = service.settings()[FOLDER_SETTING]
  return new Notes(typeof chosen === 'string' && chosen ? chosen : defaultFolder)
}

export function notesHandlers(
  service: Service,
  defaultFolder: string,
  /** What exporting and importing a folder or a space need besides the notes. */
  data: { media: MediaStore; importAnki: (file: string) => Promise<ImportResult>; changed: () => void; annotated: () => void }
): Handlers {
  const notes = (): Notes => currentNotes(service, defaultFolder)
  const pdfs = (): PdfAnnotations => new PdfAnnotations(notes())
  const annotate = <T>(edit: (annotations: PdfAnnotations) => T): T => {
    const result = edit(pdfs())
    data.annotated()
    return result
  }
  /** What was moved to the Trash and where it is there, by the token `notes:delete` gave, for undo. */
  const trashed = new Map<number, { path: string; at: string; annotations: PdfAnnotationBackup }>()
  let lastToken = 0
  const folderWatch = new FolderWatch()
  return {
    'notes:folder': () => notes().root,
    'notes:chooseFolder': async (): Promise<string | null> => {
      const [folder] = await Utils.openFileDialog({
        startingFolder: notes().root,
        canChooseFiles: false,
        canChooseDirectory: true,
        allowsMultipleSelection: false
      })
      if (!folder) return null
      service.setSetting(FOLDER_SETTING, folder)
      return folder
    },
    'notes:version': () => folderWatch.version(notes().root),
    'notes:tree': () => notes().treeWithoutImageFolders(service.foldersInUse()),
    // a folder or a space with its decks, notes, files and page, as a .bsspace file the user names
    'notes:exportFolder': async (path: string): Promise<{ path: string; decks: number; notes: number; files: number } | null> => {
      const name = path.split('/').at(-1) ?? 'space'
      const target = await chooseSavePath(`${safeFileName(name)}.${SPACE_EXTENSION}`)
      if (!target) return null
      const { bytes, manifest } = packFolder({ service, media: data.media, notes: notes(), root: path, app: await appVersion() })
      writeFileSync(target, bytes)
      Utils.showItemInFolder(target)
      return { path: target, decks: manifest.decks, notes: manifest.notes, files: manifest.files }
    },
    // the user picks a deck file, a space file or an Anki package, and it is imported into a folder ('' is the top level)
    'notes:importIntoFolder': async (into: string): Promise<ImportedIntoFolder | null> => {
      const file = await chooseFile([...IMPORT_EXTENSIONS])
      return file ? importIntoFolder({ path: file, into, service, media: data.media, notes: notes(), importAnki: data.importAnki }) : null
    },
    'notes:read': (path: string) => notes().read(path),
    'notes:dates': (path: string) => notes().dates(path),
    'notes:write': (path: string, text: string, base?: string): string => {
      if (typeof base === 'string') return notes().save(path, text, base, data.changed)
      notes().write(path, text)
      return text
    },
    'notes:createNote': (folder: string, name: string) => notes().createNote(folder, name),
    'notes:createFolder': (parent: string, name: string) => notes().createFolder(parent, name),
    'decks:moveToFolder': (id: number, folder: string | null) => service.moveDeckToFolder(id, folder, notes().tree()),
    'notes:rename': (path: string, name: string) => {
      service.checkRename(path)
      const store = notes()
      const ann = new PdfAnnotations(store)
      const before = ann.listPdfs('')
      const to = store.rename(path, name)
      ann.relocate(before, path, to)
      service.relocateDeckFolders(path, to)
      service.relocatePdfRefs(path, to)
      return to
    },
    'notes:move': (path: string, folder: string) => {
      service.checkFolderMove(path, folder)
      const store = notes()
      const ann = new PdfAnnotations(store)
      const before = ann.listPdfs('')
      const to = store.move(path, folder)
      ann.relocate(before, path, to)
      service.relocateDeckFolders(path, to)
      service.relocatePdfRefs(path, to)
      return to
    },
    'notes:backlinks': (path: string) => notes().backlinks(path),
    'notes:search': (query: string, folder?: string) => notes().search(query, undefined, folder),
    'notes:saveImage': (path: string, mediaType: string, base64: string) =>
      notes().saveImage(path, mediaType, Buffer.from(base64, 'base64')),
    'notes:delete': async (path: string): Promise<number | null> => {
      if (!path) throw new Error('The notes folder itself cannot be deleted')
      const file = notes().absolute(path)
      // gone already (deleted in Finder): nothing to move, only what points at it goes
      const at = existsSync(file) ? await moveToTrash(file, (f) => Utils.moveToTrash(f)) : null
      service.relocateDeckFolders(path, null)
      const annotations = pdfs().remove(path)
      if (at === null) return null
      trashed.set(++lastToken, { path, at, annotations })
      return lastToken
    },
    'notes:restore': (token: number): string => {
      const item = trashed.get(token)
      if (!item) throw new Error('This can no longer be undone')
      putBack(item.at, notes().absolute(item.path))
      pdfs().restore(item.annotations)
      trashed.delete(token)
      return item.path
    },
    'notes:reveal': (path: string) => Utils.showItemInFolder(notes().absolute(path)),
    'notes:files': (folder: string) => notes().files(folder),
    'notes:addFiles': async (folder: string): Promise<string[]> => {
      const chosen = await Utils.openFileDialog({
        startingFolder: Utils.paths.downloads,
        canChooseFiles: true,
        canChooseDirectory: false,
        allowsMultipleSelection: true
      })
      const files = chosen.filter((file) => file && statSync(file).isFile())
      return files.length ? notes().addFiles(folder, files) : []
    },
    // the system's app for the file opens it: slides in Keynote or PowerPoint, a PDF in Preview
    'notes:openFile': (path: string) => Utils.openExternal(pathToFileURL(notes().absolute(path)).href),
    'notes:apps': (path: string) => appsFor(notes().absolute(path)),
    'notes:openWith': (path: string, app: string) => openWith(notes().absolute(path), app),
    'notes:fileIcons': async (paths: string[]): Promise<Record<string, string>> => {
      const files = notes()
      const drawn = await systemIcons(paths.map((path) => files.absolute(path)))
      return Object.fromEntries(paths.flatMap((path) => (drawn[files.absolute(path)] ? [[path, drawn[files.absolute(path)]]] : [])))
    },
    // out of the app, where the user chooses: a copy, so what is in the space stays
    'notes:saveCopy': async (path: string): Promise<string | null> => {
      const target = await chooseSavePath(basename(notes().absolute(path)))
      if (!target) return null
      copyOut(notes(), readSharedSpaces(service.settings()[SHARED_SPACES_SETTING]), path, target)
      Utils.showItemInFolder(target)
      return target
    },
    'notes:chooseApp': async (): Promise<AppInfo | null> => {
      const [app] = await Utils.openFileDialog({ ...appDialog(process.platform), canChooseFiles: true, canChooseDirectory: false, allowsMultipleSelection: false })
      if (!app) return null
      if (!isApp(app)) throw new Error(`${appName(app)} is not an app that opens files`)
      return { path: app, name: displayName(app) }
    },
    'pdfs:list': (folder = '') => pdfs().listPdfs(folder),
    'pdfs:import': async (folder: string): Promise<string[]> => {
      const chosen = await Utils.openFileDialog({
        startingFolder: Utils.paths.documents,
        allowedFileTypes: dialogFileTypes(['pdf']),
        canChooseFiles: true,
        canChooseDirectory: false,
        allowsMultipleSelection: true
      })
      const files = chosen.filter((file) => file && statSync(file).isFile())
      return files.length ? notes().addFiles(folder, files) : []
    },
    'pdfs:annotations': (path: string) => pdfs().list(path),
    'pdfs:addAnnotation': (path: string, input: PdfAnnotationInput) => annotate((pdf) => pdf.add(path, input)),
    'pdfs:updateAnnotation': (path: string, id: string, patch: PdfAnnotationPatch) => annotate((pdf) => pdf.update(path, id, patch)),
    'pdfs:deleteAnnotation': (path: string, id: string) => annotate((pdf) => pdf.delete(path, id)),
    'pdfs:restoreAnnotation': (path: string, annotation: PdfAnnotation) => annotate((pdf) => pdf.restoreAnnotation(path, annotation)),
    'pdfs:search': (query: string, folder?: string) => pdfs().search(query, undefined, folder)
  }
}
