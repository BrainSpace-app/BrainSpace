import { APPLE_CALENDAR_SETTING } from '../shared/appleCalendar'
import { Updater, Utils } from 'electrobun/main'
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, extname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { DeckFileChoices, DeckFileInfo, DeckFileOptions, DeckFilePreview, DeckFileResult, ExportResult, GraphPositions, GraphRequest, GraphScope, ImportProgress, ImportResult, PrintResult, PrintTarget, VersionInfo } from '../shared/api'
import type { InstallPreview, InstallResult } from '../shared/plugins'
import type { Store } from './db'
import { deckFilePreview, EXTENSION, fileInfo, planImport, readDeckFile, writeDeckFile, type DeckFile } from './deckFile'
import { DeckFileSession } from './deckFileSession'
import { importApkgFile } from './importApkg'
import { SPACE_EXTENSION, type ImportedIntoFolder } from '../shared/spaceFile'
import { dialogFileTypes } from './fileDialog'
import { topicResolution } from './cardGraph'
import { WORDS, type GraphMethods } from './graphMethods'
import { heicToJpeg } from './heic'
import type { MediaStore } from './media'
import { helperPath } from './native'
import { chromiumCandidates, chromiumPdfArgs, pageFooterCss, withoutPageMarks } from './studySheet'
import { newToken, type McpController } from './mcp'
import type { McpConfig } from '../shared/mcpTools'
import { windowEvent } from './appEvents'
import { exportWithPlugin, importWithPlugin } from './coreOps'
import type { Hooks } from './hooks'
import type { PluginManager } from './pluginManager'
import { PLUGIN_EXTENSION } from './pluginInstall'
import { graphNoteScope, graphScope, serviceHandlers, type Handlers } from './serviceHandlers'
import { pathInFolder } from './savePath'
import type { Service } from './service'
import type { LiveStep } from '../shared/liveNotes'
import { findJoinLink, SHARED_SPACES_SETTING, type MemberRole, type SharedSpaceLinkInput } from '../shared/sharedSpaces'
import type { ActivityQuery } from '../shared/spaceActivity'
import type { SyncCardVersion, SyncConnect, SyncPlace, SyncRole, SyncTarget } from '../shared/sync'
import { scrubBackup, SYNC_SETTING, type SyncController } from './sync'
import { checkForUpdateIfOn } from './updateCheck'
import { sampleReminder } from './reminders'
import { confirmationText, readReminder } from '../shared/reminders'

/** Anki's packages: a deck package, and a whole collection (the same zip with all decks). */
const ANKI_EXTENSIONS = ['apkg', 'colpkg']
/** The largest Anki package taken: it is read into memory whole, and a whole collection with its media can be larger. */
const MAX_ANKI_BYTES = 2 * 2 ** 30
const isAnkiPackage = (path: string): boolean => ANKI_EXTENSIONS.some((ext) => path.toLowerCase().endsWith(`.${ext}`))

const stamp = (): string => new Date().toISOString().slice(0, 10)

/** Sends an event to the window, e.g. import progress. */
export type Emit = (name: string, payload?: unknown) => void

export type { Handlers }

/** `path`, or `name (2).ext`, `name (3).ext`, … when a file of that name exists. */
function freePath(path: string): string {
  const ext = extname(path)
  const stem = path.slice(0, path.length - ext.length)
  let candidate = path
  for (let n = 2; existsSync(candidate); n++) candidate = `${stem} (${n})${ext}`
  return candidate
}

/**
 * What makes PDFs here: the macOS helper (native/pdf, WebKit), else a Chromium browser printing headless (Edge on
 * Windows, Chrome or Chromium on Linux), else nothing, and the sheet opens in the browser to be printed there.
 * BRAINSPACE_CHROMIUM names a Chromium browser to use instead.
 */
