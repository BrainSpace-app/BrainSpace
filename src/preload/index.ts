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
  deleteDeck: call('decks:delete'),
  getDeckOptions: call('decks:getOptions'),
  setDeckOptions: call('decks:setOptions'),

  addCard: call('cards:add'),
  updateCard: call('cards:update'),
  deleteCard: call('cards:delete'),
  setSuspended: call('cards:suspend'),
  resetCard: call('cards:reset'),
  searchCards: call('cards:search'),
  saveImage: call('media:saveImage'),
  convertHeic: call('media:convertHeic'),

  study: call('study:session'),
  answer: call('study:answer'),
  undo: call('study:undo'),
  stats: call('stats:get'),

  importApkg: call('data:importApkg'),
  importCsv: call('data:import'),
  exportCsv: call('data:export'),
  backup: call('data:backup')
}

contextBridge.exposeInMainWorld('api', api)
