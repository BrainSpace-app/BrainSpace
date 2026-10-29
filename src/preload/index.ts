import { contextBridge, ipcRenderer } from 'electron'
import type { BrainSpaceApi, ImportProgress } from '../shared/api'

const call =
  (channel: string) =>
  (...args: unknown[]) =>
    ipcRenderer.invoke(channel, ...args)

const api: BrainSpaceApi = {
  decks: call('decks:list'),
  createDeck: call('decks:create'),
  renameDeck: call('decks:rename'),
  moveDeck: call('decks:move'),
  setDeckLook: call('decks:setLook'),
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

  mcpStatus: call('mcp:status'),
  mcpConfigure: call('mcp:configure'),
  mcpNewToken: call('mcp:newToken'),
  onDataChanged: (handler) => {
    const listener = (): void => handler()
    ipcRenderer.on('data:changed', listener)
    return () => ipcRenderer.removeListener('data:changed', listener)
  },

  onImportProgress: (handler) => {
    const listener = (_: unknown, progress: ImportProgress): void => handler(progress)
    ipcRenderer.on('import:progress', listener)
    return () => ipcRenderer.removeListener('import:progress', listener)
  }
}

contextBridge.exposeInMainWorld('api', api)
