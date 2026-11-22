import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { serve } from '../../../src/shared/pluginBackend'
import { DialogController, findSpeechHelper } from './controller'
import type { DialogConfig, DialogExchange, DialogLanguage } from './types'

const handlers: Parameters<typeof serve>[0] = {}
const backend = serve(handlers)
const dialog = new DialogController({
  host: (name, ...args) => backend.host(name, ...args),
  emit: (name, payload) => backend.emit(name, payload),
  speechHelper: findSpeechHelper(dirname(fileURLToPath(import.meta.url)))
})

Object.assign(handlers, {
  status: () => dialog.status(),
  configure: (change: Partial<DialogConfig>) => dialog.configure(change),
  setKey: (key: string) => dialog.setKey(key),
  question: (cardId: number, deckId: number, history?: DialogExchange[]) => dialog.question(cardId, deckId, history),
  deckLanguage: (deckId: number) => dialog.deckLanguage(deckId),
  setDeckLanguage: (deckId: number, language: DialogLanguage | null) => dialog.setDeckLanguage(deckId, language),
  grade: (cardId: number, question: string, answer: string) => dialog.grade(cardId, question, answer),
  listen: (locale: string) => dialog.listen(locale),
  stopListening: () => dialog.stopListening(),
  voice: (text: string) => dialog.voice(text),
  say: (text: string, rate: number) => dialog.say(text, rate),
  stopSaying: () => dialog.stopSaying()
})
