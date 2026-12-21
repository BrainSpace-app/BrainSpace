import { Electroview, type RPCSchema } from 'electrobun/view'
import type { BrainSpaceApi, ExternalChange, GraphProgress, ImportProgress, MenuCommand, SubdeckMigrationProgress } from '../../shared/api'
import type { PluginNotice } from '../../shared/plugins'
import type { ImportedIntoFolder } from '../../shared/spaceFile'
import { MAX_REQUEST_TIME, type CallRequest, type CallResponse, type EventMessage } from '../../shared/rpc'
import { fromWire, toWire } from '../../shared/wire'

// `window.api`: the main process's API, called through Electrobun's RPC (see main/index.ts and main/handlers.ts).

type BrainSpaceRPC = {
  bun: RPCSchema<{ requests: { invoke: { params: CallRequest; response: CallResponse } }; messages: {} }>
  webview: RPCSchema<{ requests: {}; messages: { event: EventMessage } }>
}

/** Handlers of the main process's events, by event name. */
const listeners = new Map<string, Set<(payload: unknown) => void>>()

const rpc = Electroview.defineRPC<BrainSpaceRPC>({
  maxRequestTime: MAX_REQUEST_TIME,
  handlers: {
    requests: {},
    messages: {
      event: ({ name, payload }: EventMessage) => {
        for (const handler of listeners.get(name) ?? []) handler(fromWire(payload))
      }
    }
  }
})
new Electroview({ rpc })

/** Calls the main process's handler for `channel`; throws its error. */
export const call =
  (channel: string) =>
  async (...args: unknown[]): Promise<never> => {
    const response = await rpc.request.invoke({ channel, args: toWire(args) as unknown[] })
    if (!response.ok) throw new Error(response.error)
    return fromWire(response.value) as never
  }

const on =
  <T>(name: string) =>
  (handler: (payload: T) => void): (() => void) => {
    const set = listeners.get(name) ?? new Set()
    const listener = handler as (payload: unknown) => void
    set.add(listener)
    listeners.set(name, set)
    return () => set.delete(listener)
  }

