import { Electroview, type RPCSchema } from 'electrobun/view'
import type { BrainSpaceApi, ExternalChange, GraphProgress, ImportProgress, MenuCommand } from '../../shared/api'
import type { ListenEvent } from '../../shared/dialog'
import type { ChatEvent } from '../../shared/chat'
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

  decks: call('decks:list'),
  recentDecks: call('decks:recent'),
  createDeck: call('decks:create'),
  renameDeck: call('decks:rename'),
  moveDeck: call('decks:move'),
  setDeckLook: call('decks:setLook'),
  setDeckDashboard: call('decks:setDashboard'),
  deleteDeck: call('decks:delete'),
  getDeckOptions: call('decks:getOptions'),
  setDeckOptions: call('decks:setOptions'),

  addCard: call('cards:add'),
  updateCard: call('cards:update'),
  deleteCards: call('cards:delete'),
  setSuspended: call('cards:suspend'),
  resetCards: call('cards:reset'),
  moveCards: call('cards:move'),
  forgetDeck: call('decks:forget'),
  undoChange: call('undo:change'),
  searchCards: call('cards:search'),
  printCards: call('cards:print'),
  saveImage: call('media:saveImage'),
  convertHeic: call('media:convertHeic'),

  study: call('study:session'),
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
  settings: call('settings:get'),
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
  syncChangePassword: call('sync:changePassword'),
  syncUnlock: call('sync:unlock'),
  syncDisconnect: call('sync:disconnect'),
  syncServerInfo: call('sync:serverInfo'),
  syncSignIn: call('sync:signIn'),
  syncStopSignIn: call('sync:stopSignIn'),
  syncShareInfo: call('sync:shareInfo'),
  syncSharePerson: call('sync:sharePerson'),
  syncShare: call('sync:share'),
  syncUnshare: call('sync:unshare'),
  onSyncStatus: on('sync:status'),
  dialogStatus: call('dialog:status'),
  dialogConfigure: call('dialog:configure'),
  dialogSetKey: call('dialog:setKey'),
  dialogQuestion: call('dialog:question'),
  dialogDeckLanguage: call('dialog:deckLanguage'),
  dialogSetDeckLanguage: call('dialog:setDeckLanguage'),
  dialogGrade: call('dialog:grade'),
  dialogListen: call('dialog:listen'),
  dialogStopListening: call('dialog:stopListening'),
  dialogVoice: call('dialog:voice'),
  dialogSay: call('dialog:say'),
  dialogStopSaying: call('dialog:stopSaying'),
  chatClaudeStatus: call('chat:claudeStatus'),
  chatSetClaudePath: call('chat:setClaudePath'),
  chatConversations: call('chat:conversations'),
  chatCreate: call('chat:create'),
  chatRename: call('chat:rename'),
  chatDelete: call('chat:delete'),
  chatMessages: call('chat:messages'),
  chatSend: call('chat:send'),
  chatStop: call('chat:stop'),
  chatDecide: call('chat:decide'),
  chatApprovals: call('chat:approvals'),
  chatSetModel: call('chat:setModel'),
  chatModels: call('chat:models'),
  chatUndo: call('chat:undo'),
  setCardVariants: call('cards:setVariants'),
  addCardVariants: call('cards:addVariants'),
  suggestVariants: call('cardTypes:suggest'),
  judgeTypedAnswer: call('cardTypes:judge'),

  notesFolder: call('notes:folder'),
  chooseNotesFolder: call('notes:chooseFolder'),
  noteTree: call('notes:tree'),
  readNote: call('notes:read'),
  writeNote: call('notes:write'),
  createNote: call('notes:createNote'),
  createNoteFolder: call('notes:createFolder'),
  renameNote: call('notes:rename'),
  moveNote: call('notes:move'),
  noteBacklinks: call('notes:backlinks'),
  searchNotes: call('notes:search'),
  saveNoteImage: call('notes:saveImage'),
  deleteNote: call('notes:delete'),
  revealNote: call('notes:reveal'),

  onChatEvent: on<ChatEvent>('chat:event'),
  onDialogListening: on<ListenEvent>('dialog:listening'),
  onMenu: on<MenuCommand>('menu'),
  onDataChanged: on<void>('data:changed'),
  onExternalChange: on<ExternalChange>('mcp:changed'),
  onDeckFileOpened: on<void>('deckFile:opened'),
  onDeckFileProgress: on<ImportProgress>('deckFile:progress'),
  onImportProgress: on<ImportProgress>('import:progress'),
  onGraphProgress: on<GraphProgress>('graph:progress'),

  ownTitleBar: call('window:ownTitleBar'),
  minimizeWindow: call('window:minimize'),
  toggleMaximizeWindow: call('window:toggleMaximize'),
  isWindowMaximized: call('window:isMaximized'),
  closeWindow: call('window:close'),
  onWindowMaximized: on<boolean>('window:maximized')
}
