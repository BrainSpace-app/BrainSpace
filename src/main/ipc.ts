import { BrowserWindow, dialog, ipcMain, type OpenDialogOptions, type SaveDialogOptions } from 'electron'
import { readFileSync, writeFileSync } from 'node:fs'
import type { CardInput, DeckLook, DeckOptions, ExportResult, ImportResult } from '../shared/api'
import type { Rating } from '../shared/scheduler'
import type { Store } from './db'
import { readApkg } from './apkg'
import { heicToJpeg } from './heic'
import { renameMediaRefs, type MediaStore } from './media'
import { Service } from './service'

const CSV_FILTER = [{ name: 'Cards (CSV, TSV, text)', extensions: ['csv', 'tsv', 'txt'] }]

const stamp = (): string => new Date().toISOString().slice(0, 10)

export function registerIpc(store: Store, media: MediaStore): void {
  const service = new Service(store)
  const handle = <A extends unknown[], R>(channel: string, fn: (...args: A) => R | Promise<R>): void => {
    ipcMain.handle(channel, (_e, ...args) => fn(...(args as A)))
  }

  handle('decks:list', () => service.decks())
  handle('decks:create', (name: string, parentId: number | null) => service.createDeck(name, parentId))
  handle('decks:rename', (id: number, name: string) => service.renameDeck(id, name))
  handle('decks:setLook', (id: number, look: DeckLook) => service.setDeckLook(id, look))
  handle('decks:move', (id: number, parentId: number | null) => service.moveDeck(id, parentId))
  handle('decks:delete', (id: number) => service.deleteDeck(id))
  handle('decks:getOptions', (id: number) => service.getDeckOptions(id))
  handle('decks:setOptions', (id: number, o: DeckOptions) => service.setDeckOptions(id, o))

  handle('cards:add', (input: CardInput) => service.addCard(input))
  handle('cards:update', (id: number, input: CardInput) => service.updateCard(id, input))
  handle('cards:delete', (ids: number[]) => service.deleteCards(ids))
  handle('cards:suspend', (ids: number[], suspended: boolean) => service.setSuspended(ids, suspended))
  handle('cards:reset', (ids: number[]) => service.resetCards(ids))
  handle('cards:undo', (token: number) => service.undoCardChange(token))
  handle('cards:search', (query: string, deckId: number | null) => service.searchCards(query, deckId))
  handle('media:saveImage', (name: string, data: Uint8Array) => media.saveImage(name, data))
  handle('media:convertHeic', (name: string, data: Uint8Array) => heicToJpeg(name, data))

  handle('study:session', (deckId: number) => service.study(deckId))
  handle('study:answer', (cardId: number, rating: Rating, takenMs: number) => service.answer(cardId, rating, takenMs))
  handle('study:undo', () => service.undo())
  handle('stats:get', (deckId: number | null) => service.stats(deckId))
  handle('stats:heatmap', (deckId: number | null) => service.heatmap(deckId))
  handle('settings:get', () => service.settings())
  handle('settings:set', (key: string, value: unknown) => service.setSetting(key, value))

  const win = (): BrowserWindow | undefined => BrowserWindow.getFocusedWindow() ?? undefined
  const open = (o: OpenDialogOptions) => {
    const w = win()
    return w ? dialog.showOpenDialog(w, o) : dialog.showOpenDialog(o)
  }
  const save = (o: SaveDialogOptions) => {
    const w = win()
    return w ? dialog.showSaveDialog(w, o) : dialog.showSaveDialog(o)
  }

  handle('data:import', async (deckId: number): Promise<ImportResult | null> => {
    const r = await open({ properties: ['openFile'], filters: CSV_FILTER })
    if (r.canceled || r.filePaths.length === 0) return null
    return service.importText(readFileSync(r.filePaths[0], 'utf8'), deckId)
  })

  handle('data:importApkg', async (): Promise<ImportResult | null> => {
    const r = await open({ properties: ['openFile'], filters: [{ name: 'Anki deck package', extensions: ['apkg'] }] })
    if (r.canceled || !r.filePaths.length) return null
    const { rows, skipped, media: files } = readApkg(readFileSync(r.filePaths[0]))
    const renamed = new Map<string, string>()
    for (const file of files) {
      const stored = media.save(file.name, file.data)
      if (stored !== file.name) renamed.set(file.name, stored)
    }
    const fixed = renamed.size
      ? rows.map((row) => ({ ...row, front: renameMediaRefs(row.front, renamed), back: renameMediaRefs(row.back, renamed) }))
      : rows
    return { ...store.importCards(fixed, 0, Date.now()), skipped }
  })

  handle('data:export', async (deckId: number | null): Promise<ExportResult | null> => {
    const r = await save({ defaultPath: `brainspace-cards-${stamp()}.csv`, filters: CSV_FILTER })
    if (r.canceled || !r.filePath) return null
    const { text, count } = service.exportText(deckId)
    // BOM so Excel reads the UTF-8 correctly
    writeFileSync(r.filePath, '﻿' + text, 'utf8')
    return { count, path: r.filePath }
  })

  handle('data:backup', async (): Promise<string | null> => {
    const r = await save({
      defaultPath: `brainspace-backup-${stamp()}.db`,
      filters: [{ name: 'BrainSpace database', extensions: ['db'] }]
    })
    if (r.canceled || !r.filePath) return null
    await store.backup(r.filePath)
    return r.filePath
  })
}
