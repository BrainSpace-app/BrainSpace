import type { PluginUiApi } from '../../../src/shared/pluginUi'
import type { DialogConfig, DialogExchange, DialogGrade, DialogLanguage, DialogQuestion, DialogStatus, ListenEvent } from './types'

/** The plug-in's script, as the window calls it (src/main.ts). */
export interface DialogClient {
  status(): Promise<DialogStatus>
  configure(change: Partial<DialogConfig>): Promise<DialogStatus>
  setKey(key: string): Promise<DialogStatus>
  question(cardId: number, deckId: number, history: DialogExchange[]): Promise<DialogQuestion>
  deckLanguage(deckId: number): Promise<DialogLanguage | null>
  setDeckLanguage(deckId: number, language: DialogLanguage | null): Promise<void>
  grade(cardId: number, question: string, answer: string): Promise<DialogGrade>
  listen(locale: string): Promise<string>
  stopListening(): Promise<void>
  /** Base64 MP3. */
  voice(text: string): Promise<string>
  say(text: string, rate: number): Promise<void>
  stopSaying(): Promise<void>
  onListening(handler: (event: ListenEvent) => void): () => void
}

export function dialogClient(api: PluginUiApi): DialogClient {
  const call = <T,>(name: string, ...args: unknown[]): Promise<T> => api.call<T>(name, ...args)
  return {
    status: () => call('status'),
    configure: (change) => call('configure', change),
    setKey: (key) => call('setKey', key),
    question: (cardId, deckId, history) => call('question', cardId, deckId, history),
    deckLanguage: (deckId) => call('deckLanguage', deckId),
    setDeckLanguage: (deckId, language) => call('setDeckLanguage', deckId, language),
    grade: (cardId, question, answer) => call('grade', cardId, question, answer),
    listen: (locale) => call('listen', locale),
    stopListening: () => call('stopListening'),
    voice: (text) => call('voice', text),
    say: (text, rate) => call('say', text, rate),
    stopSaying: () => call('stopSaying'),
    onListening: (handler) => api.on('listening', (payload) => handler(payload as ListenEvent))
  }
}
