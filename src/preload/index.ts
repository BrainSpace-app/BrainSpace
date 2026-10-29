import { contextBridge, ipcRenderer } from 'electron'
import type { BrainSpaceApi } from '../shared/api'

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
  undoCardChange: call('cards:undo'),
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
  backup: call('data:backup')
}

contextBridge.exposeInMainWorld('api', api)
