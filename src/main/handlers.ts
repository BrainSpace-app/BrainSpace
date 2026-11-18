import { Updater, Utils } from 'electrobun/main'
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, extname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { CardInput, DeckFileChoices, DeckFileInfo, DeckFileOptions, DeckFilePreview, DeckFileResult, DeckLook, DeckOptions, ExportResult, GraphPositions, GraphRequest, ImportProgress, ImportResult, PrintResult, PrintTarget } from '../shared/api'
import type { Rating } from '../shared/scheduler'
import type { Store } from './db'
import { EXTENSION, fileInfo, planImport, readDeckFile, writeDeckFile, type DeckFile } from './deckFile'
import { importApkgFile } from './importApkg'
import { dialogFileTypes } from './fileDialog'
import { topicResolution } from './cardGraph'
import { WORDS, type GraphMethods } from './graphMethods'
import { heicToJpeg } from './heic'
import type { MediaStore } from './media'
import { helperPath } from './native'
import { chromiumCandidates, chromiumPdfArgs, pageFooterCss, withoutPageMarks } from './studySheet'
import { newToken, type McpController } from './mcp'
import { PRIVATE_SETTINGS, type DialogController } from './dialog'
import type { DialogConfig, DialogExchange, DialogLanguage } from '../shared/dialog'
import type { McpConfig } from '../shared/mcpTools'
import type { ChatAttachment } from '../shared/chat'
import type { ChatController } from './chat'
import { CARD_TYPE_SETTING, JUDGEMENT_SCHEMA, JUDGE_MODEL, SUGGESTION_SCHEMA, VARIANT_TYPES, readCardTypeSettings, judgementPrompt, parseJudgement, parseSuggestions, suggestionPrompt, type Variant, type VariantType } from '../shared/cardTypes'
import type { Service } from './service'
import type { SyncConnect, SyncPlace, SyncRole, SyncTarget } from '../shared/sync'
import { scrubBackup, SYNC_SETTING, type SyncController } from './sync'
import { checkForUpdateIfOn } from './updateCheck'

const stamp = (): string => new Date().toISOString().slice(0, 10)

/** Sends an event to the window, e.g. import progress. */
export type Emit = (name: string, payload?: unknown) => void

/** The main process's API by channel name; the window's `window.api` calls these (see bridge.ts). */
export type Handlers = Record<string, (...args: never[]) => unknown>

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

