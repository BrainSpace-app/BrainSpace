import { spawn, type ChildProcess } from 'node:child_process'
import { chmodSync, existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { imageRefs } from '../../../src/shared/cardHtml'
import { GRADE_PROMPT, QUESTION_PROMPT, VOICE_INSTRUCTIONS } from './prompts'
import { imageType, MAX_IMAGE_BYTES, MAX_IMAGES, plainText, safeMediaName } from './text'
import {
  DEFAULT_DIALOG,
  LANGUAGE_NAMES,
  type DialogConfig,
  type DialogExchange,
  type DialogGrade,
  type DialogLanguage,
  type DialogQuestion,
  type DialogStatus,
  type ListenEvent
} from './types'

// The dialog mode's two outside parts: an OpenAI model words each card as a spoken question and grades the spoken
// answer, and macOS's speech recognition (native/speech, a small Swift program) turns the answer into text. The
// API key is kept in the plug-in's settings under a name starting with "_", so it never reaches the window.

const CONFIG = 'config'
const KEY = '_openaiKey'
/** Each deck's own language, by deck id. */
const DECKS = 'decks'
const NO_KEY = 'Add your OpenAI API key in Settings › Dialog mode first'

export interface DialogDeps {
  host<T = unknown>(name: string, ...args: unknown[]): Promise<T>
  emit(name: string, payload?: unknown): void
  fetch?: typeof fetch
  platform?: string
  /** The speech recognition program, or null where it was not built. */
  speechHelper: string | null
}

interface Card {
  id: number
  front: string
  back: string
}

interface DeckRef {
  id: number
  parentId: number | null
}

export class DialogController {
  private listening: ChildProcess | null = null
  private saying: ChildProcess | null = null
  private readonly fetch: typeof fetch
  private readonly platform: string

  constructor(private readonly deps: DialogDeps) {
    this.fetch = deps.fetch ?? fetch
    this.platform = deps.platform ?? process.platform
  }

  private settings(): Promise<Record<string, unknown>> {
    return this.deps.host<Record<string, unknown>>('settings.all')
  }

  private static configIn(settings: Record<string, unknown>): DialogConfig {
    return { ...DEFAULT_DIALOG, ...(settings[CONFIG] as Partial<DialogConfig> | undefined) }
  }

  private static keyIn(settings: Record<string, unknown>): string {
    return (settings[KEY] as string | undefined) ?? ''
  }

  private async config(): Promise<DialogConfig> {
    return DialogController.configIn(await this.settings())
  }

  async status(): Promise<DialogStatus> {
    const settings = await this.settings()
    const config = DialogController.configIn(settings)
    const key = DialogController.keyIn(settings)
    return {
      ...config,
      hasKey: key.length > 0,
      keyEnd: key ? key.slice(-4) : null,
      speechAvailable: this.platform === 'darwin' && this.deps.speechHelper !== null
    }
  }

  async configure(change: Partial<DialogConfig>): Promise<DialogStatus> {
    await this.deps.host('settings.set', CONFIG, { ...(await this.config()), ...change })
    return this.status()
  }

  /** Stores the key; an empty one removes it. */
  async setKey(key: string): Promise<DialogStatus> {
    await this.deps.host('settings.set', KEY, key.trim() || null)
    return this.status()
  }

  /** One JSON answer from the chat completions API. */
  private async ask<T>(system: string, user: string, images: string[] = []): Promise<T> {
    const settings = await this.settings()
    const key = DialogController.keyIn(settings)
    if (!key) throw new Error(NO_KEY)
    const { model } = DialogController.configIn(settings)
    const send = async (tuning: Record<string, unknown>) => {
      const res = await this.fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: system },
            {
              role: 'user',
              content: images.length
                ? [{ type: 'text', text: user }, ...images.map((url) => ({ type: 'image_url', image_url: { url, detail: 'low' } }))]
                : user
            }
          ],
          response_format: { type: 'json_object' },
          ...tuning
        }),
        signal: AbortSignal.timeout(30_000)
      })
      const data = (await res.json().catch(() => ({}))) as { error?: { message?: string }; choices?: { message: { content: string } }[] }
      return { res, data }
    }
    // GPT-5 models reason before answering; for a conversation, quick matters more. Models differ in which
    // of these settings they take (gpt-5.4 has "none", gpt-5 "minimal", o-models no temperature)
    const tunings: Record<string, unknown>[] = model.startsWith('gpt-5')
      ? [{ reasoning_effort: 'none' }, { reasoning_effort: 'minimal' }, {}]
      : [{ temperature: 0.5 }, {}]
    let result = await send(tunings[0])
    for (const tuning of tunings.slice(1)) {
      if (result.res.ok || result.res.status !== 400 || !/reasoning_effort|temperature/.test(result.data.error?.message ?? '')) break
      result = await send(tuning)
    }
    const { res, data } = result
    if (!res.ok) throw new Error(`OpenAI: ${data.error?.message ?? res.statusText}`)
    return JSON.parse(data.choices?.[0]?.message.content ?? '{}') as T
  }

  private card(cardId: number): Promise<Card> {
    return this.deps.host<Card>('invoke', 'cards:get', cardId)
  }

  private static cardText(card: Card): string {
    return `Front:\n${plainText(card.front)}\n\nBack:\n${plainText(card.back)}`
  }

  /** The images of a card field as data URLs, when the user lets them be sent; at most four. */
  private imageUrls(html: string, mediaDir: string, config: DialogConfig): string[] {
    if (!config.sendImages) return []
    const urls: string[] = []
    for (const name of imageRefs(html).slice(0, MAX_IMAGES)) {
      const clean = safeMediaName(name)
      const type = imageType(name)
      const file = clean && join(mediaDir, clean)
      if (!file || !type || !existsSync(file) || statSync(file).size > MAX_IMAGE_BYTES) continue
      urls.push(`data:${type};base64,${readFileSync(file).toString('base64')}`)
    }
    return urls
  }

  private async cardImages(card: Card, config: DialogConfig): Promise<string[]> {
    if (!config.sendImages) return []
    const { media } = await this.deps.host<{ media: string }>('paths')
    return [...this.imageUrls(card.front, media, config), ...this.imageUrls(card.back, media, config)]
  }

  /** What to tell the model about the card's images. */
  static imageNote(card: Card, sendImages: boolean): string {
    const front = imageRefs(card.front).length > 0
    const back = imageRefs(card.back).length > 0
    if (!front && !back) return ''
    if (sendImages)
      return `\n\nThe card's images are attached (front first, then back).${
        back ? ' The back has an image: also ask the student to describe or explain what it shows.' : ''
      }`
    return (
      (front ? "\n\nThe front has an image, shown to the student on screen; you cannot see it. Refer to it (e.g. 'look at the picture') instead of describing it." : '') +
      (back ? "\n\nThe back's answer includes an image you cannot see. Ask the student to also describe what that image shows, e.g. the diagram or figure that belongs to the answer." : '')
    )
  }

  private async deckLanguages(): Promise<Record<string, DialogLanguage>> {
    return ((await this.settings())[DECKS] as Record<string, DialogLanguage> | undefined) ?? {}
  }

  /** The deck's own language; null when it uses its parent's or the default. */
  async deckLanguage(deckId: number): Promise<DialogLanguage | null> {
    return (await this.deckLanguages())[deckId] ?? null
  }

  async setDeckLanguage(deckId: number, language: DialogLanguage | null): Promise<void> {
    const all = { ...(await this.deckLanguages()) }
    if (language) all[deckId] = language
    else delete all[deckId]
    await this.deps.host('settings.set', DECKS, all)
  }

  /** The language a deck is asked in: its own, its nearest parent's, or the default. */
  async languageFor(deckId: number): Promise<DialogLanguage> {
    const [own, decks, config] = await Promise.all([this.deckLanguages(), this.deps.host<DeckRef[]>('invoke', 'decks:list'), this.config()])
    for (let d = decks.find((x) => x.id === deckId); d; d = decks.find((x) => x.id === d.parentId)) {
      if (own[d.id]) return own[d.id]
    }
    return config.language
  }

  /** Words the card as a spoken question, in the language of the deck being studied. */
  async question(cardId: number, deckId: number, history: DialogExchange[] = []): Promise<DialogQuestion> {
    const [language, config, card] = await Promise.all([this.languageFor(deckId), this.config(), this.card(cardId)])
    const hint = language === 'auto' ? '' : `\n\nAsk in ${LANGUAGE_NAMES[language]}, whatever the card's language.`
    // the last few cards, oldest first, for the transition
    const earlier = history
      .slice(-6)
      .map((h, i) => `${i + 1}. Asked: ${h.question}\n   Student: ${h.answer || '(no answer)'}\n   Grade ${h.rating}/4. Your feedback: ${h.feedback}`)
      .join('\n')
    const context = earlier ? `Earlier cards of this session:\n${earlier}\n\nThe next card:\n` : ''
    const r = await this.ask<Partial<DialogQuestion>>(
      QUESTION_PROMPT,
      context + DialogController.cardText(card) + DialogController.imageNote(card, config.sendImages) + hint,
      await this.cardImages(card, config)
    )
    if (!r.question) throw new Error('The model gave no question')
    return { question: r.question, language: language === 'auto' ? (r.language ?? 'en').slice(0, 2).toLowerCase() : language }
  }

  async grade(cardId: number, question: string, answer: string): Promise<DialogGrade> {
    const [config, card] = await Promise.all([this.config(), this.card(cardId)])
    const r = await this.ask<Partial<DialogGrade>>(
      GRADE_PROMPT,
      `${DialogController.cardText(card)}${DialogController.imageNote(card, config.sendImages)}\n\nQuestion asked: ${question}\n\nStudent's answer: ${answer.trim() || '(no answer)'}`,
      await this.cardImages(card, config)
    )
    return { rating: clampRating(r.rating), feedback: r.feedback ?? '' }
  }

  /** Speech from OpenAI's text to speech, as base64 MP3 (the plug-in's messages are JSON lines). */
  async voice(text: string): Promise<string> {
    const settings = await this.settings()
    const key = DialogController.keyIn(settings)
    const config = DialogController.configIn(settings)
    if (!key) throw new Error(NO_KEY)
    const res = await this.fetch('https://api.openai.com/v1/audio/speech', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'gpt-4o-mini-tts', voice: config.openaiVoice, input: text, instructions: VOICE_INSTRUCTIONS, response_format: 'mp3' }),
      signal: AbortSignal.timeout(30_000)
    })
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { error?: { message?: string } }
      throw new Error(`OpenAI: ${data.error?.message ?? res.statusText}`)
    }
    return Buffer.from(await res.arrayBuffer()).toString('base64')
  }

  /**
   * Says `text` with the macOS system voice (System Settings › Accessibility › Spoken Content), which can be
   * a Siri voice; apps cannot use Siri voices directly, but `say` without a voice uses that one.
   */
  say(text: string, rate: number): Promise<void> {
    this.stopSaying()
    return new Promise((resolve) => {
      // about 185 words a minute is the normal rate
      const child = spawn('say', ['-r', String(Math.round(185 * rate)), '--', text], { stdio: 'ignore' })
      this.saying = child
      child.on('error', () => resolve())
      child.on('close', () => {
        if (this.saying === child) this.saying = null
        resolve()
      })
    })
  }

  stopSaying(): void {
    this.saying?.kill()
    this.saying = null
  }

  /**
   * Listens until the student pauses, and resolves to what was said ('' for nothing). The partial text while
   * they speak is emitted as `listening` events. A second call, or `stopListening`, ends the first.
   */
  listen(locale: string): Promise<string> {
    this.stopListening()
    const helper = this.deps.speechHelper
    if (!helper || this.platform !== 'darwin') return Promise.reject(new Error('Speech recognition is not available: it needs macOS and the plug-in built there'))
    const onEvent = (e: ListenEvent): void => this.deps.emit('listening', e)
    return new Promise((resolve, reject) => {
      const child = spawn(helper, [locale, '40'], { stdio: ['pipe', 'pipe', 'inherit'] })
      this.listening = child
      let text = ''
      let failed: string | null = null
      let buffer = ''
      child.stdout.setEncoding('utf8')
      child.stdout.on('data', (chunk: string) => {
        buffer += chunk
        const lines = buffer.split('\n')
        buffer = lines.pop()!
        for (const line of lines) {
          try {
            const e = JSON.parse(line) as { type: string; text?: string; message?: string }
            if (e.type === 'ready') onEvent({ type: 'ready' })
            else if (e.type === 'partial') onEvent({ type: 'partial', text: (text = e.text ?? '') })
            else if (e.type === 'final') text = e.text ?? text
            else if (e.type === 'error') failed = e.message ?? 'Speech recognition failed'
          } catch {
            // not a line of ours
          }
        }
      })
      child.on('error', (e) => reject(e))
      child.on('close', () => {
        if (this.listening === child) this.listening = null
        if (failed) reject(new Error(failed))
        else resolve(text)
      })
    })
  }

  /** Ends listening; the answer so far still arrives. */
  stopListening(): void {
    const child = this.listening
    if (!child) return
    this.listening = null
    // closing stdin makes the helper finish with what it understood
    child.stdin?.end()
    setTimeout(() => child.exitCode === null && child.kill(), 3000)
  }
}

export function clampRating(value: unknown): DialogGrade['rating'] {
  return Math.min(4, Math.max(1, Math.round(Number(value) || 1))) as DialogGrade['rating']
}

/** Where the speech helper is, next to the plug-in's script (built there by the plug-in's build on macOS). */
export function findSpeechHelper(pluginDir: string, env: Record<string, string | undefined> = process.env): string | null {
  const candidates = [env.BRAINSPACE_SPEECH_HELPER, join(pluginDir, 'native', 'speech', 'brainspace-speech')]
  const helper = candidates.find((file): file is string => !!file && existsSync(file)) ?? null
  // a plug-in unpacked from a .bsplugin archive has lost the file's executable bit
  if (helper) {
    try {
      chmodSync(helper, 0o755)
    } catch {
      // read-only folder: it may be executable already
    }
  }
  return helper
}
