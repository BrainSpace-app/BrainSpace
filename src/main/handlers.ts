import { Utils } from 'electrobun/main'
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, extname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { CardInput, DeckLook, DeckOptions, ExportResult, ImportProgress, ImportResult, PrintResult, PrintTarget } from '../shared/api'
import type { Rating } from '../shared/scheduler'
import type { Store } from './db'
import { importApkgFile } from './importApkg'
import { heicToJpeg } from './heic'
import type { MediaStore } from './media'
import { helperPath } from './native'
import { chromiumCandidates, chromiumPdfArgs, pageFooterCss } from './studySheet'
import { newToken, type McpController } from './mcp'
import { PRIVATE_SETTINGS, type DialogController } from './dialog'
import type { DialogConfig, DialogExchange, DialogLanguage } from '../shared/dialog'
import type { McpConfig } from '../shared/mcpTools'
import type { ChatAttachment } from '../shared/chat'
import type { ChatController } from './chat'
import type { Service } from './service'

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

/** One file of these types, or null when cancelled. */
async function chooseFile(types: string): Promise<string | null> {
  const [file] = await Utils.openFileDialog({
    startingFolder: lastFolder ?? Utils.paths.documents,
    allowedFileTypes: types,
    canChooseFiles: true,
    canChooseDirectory: false,
    allowsMultipleSelection: false
  })
  return file ?? null
}

/** Connects the UI to the service (shared with the MCP server, so undo works across both). */
export function createHandlers(
  { service, store, media, mcp, voice, chat, mediaBase }: {
    service: Service
    store: Store
    media: MediaStore
    mcp: McpController
    voice: DialogController
    chat: ChatController
    mediaBase: string
  },
  emit: Emit
): Handlers {
  const handlers: Handlers = {}
  const handle = <A extends unknown[], R>(channel: string, fn: (...args: A) => R | Promise<R>): void => {
    handlers[channel] = fn as unknown as Handlers[string]
  }

  handle('app:mediaBase', () => mediaBase)
  handle('app:copyText', (text: string) => Utils.clipboardWriteText(text))
  // links in the assistant's answers open in the system browser, never in the app's window
  handle('app:openExternal', (url: string) => {
    if (!/^(https?:|mailto:)/i.test(url)) throw new Error('Only web and mail links can be opened')
    Utils.openExternal(url)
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
  // without the OpenAI key, which only the main process uses
  handle('settings:get', () => {
    const settings = service.settings()
    for (const key of PRIVATE_SETTINGS) delete settings[key]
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
  handle('settings:set', (key: string, value: unknown) => service.setSetting(key, value))

  handle('chat:claudeStatus', () => chat.claudeStatus())
  handle('chat:setClaudePath', (path: string | null) => chat.setClaudePath(path))
  handle('chat:conversations', () => chat.conversations())
  handle('chat:create', (title?: string) => chat.createConversation(title))
  handle('chat:rename', (id: number, title: string) => chat.renameConversation(id, title))
  handle('chat:delete', (id: number) => chat.deleteConversation(id))
  handle('chat:messages', (id: number, beforeId: number | null, limit?: number) => chat.messages(id, beforeId, limit))
  handle('chat:send', (id: number, text: string, attachments: ChatAttachment[]) => chat.send(id, text, attachments))
  handle('chat:stop', (id: number) => chat.stop(id))
  handle('chat:decide', (approvalId: string, allow: boolean) => chat.decide(approvalId, allow))
  handle('chat:approvals', (id: number) => chat.approvals(id))
  handle('chat:setModel', (id: number, model: string | null) => chat.setModel(id, model))
  handle('chat:models', () => chat.availableModels())
  handle('chat:undo', (messageId: number, conversationId: number) => chat.undo(messageId, conversationId))

  handle('data:import', async (deckId: number): Promise<ImportResult | null> => {
    const file = await chooseFile('csv,tsv,txt')
    return file ? service.importText(readFileSync(file, 'utf8'), deckId) : null
  })

  handle('data:importApkg', async (): Promise<ImportResult | null> => {
    const file = await chooseFile('apkg')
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
    Utils.showItemInFolder(path)
    return path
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
    const withFooter = html.replace('</head>', `<style>${pageFooterCss(footer)}</style></head>`)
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