export const api: BrainSpaceApi = {
  mediaBase: call('app:mediaBase'),
  copyText: call('app:copyText'),
  openExternal: call('app:openExternal'),
  checkForUpdate: call('app:checkForUpdate'),
  testReminder: call('reminders:test'),
  confirmReminder: call('reminders:confirm'),
  appEvent: call('app:event'),
  appInfo: call('app:info'),

  decks: call('decks:list'),
  recentDecks: call('decks:recent'),
  createDeck: call('decks:create'),
  renameDeck: call('decks:rename'),
  moveDeck: call('decks:move'),
  moveDeckToFolder: call('decks:moveToFolder'),
  setDeckLook: call('decks:setLook'),
  deleteDeck: call('decks:delete'),
  getDeckOptions: call('decks:getOptions'),
  setDeckOptions: call('decks:setOptions'),

  addCard: call('cards:add'),
  updateCard: call('cards:update'),
  deleteCards: call('cards:delete'),
  setSuspended: call('cards:suspend'),
  setBookmarked: call('cards:bookmark'),
  resetCards: call('cards:reset'),
  moveCards: call('cards:move'),
  forgetDeck: call('decks:forget'),
  undoChange: call('undo:change'),
  searchCards: call('cards:search'),
  printCards: call('cards:print'),
  saveImage: call('media:saveImage'),
  convertHeic: call('media:convertHeic'),

  study: call('study:session'),
  getFolderOptions: call('folders:getOptions'),
  getFolderRooms: call('folders:getRooms'),
  setFolderOptions: call('folders:setOptions'),
  answer: call('study:answer'),
  undo: call('study:undo'),
  stats: call('stats:get'),
  heatmap: call('stats:heatmap'),
  fsrsFit: call('fsrs:fit'),
  setFsrsFitEnabled: call('fsrs:setFitEnabled'),
  resetFsrsFit: call('fsrs:resetFit'),
  cardGraph: call('cards:graph'),
  cardGraphMethods: call('cards:graphMethods'),
  saveGraphPositions: call('cards:graphPositions'),
  getCard: call('cards:get'),
  cardIntervals: call('cards:intervals'),
  cardStrengths: call('cards:strengths'),
  recentAnswers: call('cards:recent'),
  settings: call('settings:get'),
  appleCalendar: call('appleCalendar:request'),
  setSetting: call('settings:set'),

  importApkg: call('data:importApkg'),
  importCsv: call('data:import'),
  exportCsv: call('data:export'),
  backup: call('data:backup'),
  deckFileInfo: call('data:deckFileInfo'),
  exportDeckFile: call('data:exportDeckFile'),
  openDeckFile: call('data:openDeckFile'),
  importDeckFile: call('data:importDeckFile'),
  printTarget: call('data:printTarget'),
  printSheet: call('data:printSheet'),
  windowAction: call('window:action'),

  mcpStatus: call('mcp:status'),
  mcpConfigure: call('mcp:configure'),
  mcpNewToken: call('mcp:newToken'),
  syncStatus: call('sync:status'),
  syncChooseFolder: call('sync:chooseFolder'),
  syncInspect: call('sync:inspect'),
  syncConnect: call('sync:connect'),
  syncNow: call('sync:now'),
  syncSetFiles: call('sync:setFiles'),
  syncChangePassword: call('sync:changePassword'),
  syncUnlock: call('sync:unlock'),
  syncDisconnect: call('sync:disconnect'),
  syncServerInfo: call('sync:serverInfo'),
  syncSignIn: call('sync:signIn'),
  syncSignInAgain: call('sync:signInAgain'),
  syncStopSignIn: call('sync:stopSignIn'),
  syncShareInfo: call('sync:shareInfo'),
  syncSharePerson: call('sync:sharePerson'),
  syncShare: call('sync:share'),
  syncVerifyMember: call('sync:verifyMember'),
  syncCardVersions: call('sync:cardVersions'),
  syncCardConflict: call('sync:cardConflict'),
  syncRestoreCardVersion: call('sync:restoreCardVersion'),
  syncPresence: call('sync:presence'),
  syncDeleteUpdate: call('sync:deleteUpdate'),
  syncOfferOwnership: call('sync:offerOwnership'),
  syncUnshare: call('sync:unshare'),
  syncRetryRekey: call('sync:retryRekey'),
  syncInvitations: call('sync:invitations'),
  syncAcceptInvitation: call('sync:acceptInvitation'),
  syncDeclineInvitation: call('sync:declineInvitation'),
  syncBlockUser: call('sync:blockUser'),
  syncUnblockUser: call('sync:unblockUser'),
  syncBlocked: call('sync:blocked'),
  syncSessions: call('sync:sessions'),
  syncEndSession: call('sync:endSession'),
  syncSignOutEverywhere: call('sync:signOutEverywhere'),
  syncIdentities: call('sync:identities'),
  syncLinkIdentity: call('sync:linkIdentity'),
  syncUnlinkIdentity: call('sync:unlinkIdentity'),
  syncChangeAccountPassword: call('sync:changeAccountPassword'),
  syncPasswordLink: call('sync:passwordLink'),
  syncStorage: call('sync:storage'),
  onSyncStatus: on('sync:status'),
  onSyncPresence: on('sync:presence'),
  setCardVariants: call('cards:setVariants'),
  addCardVariants: call('cards:addVariants'),
  suggestVariants: call('cardTypes:suggest'),
  judgeTypedAnswer: call('cardTypes:judge'),

  plugins: call('plugin:list'),
  pluginThemes: call('plugin:themes'),
  pluginUiSources: call('plugin:uiSources'),
  pluginUiFile: call('plugin:uiFile'),
  pluginUiReport: call('plugin:uiReport'),
  pluginCall: call('plugin:call'),
  pluginSettings: call('plugin:settings'),
  pluginSetSetting: call('plugin:setSetting'),
  pluginSetEnabled: call('plugin:setEnabled'),
  pluginReload: call('plugin:reload'),
  pluginUninstall: call('plugin:uninstall'),
  pluginStage: call('plugin:stage'),
  pluginStageFolder: call('plugin:stageFolder'),
  pluginInstall: call('plugin:install'),
  pluginDiscardStaged: call('plugin:discardStaged'),
  pluginNotices: call('plugin:notices'),
  pluginDismissNotice: call('plugin:dismissNotice'),
  importPlugin: call('data:importPlugin'),
  exportPlugin: call('data:exportPlugin'),

  notesFolder: call('notes:folder'),
  chooseNotesFolder: call('notes:chooseFolder'),
  noteFiles: call('notes:files'),
  addNoteFiles: call('notes:addFiles'),
  openNoteFile: call('notes:openFile'),
  noteApps: call('notes:apps'),
  saveNoteCopy: call('notes:saveCopy'),
  openNoteWith: call('notes:openWith'),
  chooseApp: call('notes:chooseApp'),
  noteFileIcons: call('notes:fileIcons'),
  saveNoteFile: async (folder: string, name: string, file: Blob): Promise<string> => {
    const base = (await call('app:mediaBase')()) as string
    const query = new URLSearchParams({ folder, name }).toString()
    const response = await fetch(`${base}/notes-upload?${query}`, { method: 'POST', body: file })
    if (!response.ok) throw new Error((await response.text()) || 'Could not write the file')
    return ((await response.json()) as { path: string }).path
  },
  noteTree: call('notes:tree'),
  readNote: call('notes:read'),
  noteDates: call('notes:dates'),
  writeNote: call('notes:write'),
  createNote: call('notes:createNote'),
  createNoteFolder: call('notes:createFolder'),
  renameNote: call('notes:rename'),
  moveNote: call('notes:move'),
  noteBacklinks: call('notes:backlinks'),
  searchNotes: call('notes:search'),
  saveNoteImage: call('notes:saveImage'),
  deleteNote: call('notes:delete'),
  restoreNote: call('notes:restore'),
  revealNote: call('notes:reveal'),

  pdfList: call('pdfs:list'),
  importPdfs: call('pdfs:import'),
  pdfAnnotations: call('pdfs:annotations'),
  addPdfAnnotation: call('pdfs:addAnnotation'),
  updatePdfAnnotation: call('pdfs:updateAnnotation'),
  deletePdfAnnotation: call('pdfs:deleteAnnotation'),
  searchPdfs: call('pdfs:search'),

  onPluginsChanged: on<void>('plugins:changed'),
  onPluginMenuItem: on<{ pluginId: string; itemId: string }>('plugins:menuItem'),
  onPluginNotice: on<PluginNotice>('plugins:notice'),
  onPluginMessage: on<{ id: string; name: string; payload: unknown }>('plugins:message'),
  setMenuSpaces: call('app:menuSpaces'),
  setPluginBlocks: call('app:pluginBlocks'),
  setCurrentView: call('app:currentView'),
  exportFolder: call('notes:exportFolder'),
  importIntoFolder: call('notes:importIntoFolder'),
  importFileInto: async (file: Blob, name: string, into: string): Promise<ImportedIntoFolder> => {
    const base = (await call('app:mediaBase')()) as string
    const query = new URLSearchParams({ name, into }).toString()
    const response = await fetch(`${base}/import-upload?${query}`, { method: 'POST', body: file })
    if (!response.ok) throw new Error((await response.text()) || 'Could not import the file')
    return (await response.json()) as ImportedIntoFolder
  },
  onMenu: on<MenuCommand>('menu'),
  onDataChanged: on<void>('data:changed'),
  onExternalChange: on<ExternalChange>('mcp:changed'),
  onDeckFileOpened: on<void>('deckFile:opened'),
  onDeckFileProgress: on<ImportProgress>('deckFile:progress'),
  onImportProgress: on<ImportProgress>('import:progress'),
  subdeckMigration: call('migration:progress'),
  onSubdeckMigration: on<SubdeckMigrationProgress>('migration:progress'),
  onGraphProgress: on<GraphProgress>('graph:progress'),

  ownTitleBar: call('window:ownTitleBar'),
  minimizeWindow: call('window:minimize'),
  toggleMaximizeWindow: call('window:toggleMaximize'),
  isWindowMaximized: call('window:isMaximized'),
  closeWindow: call('window:close'),
  onWindowMaximized: on<boolean>('window:maximized')
}
