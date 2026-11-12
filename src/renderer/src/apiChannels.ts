import type { BrainSpaceApi, ImportProgress, MenuCommand } from '../../shared/api'
import type { ListenEvent } from '../../shared/dialog'
import type { ChatEvent } from '../../shared/chat'

// `window.api` by channel: the desktop's bridge (bridge.ts, Electrobun RPC to the main process) and the mobile
// app's (src/mobile/bridge.ts, a worker) both build it from their own `call` and `on`.

/** Calls the handler for `channel`; throws its error. */
export type Call = (channel: string) => (...args: unknown[]) => Promise<never>
/** Listens to the event `name`; returns how to stop. */
export type On = <T>(name: string) => (handler: (payload: T) => void) => () => void

export function buildApi(call: Call, on: On): BrainSpaceApi {
  return {
    mediaBase: call('app:mediaBase'),
    copyText: call('app:copyText'),
    openExternal: call('app:openExternal'),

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

    onChatEvent: on<ChatEvent>('chat:event'),
    onDialogListening: on<ListenEvent>('dialog:listening'),
    onMenu: on<MenuCommand>('menu'),
    onDataChanged: on<void>('data:changed'),
    onDeckFileOpened: on<void>('deckFile:opened'),
    onDeckFileProgress: on<ImportProgress>('deckFile:progress'),
    onImportProgress: on<ImportProgress>('import:progress'),

    ownTitleBar: call('window:ownTitleBar'),
    minimizeWindow: call('window:minimize'),
    toggleMaximizeWindow: call('window:toggleMaximize'),
    isWindowMaximized: call('window:isMaximized'),
    closeWindow: call('window:close'),
    onWindowMaximized: on<boolean>('window:maximized'),
    onBack: on<void>('app:back')
  }
}