const safeFileName = (name: string): string => name.replace(/[/\\:*?"<>|]/g, '-').trim() || 'BrainSpace'

/** The folder exports were last saved in, offered first the next time. */
let lastFolder: string | null = null

/**
 * Where to save a file. There is no native save dialog: the user picks a folder, and the file gets this name
 * there (with a number added if it exists). Null when cancelled.
 */
async function chooseSavePath(fileName: string): Promise<string | null> {
  const [folder] = await Utils.openFileDialog({
    startingFolder: lastFolder ?? Utils.paths.downloads,
    canChooseFiles: false,
    canChooseDirectory: true,
    allowsMultipleSelection: false
  })
  if (!folder) return null
  lastFolder = folder
  return freePath(join(folder, fileName))
}

/** The app's version, written into deck files. */
async function appVersion(): Promise<string> {
  try {
    return (await Updater.getLocalInfo()).version
  } catch {
    return ''
  }
}

/** One file with one of these extensions, or null when cancelled. */
async function chooseFile(extensions: string[]): Promise<string | null> {
  const [file] = await Utils.openFileDialog({
    startingFolder: lastFolder ?? Utils.paths.documents,
    allowedFileTypes: dialogFileTypes(extensions),
    canChooseFiles: true,
    canChooseDirectory: false,
    allowsMultipleSelection: false
  })
  return file ?? null
}

/** Connects the UI to the service (shared with the MCP server, so undo works across both). */
export function createHandlers(
  { service, store, media, mcp, voice, chat, sync, graphMethods, mediaBase, takeOpenedFile }: {
    service: Service
    store: Store
    media: MediaStore
    mcp: McpController
    voice: DialogController
    chat: ChatController
    sync: SyncController
    /** The ways to compare cards in the card graph, with the installed plug-ins. */
    graphMethods: GraphMethods
    mediaBase: string
    /** The deck file opened in Finder that the window has not taken yet, if any; taking it clears it. */
    takeOpenedFile: () => string | null
  },
  emit: Emit
): Handlers {
  const handlers: Handlers = {}
  const handle = <A extends unknown[], R>(channel: string, fn: (...args: A) => R | Promise<R>): void => {
    handlers[channel] = fn
  }

  handle('app:mediaBase', () => mediaBase)
  handle('app:copyText', (text: string) => Utils.clipboardWriteText(text))
  // links in the assistant's answers open in the system browser, never in the app's window
  handle('app:openExternal', (url: string) => {
    if (!/^(https?:|mailto:)/i.test(url)) throw new Error('Only web and mail links can be opened')
    Utils.openExternal(url)
  })

  handle('app:checkForUpdate', async () => {
    const current = await appVersion()
    return current ? checkForUpdateIfOn(current, service) : null
  })

  handle('decks:list', () => service.decks())
  handle('decks:recent', () => service.recentDecks())
  handle('decks:create', (name: string, parentId: number | null) => service.createDeck(name, parentId))
  handle('decks:rename', (id: number, name: string) => service.renameDeck(id, name))
  handle('decks:setLook', (id: number, look: DeckLook) => service.setDeckLook(id, look))
  handle('decks:setDashboard', (id: number, layout: unknown) => service.setDeckDashboard(id, layout))
  handle('decks:move', (id: number, parentId: number | null) => service.moveDeck(id, parentId))
  handle('decks:delete', (id: number) => service.deleteDeck(id))
  handle('decks:getOptions', (id: number) => service.getDeckOptions(id))
  handle('decks:setOptions', (id: number, o: DeckOptions) => service.setDeckOptions(id, o))

  handle('cards:add', (input: CardInput) => service.addCard(input))
  handle('cards:update', (id: number, input: CardInput) => service.updateCard(id, input))
  handle('cards:delete', (ids: number[]) => service.deleteCards(ids))
  handle('cards:suspend', (ids: number[], suspended: boolean) => service.setSuspended(ids, suspended))
  handle('cards:reset', (ids: number[]) => service.resetCards(ids))
  handle('cards:move', (ids: number[], deckId: number) => service.moveCards(ids, deckId))
  handle('decks:forget', (deckId: number) => service.forgetDeck(deckId))
  handle('undo:change', (token: number) => service.undoChange(token))
  handle('cards:print', (deckId: number) => service.printCards(deckId))
  handle('cards:search', (query: string, deckId: number | null, limit?: number) => service.searchCards(query, deckId, limit))
  handle('media:saveImage', (name: string, data: Uint8Array) => media.saveImage(name, data))
  handle('media:convertHeic', (name: string, data: Uint8Array) => heicToJpeg(name, data))

  handle('study:session', (deckId: number) => service.study(deckId))
  handle('study:answer', (cardId: number, rating: Rating, takenMs: number) => service.answer(cardId, rating, takenMs))
  handle('study:undo', () => service.undo())
  handle('stats:get', (deckId: number | null) => service.stats(deckId))
  handle('stats:heatmap', (deckId: number | null) => service.heatmap(deckId))
  handle('cards:graph', (deckId: number | null, method: string = WORDS, request: GraphRequest = {}) =>
    graphMethods
      .graph(service, deckId, method, (progress) => emit('graph:progress', progress), {
        resolution: topicResolution(request.topicSize),
        ignoredWords: Array.isArray(request.ignoredWords) ? request.ignoredWords.filter((w) => typeof w === 'string') : []
      })
      .then((graph) => service.rememberGraph(deckId, graph))
  )
  handle('cards:graphMethods', () => graphMethods.list())
  handle('cards:graphPositions', (deckId: number | null, method: string, positions: GraphPositions) =>
    service.saveGraphPositions(deckId, method, positions)
  )
  handle('cards:get', (id: number) => service.getCard(id))
  handle('cards:intervals', (id: number) => service.cardIntervals(id))
  // without the OpenAI key, which only the main process uses
  handle('fsrs:fit', () => service.fsrsFit())
  handle('fsrs:setFitEnabled', (enabled: boolean) => service.setFsrsFitEnabled(enabled))
  handle('fsrs:resetFit', () => service.resetFsrsFit())
  handle('settings:get', () => {
    const settings = service.settings()
    for (const key of [...PRIVATE_SETTINGS, SYNC_SETTING]) delete settings[key]
    return settings
  })
  handle('dialog:status', () => voice.status())
  handle('dialog:configure', (change: Partial<DialogConfig>) => voice.configure(change))
  handle('dialog:setKey', (key: string) => voice.setKey(key))
  handle('dialog:question', (cardId: number, deckId: number, history: DialogExchange[]) => voice.question(cardId, deckId, history))
  handle('dialog:deckLanguage', (deckId: number) => voice.deckLanguage(deckId))
  handle('dialog:setDeckLanguage', (deckId: number, language: DialogLanguage | null) => voice.setDeckLanguage(deckId, language))
  handle('dialog:grade', (cardId: number, question: string, answer: string) => voice.grade(cardId, question, answer))
  handle('dialog:stopListening', () => voice.stopListening())
  handle('dialog:voice', (text: string) => voice.voice(text))
  handle('dialog:say', (text: string, rate: number) => voice.say(text, rate))
  handle('dialog:stopSaying', () => voice.stopSaying())
  handle('dialog:listen', (locale: string) => voice.listen(locale, (e) => emit('dialog:listening', e)))
  handle('mcp:status', () => mcp.status())
  handle('mcp:configure', (change: Partial<McpConfig>) => mcp.configure(change))
  handle('mcp:newToken', () => mcp.configure({ token: newToken() }))
  handle('settings:set', (key: string, value: unknown) => {
    // the sync's settings hold its secrets and are only changed through the sync channels
    if (key === SYNC_SETTING) throw new Error('This setting cannot be changed from the window')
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
  handle('sync:changePassword', (place: SyncPlace, password: string) => sync.changePassword(place, password))
  handle('sync:unlock', (place: SyncPlace, input: { password: string | null; webdavPassword: string | null }) => sync.unlock(place, input))
  handle('sync:disconnect', (place: SyncPlace) => sync.disconnect(place))
  handle('sync:serverInfo', (address: string) => sync.serverInfo(address))
  handle('sync:signIn', (address: string, how: 'window' | 'browser') => sync.signIn(address, how))
  handle('sync:stopSignIn', () => sync.stopSignIn())
  handle('sync:shareInfo', (deckId: number) => sync.shareInfo(deckId))
  handle('sync:sharePerson', (name: string) => sync.sharePerson(name))
  handle('sync:share', (deckId: number, name: string, role: Exclude<SyncRole, 'owner'>, confirmed: string) => sync.share(deckId, name, role, confirmed))
  handle('sync:unshare', (deckId: number, name: string) => sync.unshare(deckId, name))

  handle('chat:claudeStatus', () => chat.claudeStatus())
  handle('chat:setClaudePath', (path: string | null) => chat.setClaudePath(path))
  handle('chat:conversations', () => chat.conversations())
  handle('chat:create', () => chat.createConversation())
  handle('chat:rename', (id: number, title: string) => chat.renameConversation(id, title))
  handle('chat:delete', (id: number) => chat.deleteConversation(id))
  handle('chat:messages', (id: number, beforeId: number | null) => chat.messages(id, beforeId))
  handle('chat:send', (id: number, text: string, attachments: ChatAttachment[]) => chat.send(id, text, attachments))
  handle('chat:stop', (id: number) => chat.stop(id))
  handle('chat:decide', (approvalId: string, allow: boolean) => chat.decide(approvalId, allow))
  handle('chat:approvals', (id: number) => chat.approvals(id))
  handle('chat:setModel', (id: number, model: string | null) => chat.setModel(id, model))
  handle('chat:models', () => chat.availableModels())
  handle('chat:undo', (messageId: number, conversationId: number) => chat.undo(messageId, conversationId))

  // card types (shared/cardTypes.ts), with the learner's own Claude Code
  handle('cards:setVariants', (id: number, variants: Variant[]) => service.setCardVariants(id, variants))
  handle('cards:addVariants', (id: number, variants: Variant[]) => service.addCardVariants(id, variants))
  /** The learner's card type settings: whether the feature is on, and the Claude model it uses. */
  const cardTypes = () => readCardTypeSettings(service.settings()[CARD_TYPE_SETTING])
  const cardTypesOn = (): void => {
    if (!cardTypes().on) throw new Error('Card types are switched off in Settings')
  }
  handle('cardTypes:suggest', async (front: string, back: string, types: VariantType[]) => {
    cardTypesOn()
    const asked = VARIANT_TYPES.filter((t) => types.includes(t))
    if (!asked.length) throw new Error('Choose at least one card type')
    const variants = parseSuggestions(await chat.complete(suggestionPrompt(front, back, asked), SUGGESTION_SCHEMA, { model: cardTypes().model }), asked)
    if (!variants.length) throw new Error('Claude found no variant that suits this card')
    return variants
  })
  handle('cardTypes:judge', async (question: string, expected: string, given: string) => {
    cardTypesOn()
    return parseJudgement(await chat.complete(judgementPrompt(question, expected, given), JUDGEMENT_SCHEMA, { timeoutMs: 60_000, model: cardTypes().model ?? JUDGE_MODEL }))
  })

  handle('data:import', async (deckId: number): Promise<ImportResult | null> => {
    const file = await chooseFile(['csv', 'tsv', 'txt'])
    return file ? service.importText(readFileSync(file, 'utf8'), deckId) : null
  })

  handle('data:importApkg', async (): Promise<ImportResult | null> => {
    const file = await chooseFile(['apkg'])
    if (!file) return null
    const send = (progress: ImportProgress): void => emit('import:progress', progress)
    try {
      return await importApkgFile(file, store, media, send)
    } finally {
      send({ phase: 'done', done: 1, total: 1 })
    }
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
  let opened: { token: number; file: DeckFile } | null = null
  let lastToken = 0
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

  handle('data:openDeckFile', async (fromFinder?: boolean): Promise<DeckFilePreview | null> => {
    const path = fromFinder ? takeOpenedFile() : await chooseFile([EXTENSION])
    if (!path) return null
    const { file, skipped } = readDeckFile(readFileSync(path))
    const top = file.decks[0]
    const cover = top.cover ? file.images.get(top.cover) : undefined
    opened = { token: ++lastToken, file }
    const m = file.manifest
    return {
      token: opened.token,
      fileName: basename(path),
      name: m.name,
      icon: m.icon,
      description: m.description,
      author: m.author,
      exportedAt: m.exportedAt,
      decks: file.decks.length,
      cards: file.cards.length,
      progress: m.progress,
      cover: cover && top.cover ? { name: top.cover, data: cover } : null,
      skipped,
      plan: planImport(store, media, file)
    }
  })

  handle('data:importDeckFile', async (token: number, choices: DeckFileChoices): Promise<DeckFileResult> => {
    if (!opened || opened.token !== token) throw new Error('Open the deck file again to import it')
    const result = await service.importDeckFile(media, opened.file, choices, (progress) => emit('deckFile:progress', progress))
    if (opened?.token === token) opened = null
    return result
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