function pdfMaker(): { kind: 'webkit' | 'chromium'; path: string } | null {
  const chromium = chromiumCandidates(process.platform, process.env).find((file) => existsSync(file))
  if (process.env.BRAINSPACE_CHROMIUM && chromium) return { kind: 'chromium', path: chromium }
  const helper = helperPath('pdf', 'brainspace-pdf')
  if (helper) return { kind: 'webkit', path: helper }
  return chromium ? { kind: 'chromium', path: chromium } : null
}

/** Runs a program to its end; its error output becomes the error. */
const run = (file: string, args: string[]): Promise<void> =>
  new Promise((resolve, reject) => {
    execFile(file, args, { timeout: 120_000 }, (error, _out, err) =>
      error ? reject(new Error(`Could not save the PDF: ${err.trim().split('\n').at(-1) || error.message}`)) : resolve()
    )
  })

export const safeFileName = (name: string): string => name.replace(/[/\\:*?"<>|]/g, '-').trim() || 'BrainSpace'

/** The folder exports were last saved in, offered first the next time. */
let lastFolder: string | null = null

/**
 * Where to save a file. There is no native save dialog: the user picks a folder, and the file gets this name
 * there (with a number added if it exists). Null when cancelled.
 */
export async function chooseSavePath(fileName: string): Promise<string | null> {
  const [folder] = await Utils.openFileDialog({
    startingFolder: lastFolder ?? Utils.paths.downloads,
    canChooseFiles: false,
    canChooseDirectory: true,
    allowsMultipleSelection: false
  })
  if (!folder) return null
  lastFolder = folder
  return freePath(pathInFolder(folder, fileName))
}

/** The app's version, written into deck files. */
export async function appVersion(): Promise<string> {
  try {
    return (await Updater.getLocalInfo()).version
  } catch {
    return ''
  }
}

/** The short git commit of the source `pnpm dev` runs, null elsewhere (the packaged app has no checkout). */
function devCommit(): Promise<string | null> {
  const project = process.env.BRAINSPACE_PROJECT_DIR
  if (!project) return Promise.resolve(null)
  return new Promise((resolve) =>
    execFile('git', ['-C', project, 'rev-parse', '--short', 'HEAD'], { timeout: 5_000 }, (error, out) =>
      resolve(error ? null : out.trim() || null)
    )
  )
}

/** One file with one of these extensions, or null when cancelled. */
export async function chooseFile(extensions: string[]): Promise<string | null> {
  const [file] = await Utils.openFileDialog({
    startingFolder: lastFolder ?? Utils.paths.documents,
    allowedFileTypes: dialogFileTypes(extensions),
    canChooseFiles: true,
    canChooseDirectory: false,
    allowsMultipleSelection: false
  })
  return file ?? null
}

/**
 * Imports an Anki package, one at a time: ⌘O and ⇧⌘I still work while the window shows the progress of one. Shared by the
 * window's handlers and the MCP server, so that they take turns.
 */
export function ankiImporter(store: Store, media: MediaStore, emit: (name: string, payload?: unknown) => void): (file: string) => Promise<ImportResult> {
  let importing = false
  return async (file) => {
    if (importing) throw new Error('An Anki package is being imported already. Wait until it is done.')
    const size = statSync(file).size
    if (size > MAX_ANKI_BYTES) throw new Error(`This package is too large to import (${(size / 2 ** 30).toFixed(1)} GB, at most ${MAX_ANKI_BYTES / 2 ** 30} GB). Export the decks you need from Anki as an .apkg instead.`)
    importing = true
    const send = (progress: ImportProgress): void => emit('import:progress', progress)
    try {
      // shown before the file is read, which takes a while for a large package
      send({ phase: 'reading', done: 0, total: 1 })
      return await importApkgFile(await readFile(file), store, media, send, { name: basename(file) })
    } finally {
      send({ phase: 'done', done: 1, total: 1 })
      importing = false
    }
  }
}

/** Connects the UI to the service (shared with the MCP server, so undo works across both). */
export function createHandlers(
  { service, store, media, mcp, hooks, plugins, sync, graphMethods, mediaBase, takeOpenedFile, takeOpenedLink, importAnki, importInto }: {
    service: Service
    store: Store
    media: MediaStore
    mcp: McpController
    /** The plug-ins' part in studying and the card types: the plug-in manager, or NO_HOOKS. */
    hooks: Hooks
    plugins: PluginManager
    sync: SyncController
    /** The ways to compare cards in the card graph, with the installed plug-ins. */
    graphMethods: GraphMethods
    mediaBase: string
    /** The deck file opened in Finder that the window has not taken yet, if any; taking it clears it. */
    takeOpenedFile: () => string | null
    takeOpenedLink: () => string | null
    /** Imports an Anki package, one at a time (see `ankiImporter`). */
    importAnki: (file: string) => Promise<ImportResult>
    /** Imports a file into a folder: a deck file, a space file or an Anki package. */
    importInto: (path: string, into: string) => Promise<ImportedIntoFolder>
  },
  emit: Emit
): Handlers {
  const handlers: Handlers = serviceHandlers(service, hooks)
  const handle = <A extends unknown[], R>(channel: string, fn: (...args: A) => R | Promise<R>): void => {
    handlers[channel] = fn
  }

  handle('app:mediaBase', () => mediaBase)
  handle('app:copyText', (text: string) => Utils.clipboardWriteText(text))
  // links in a plug-in's pages open in the system browser, never in the app's window
  handle('app:openExternal', (url: string) => {
    if (!/^(https?:|mailto:)/i.test(url)) throw new Error('Only web and mail links can be opened')
    Utils.openExternal(url)
  })

  handle('app:checkForUpdate', async () => {
    const current = await appVersion()
    return current ? checkForUpdateIfOn(current, service) : null
  })

  handle('reminders:confirm', (time: string) => void Utils.showNotification(confirmationText(readReminder({ time }).time)))
  handle('reminders:test', () => void Utils.showNotification(sampleReminder(service.decks())))
  handle('app:event', (name: string, payload: unknown) => windowEvent(hooks, name, payload))
  handle('app:info', async (): Promise<VersionInfo> => {
    const [version, commit] = await Promise.all([appVersion(), devCommit()])
    return { version, commit }
  })

  handle('media:saveImage', (name: string, data: Uint8Array) => media.saveImage(name, data))
  handle('media:convertHeic', (name: string, data: Uint8Array) => heicToJpeg(name, data))

  handle('cards:graph', (scope: GraphScope, method: string = WORDS, request: GraphRequest = {}) => {
    const deckId = graphScope(scope)
    const folder = graphNoteScope(deckId, request.folder, request.showNotes)
    return graphMethods
      .graph(service, deckId, method, (progress) => emit('graph:progress', progress), {
        resolution: topicResolution(request.topicSize),
        ignoredWords: Array.isArray(request.ignoredWords) ? request.ignoredWords.filter((w) => typeof w === 'string') : []
      }, folder ?? null)
      .then((graph) => service.rememberGraph(deckId, graph, folder))
  })
  handle('cards:graphMethods', () => graphMethods.list())
  handle('cards:graphPositions', (scope: GraphScope, method: string, view: string, positions: GraphPositions, noteScope?: string) => {
    const deckId = graphScope(scope)
    service.saveGraphPositions(deckId, method, view, positions, graphNoteScope(deckId, noteScope, noteScope !== undefined))
  })
  handle('fsrs:fit', () => service.fsrsFit())
  handle('fsrs:setFitEnabled', (enabled: boolean) => service.setFsrsFitEnabled(enabled))
  handle('fsrs:resetFit', () => service.resetFsrsFit())
  handle('settings:get', () => {
    const settings = service.settings()
    delete settings[SYNC_SETTING]
    delete settings[APPLE_CALENDAR_SETTING]
    return settings
  })
  handle('mcp:status', () => mcp.status())
  handle('mcp:configure', (change: Partial<McpConfig>) => mcp.configure(change))
  handle('mcp:newToken', () => mcp.configure({ token: newToken() }))
  handle('settings:set', (key: string, value: unknown) => {
    if (key === SYNC_SETTING || key === APPLE_CALENDAR_SETTING || key === SHARED_SPACES_SETTING) throw new Error('This setting cannot be changed from the window')
    service.setSetting(key, value)
  })

  handle('sync:status', () => sync.status())
  handle('sync:chooseFolder', async () => {
    const [folder] = await Utils.openFileDialog({
      startingFolder: Utils.paths.documents,
      canChooseFiles: false,
      canChooseDirectory: true,
      allowsMultipleSelection: false
    })
    return folder ? sync.inspect({ kind: 'folder', path: folder }) : null
  })
  handle('sync:inspect', (target: SyncTarget) => sync.inspect(target))
  handle('sync:connect', (input: SyncConnect) => sync.connect(input))
  handle('sync:now', () => sync.now())
  handle('sync:setFiles', (on: boolean) => sync.setFiles(on))
  handle('sync:sendHeldBack', () => sync.sendHeldBack())
  handle('sync:changePassword', (place: SyncPlace, password: string) => sync.changePassword(place, password))
  handle('sync:unlock', (place: SyncPlace, input: { password: string | null; webdavPassword: string | null }) => sync.unlock(place, input))
  handle('sync:disconnect', (place: SyncPlace) => sync.disconnect(place))
  handle('sync:serverInfo', (address: string) => sync.serverInfo(address))
  handle('sync:signIn', (address: string, how: 'window' | 'browser') => sync.signIn(address, how))
  handle('sync:signInAgain', (how: 'window' | 'browser') => sync.signInAgain(how))
  handle('sync:stopSignIn', () => sync.stopSignIn())
  handle('sync:shareInfo', (deckId: number) => sync.shareInfo(deckId))
  handle('sync:deckSharedAlone', (deckId: number) => sync.deckSharedAlone(deckId))
  handle('sync:sharePerson', (name: string) => sync.sharePerson(name))
  handle('sync:share', (deckId: number, name: string, role: Exclude<SyncRole, 'owner'>, confirmed: string, invite?: boolean) => sync.share(deckId, name, role, confirmed, invite))
  handle('sync:verifyMember', (deckId: number, name: string, verified: boolean, shown: string | null) => sync.verifyMember(deckId, name, verified, shown))
  handle('sync:cardVersions', (cardId: number) => sync.cardVersions(cardId))
  handle('sync:cardConflict', (cardId: number) => sync.cardConflict(cardId))
  handle('sync:restoreCardVersion', (cardId: number, version: SyncCardVersion) => sync.restoreCardVersion(cardId, version))
  handle('sync:presence', (cardId: number) => sync.sendPresence(cardId))
  handle('sync:deleteUpdate', (deckId: number, seq: number) => sync.deleteUpdate(deckId, seq))
  handle('sync:offerOwnership', (deckId: number, name: string) => sync.offerOwnership(deckId, name))
  handle('sync:invitations', () => sync.serverInvitations())
  handle('sync:acceptInvitation', (owner: string, doc: string) => sync.acceptServerInvitation(owner, doc))
  handle('sync:declineInvitation', (owner: string, doc: string) => sync.declineServerInvitation(owner, doc))
  handle('sync:blockUser', (name: string) => sync.blockServerUser(name))
  handle('sync:unblockUser', (name: string) => sync.unblockServerUser(name))
  handle('sync:blocked', () => sync.serverBlocked())
  handle('sync:unshare', (deckId: number, name: string) => sync.unshare(deckId, name))
  handle('sync:retryRekey', (deckId: number) => sync.retryRekey(deckId))
  handle('sync:sessions', () => sync.serverSessions())
  handle('sync:endSession', (id: string) => sync.endServerSession(id))
  handle('sync:signOutEverywhere', () => sync.signOutEverywhere())
  handle('sync:identities', () => sync.serverIdentities())
  handle('sync:linkIdentity', (provider: string) => sync.serverLinkIdentity(provider))
  handle('sync:unlinkIdentity', (id: string) => sync.serverUnlinkIdentity(id))
  handle('sync:changeAccountPassword', (current: string, password: string) => sync.serverChangePassword(current, password))
  handle('sync:passwordLink', () => sync.serverPasswordLink())
  handle('sync:storage', () => sync.serverStorage())
  handle('sharedSpaces:list', () => sync.sharedSpaces())
  handle('sharedSpaces:info', (path: string, maySync?: boolean) => sync.sharedSpaceInfo(path, maySync))
  handle('sharedSpaces:share', (path: string) => sync.shareSpace(path))
  handle('sharedSpaces:person', (name: string) => sync.sharePerson(name))
  handle('sharedSpaces:add', (path: string, name: string, role: MemberRole, confirmed: string) => sync.sharedSpaceAdd(path, name, role, confirmed))
  handle('sharedSpaces:setRole', (path: string, name: string, role: MemberRole) => sync.sharedSpaceSetRole(path, name, role))
  handle('sharedSpaces:verify', (path: string, name: string, verified: boolean, shown: string | null) => sync.sharedSpaceVerify(path, name, verified, shown))
  handle('sharedSpaces:remove', (path: string, name: string) => sync.sharedSpaceRemove(path, name))
  handle('sharedSpaces:createLink', (path: string, input: SharedSpaceLinkInput) => sync.sharedSpaceCreateLink(path, input))
  handle('sharedSpaces:revokeLink', (path: string, id: string) => sync.sharedSpaceRevokeLink(path, id))
  handle('sharedSpaces:openLink', (url: string) => sync.sharedSpaceOpenLink(url))
  handle('sharedSpaces:join', (url: string) => sync.sharedSpaceJoin(url))
  handle('sharedSpaces:lost', () => sync.sharedSpacesLost())
  handle('sharedSpaces:takeBack', (doc: string) => sync.sharedSpaceTakeBack(doc))
  handle('sharedSpaces:leave', (path: string) => sync.sharedSpaceLeave(path))
  handle('sharedSpaces:here', (path: string) => sync.sharedSpaceHere(path))
  handle('sharedSpaces:open', (path: string | null, beside?: string | null) => sync.sharedSpaceOpen(path, beside))
  handle('spaceActivity:list', (space: string, query: ActivityQuery) => sync.spaceActivity(space, query))
  handle('spaceActivity:seen', (space: string) => sync.spaceActivitySeen(space))
  handle('spaceActivity:unseen', () => sync.spaceActivityUnseen())
  handle('spaceActivity:workingOn', (space: string, item: { path: string } | { deckId: number } | null) => sync.spaceWorkingOn(space, item))
  handle('spaceActivity:workers', (space: string) => sync.spaceWorkers(space))
  handle('sharedSpaces:liveJoin', (path: string, text: string, base: string) => sync.liveNoteJoin(path, text, base))
  handle('sharedSpaces:liveSync', (session: string, step: LiveStep) => sync.liveNoteSync(session, step))
  handle('sharedSpaces:liveLeave', (session: string) => sync.liveNoteLeave(session))
  handle('sharedSpaces:clipboardLink', () => findJoinLink(Utils.clipboardReadText() ?? ''))
  handle('sharedSpaces:takeOpenedLink', () => takeOpenedLink())

  handle('plugin:list', () => plugins.list())
  handle('plugin:themes', () => plugins.themes())
  handle('plugin:backgrounds', () => plugins.spaceBackgrounds())
  handle('plugin:uiSources', () => plugins.uiSources())
  handle('plugin:uiFile', (id: string, file: string) => plugins.readUiFile(id, file))
  handle('plugin:uiReport', (id: string, ok: boolean, error: string | null) => plugins.reportUi(id, ok, error))
  handle('plugin:call', (id: string, name: string, args: unknown[]) => plugins.call(id, name, args ?? []))
  handle('plugin:settings', (id: string) => plugins.pluginSettings(id))
  handle('plugin:setSetting', (id: string, key: string, value: unknown) => plugins.setPluginSetting(id, key, value))
  handle('plugin:setEnabled', (id: string, on: boolean) => plugins.setEnabled(id, on))
  handle('plugin:reload', (id: string) => plugins.reload(id))
  handle('plugin:uninstall', (id: string, removeData: boolean) => plugins.uninstall(id, removeData))
  handle('plugin:stage', async (): Promise<InstallPreview | null> => {
    const file = await chooseFile([PLUGIN_EXTENSION])
    return file ? plugins.stage(file) : null
  })
  handle('plugin:stageFolder', async (): Promise<InstallPreview | null> => {
    const [folder] = await Utils.openFileDialog({
      startingFolder: lastFolder ?? Utils.paths.documents,
      canChooseFiles: false,
      canChooseDirectory: true,
      allowsMultipleSelection: false
    })
    return folder ? plugins.stage(folder) : null
  })
  handle('plugin:install', (token: string): Promise<InstallResult> => plugins.installStaged(token))
  handle('plugin:discardStaged', (token: string) => plugins.discardStaged(token))
  handle('plugin:notices', () => plugins.notices())
  handle('plugin:dismissNotice', (id: string) => plugins.dismissNotice(id))

  handle('data:importPlugin', async (pluginId: string, formatId: string, deckId: number): Promise<ImportResult | null> => {
    const format = plugins.list().find((p) => p.id === pluginId)?.importFormats.find((f) => f.id === formatId)
    if (!format) throw new Error('That import format is not available')
    const file = await chooseFile(format.extensions)
    if (!file) return null
    return importWithPlugin(service, hooks, media, pluginId, formatId, basename(file), readFileSync(file).toString('base64'), deckId)
  })

  handle('data:exportPlugin', async (pluginId: string, formatId: string, deckId: number | null): Promise<ExportResult | null> => {
    const format = plugins.list().find((p) => p.id === pluginId)?.exportFormats.find((f) => f.id === formatId)
    if (!format) throw new Error('That export format is not available')
    const path = await chooseSavePath(`brainspace-cards-${stamp()}.${format.extension}`)
    if (!path) return null
    const { content, count } = await exportWithPlugin(service, hooks, pluginId, formatId, deckId)
    writeFileSync(path, content)
    Utils.showItemInFolder(path)
    return { count, path }
  })

  handle('data:import', async (deckId: number): Promise<ImportResult | null> => {
    const file = await chooseFile(['csv', 'tsv', 'txt'])
    return file ? service.importText(readFileSync(file, 'utf8'), deckId) : null
  })

  handle('data:importApkg', async (): Promise<ImportResult | null> => {
    const file = await chooseFile(ANKI_EXTENSIONS)
    return file ? importAnki(file) : null
  })

  handle('data:export', async (deckId: number | null): Promise<ExportResult | null> => {
    const path = await chooseSavePath(`brainspace-cards-${stamp()}.csv`)
    if (!path) return null
    const { text, count } = service.exportText(deckId)
    // BOM so Excel reads the UTF-8 correctly
    writeFileSync(path, '\uFEFF' + text, 'utf8')
    Utils.showItemInFolder(path)
    return { count, path }
  })

  handle('data:backup', async (): Promise<string | null> => {
    const path = await chooseSavePath(`brainspace-backup-${stamp()}.db`)
    if (!path) return null
    await store.backup(path)
    // without the sync's secrets and state: a restored copy sets sync up anew
    scrubBackup(path)
    Utils.showItemInFolder(path)
    return path
  })

  // deck files (.bsdeck): opening one shows what importing it would do; the import then takes it from here
  const deckFile = new DeckFileSession<DeckFile>()
  const pack = async (deckId: number, options: DeckFileOptions): Promise<{ file: DeckFile; bytes: Uint8Array }> => {
    const file = service.packDeck(media, deckId, options, await appVersion())
    return { file, bytes: writeDeckFile(file) }
  }

  handle('data:deckFileInfo', async (deckId: number, options: DeckFileOptions): Promise<DeckFileInfo> => {
    const { file, bytes } = await pack(deckId, options)
    return fileInfo(file, bytes.length)
  })

  handle('data:exportDeckFile', async (deckId: number, options: DeckFileOptions): Promise<ExportResult | null> => {
    const deck = service.decks().find((d) => d.id === deckId)
    if (!deck) throw new Error('That deck does not exist')
    const name = options.cardIds?.length ? `${deck.name} (${options.cardIds.length === 1 ? 'card' : 'cards'})` : deck.name
    const path = await chooseSavePath(`${safeFileName(name)}.${EXTENSION}`)
    if (!path) return null
    const { file, bytes } = await pack(deckId, options)
    writeFileSync(path, bytes)
    Utils.showItemInFolder(path)
    return { count: file.cards.length, path }
  })

  handle('data:openDeckFile', async (fromFinder?: boolean): Promise<DeckFilePreview | { anki: ImportResult } | { space: ImportedIntoFolder } | null> => {
    // the import buttons take Anki packages too, so they are found where people look for them (#75)
    const path = fromFinder ? takeOpenedFile() : await chooseFile([EXTENSION, SPACE_EXTENSION, ...ANKI_EXTENSIONS])
    if (!path) return null
    // a space file makes a folder, and a space, at the top level
    if (path.toLowerCase().endsWith(`.${SPACE_EXTENSION}`)) return { space: await importInto(path, '') }
    if (isAnkiPackage(path)) return { anki: await importAnki(path) }
    const { file, skipped } = readDeckFile(readFileSync(path))
    const token = deckFile.open(file)
    return deckFilePreview(token, basename(path), file, skipped, planImport(store, media, file))
  })

  handle('data:importDeckFile', async (token: number, choices: DeckFileChoices): Promise<DeckFileResult> => {
    return deckFile.import(token, (file) => service.importDeckFile(media, file, choices, (progress) => emit('deckFile:progress', progress)))
  })

  handle('data:printTarget', async (name: string): Promise<PrintTarget | null> => {
    if (!pdfMaker()) return { browser: true }
    const path = await chooseSavePath(`${safeFileName(name)}.pdf`)
    return path ? { pdf: path } : null
  })

  handle('data:printSheet', async (name: string, html: string, footer: string, target: PrintTarget): Promise<PrintResult> => {
    const folder = join(tmpdir(), 'BrainSpace study sheets')
    mkdirSync(folder, { recursive: true })
    const page = join(folder, `${basename(safeFileName(name))}.html`)
    // for browsers: the footer from the @page rule (the macOS helper draws its own)
    const withFooter = withoutPageMarks(html).replace('</head>', `<style>${pageFooterCss(footer)}</style></head>`)
    const maker = pdfMaker()
    if ('browser' in target || !maker) {
      writeFileSync(page, withFooter, 'utf8')
      Utils.openPath(page)
      return { path: page, pdf: false }
    }
    const path = target.pdf
    rmSync(path, { force: true })
    try {
      if (maker.kind === 'webkit') {
        writeFileSync(page, html, 'utf8')
        await run(maker.path, [page, path, footer])
      } else {
        writeFileSync(page, withFooter, 'utf8')
        const profile = mkdtempSync(join(tmpdir(), 'brainspace-pdf-'))
        try {
          await run(maker.path, chromiumPdfArgs(pathToFileURL(page).href, path, profile))
        } finally {
          rmSync(profile, { recursive: true, force: true })
        }
      }
    } finally {
      rmSync(page, { force: true })
    }
    if (!existsSync(path)) throw new Error('Could not save the PDF')
    Utils.openPath(path)
    return { path, pdf: true }
  })

  return handlers
}
