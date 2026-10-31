import Electrobun from 'electrobun/main'
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { extname, join } from 'node:path'
import { imagesIn, LANGUAGE_NAMES, type DialogConfig, type DialogExchange, type DialogGrade, type DialogLanguage, type DialogQuestion, type DialogStatus, type ListenEvent } from '../shared/dialog'
import type { MediaStore } from './media'
import type { Service } from './service'

// The dialog mode's two outside parts: an OpenAI model words each card as a spoken question and grades the
// spoken answer, and macOS's speech recognition (native/speech, a small Swift program) turns the answer into
// text. The API key is kept here in the main process and never sent to the window.

const SETTING = 'dialog'
const KEY_SETTING = 'dialogKey'
/** Each deck's own language, by deck id. */
const DECK_SETTING = 'dialogDecks'
export const DEFAULT_DIALOG: DialogConfig = { model: 'gpt-5.4-nano', engine: 'openai', openaiVoice: 'coral', language: 'auto', voice: null, rate: 1, sendImages: false }

/** The settings the window may read; the key is left out. */
export const PRIVATE_SETTINGS = [KEY_SETTING]

/** A card field as plain text for the model: images and formatting dropped, formulas kept as TeX. */
export function plainText(html: string): string {
  return html
    .replace(/<img[^>]*>/gi, ' [image] ')
    .replace(/<(br|\/p|\/div|\/li|\/tr|\/pre|\/h\d)\b[^>]*>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '• ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim()
}

const QUESTION_PROMPT = `You are a friendly tutor quizzing a student by voice with their flashcards.
Turn the flashcard's front into one question to read aloud. Keep its meaning; do not reveal the answer.
It is spoken, so: no markdown or lists, formulas and symbols in words, code described briefly instead of read
out character by character, and if it depends on an image, ask about what the image would show as well as you can.
If earlier cards of this session are given, begin with a short, natural transition from the last one (a few words,
e.g. linking the topics or noting a change of topic) before the question; never repeat earlier questions. Without
earlier cards, start with the question itself.
Use the language of the card, unless told otherwise. Keep it short: one question, at most about 30 words with the
transition, asking for
what the card's back answers and nothing more.
Reply as JSON: {"question": "...", "language": "<ISO 639-1 code of the question, e.g. de or en>"}`

const GRADE_PROMPT = `You are a friendly, encouraging tutor quizzing a student by voice with their flashcards.
You get the card, the question you asked, and the student's spoken answer as recognized by speech recognition
(so expect misheard words; judge the meaning, not the spelling). Grade the answer against the card's back:
1 = wrong, or "I don't know", or no answer; 2 = partly right: something the question asked for is missing or wrong;
3 = right, the essential points are there; 4 = only if the answer is fully right and complete, with nothing missing.
The back may hold more detail than needed: the essential idea counts. Be strict but fair; when unsure, grade lower.
Then give spoken feedback in the language of the question asked, one to three short sentences, no markdown: say whether it
was right; if not fully, say the missing or correct answer briefly. Vary your phrasing; do not ask a new question.
Reply as JSON: {"rating": 1-4, "feedback": "..."}`

/**
 * The speech helper: copied into the app's resources by the build (electrobun.config.ts), also for `pnpm dev`;
 * BRAINSPACE_PROJECT_DIR, set by the dev script, finds it in the project when it was built after the app.
 */
function helperPath(): string {
  const candidates = [
    join(Electrobun.PATHS.RESOURCES_FOLDER, 'app', 'speech', 'brainspace-speech'),
    ...(process.env.BRAINSPACE_PROJECT_DIR ? [join(process.env.BRAINSPACE_PROJECT_DIR, 'build', 'speech', 'brainspace-speech')] : [])
  ]
  return candidates.find((file) => existsSync(file)) ?? candidates[0]
}

export class DialogController {
  private listening: ChildProcess | null = null
  private saying: ChildProcess | null = null

  constructor(
    private readonly service: Service,
    private readonly media: MediaStore
  ) {}

  private config(): DialogConfig {
    return { ...DEFAULT_DIALOG, ...(this.service.settings()[SETTING] as Partial<DialogConfig> | undefined) }
  }

  private key(): string {
    return (this.service.settings()[KEY_SETTING] as string | undefined) ?? ''
  }

  status(): DialogStatus {
    const key = this.key()
    return {
      ...this.config(),
      hasKey: key.length > 0,
      keyEnd: key ? key.slice(-4) : null,
      speechAvailable: process.platform === 'darwin' && existsSync(helperPath())
    }
  }

  configure(change: Partial<DialogConfig>): DialogStatus {
    this.service.setSetting(SETTING, { ...this.config(), ...change })
    return this.status()
  }

  /** Stores the key; an empty one removes it. */
  setKey(key: string): DialogStatus {
    this.service.setSetting(KEY_SETTING, key.trim())
    return this.status()
  }

  /** One JSON answer from the chat completions API. */
  private async ask<T>(system: string, user: string, images: string[] = []): Promise<T> {
    const key = this.key()
    if (!key) throw new Error('Add your OpenAI API key in Settings › Dialog mode first')
    const { model } = this.config()
    const send = async (tuning: Record<string, unknown>) => {
      const res = await fetch('https://api.openai.com/v1/chat/completions', {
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

  private cardText(cardId: number): string {
    const card = this.service.getCard(cardId)
    return `Front:\n${plainText(card.front)}\n\nBack:\n${plainText(card.back)}`
  }

  /** The images of a card field as data URLs, when the user lets them be sent; at most four. */
  private imageUrls(html: string): string[] {
    if (!this.config().sendImages) return []
    const types: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' }
    const urls: string[] = []
    for (const name of imagesIn(html).slice(0, 4)) {
      const file = this.media.path(name)
      const type = types[extname(name).toLowerCase()]
      // OpenAI takes images up to 20 MB
      if (!file || !type || !existsSync(file) || statSync(file).size > 15_000_000) continue
      urls.push(`data:${type};base64,${readFileSync(file).toString('base64')}`)
    }
    return urls
  }

  /** What to tell the model about the card's images. */
  private imageNote(cardId: number): string {
    const card = this.service.getCard(cardId)
    const front = imagesIn(card.front).length > 0
    const back = imagesIn(card.back).length > 0
    if (!front && !back) return ''
    if (this.config().sendImages)
      return `\n\nThe card's images are attached (front first, then back).${
        back ? ' The back has an image: also ask the student to describe or explain what it shows.' : ''
      }`
    return (
      (front ? "\n\nThe front has an image, shown to the student on screen; you cannot see it. Refer to it (e.g. 'look at the picture') instead of describing it." : '') +
      (back ? "\n\nThe back's answer includes an image you cannot see. Ask the student to also describe what that image shows, e.g. the diagram or figure that belongs to the answer." : '')
    )
  }

  private deckLanguages(): Record<string, DialogLanguage> {
    return (this.service.settings()[DECK_SETTING] as Record<string, DialogLanguage> | undefined) ?? {}
  }

  /** The deck's own language; null when it uses its parent's or the default. */
  deckLanguage(deckId: number): DialogLanguage | null {
    return this.deckLanguages()[deckId] ?? null
  }

  setDeckLanguage(deckId: number, language: DialogLanguage | null): void {
    const all = { ...this.deckLanguages() }
    if (language) all[deckId] = language
    else delete all[deckId]
    this.service.setSetting(DECK_SETTING, all)
  }

  /** The language a deck is asked in: its own, its nearest parent's, or the default. */
  languageFor(deckId: number): DialogLanguage {
    const own = this.deckLanguages()
    const decks = this.service.decks()
    for (let d = decks.find((x) => x.id === deckId); d; d = decks.find((x) => x.id === d!.parentId)) {
      if (own[d.id]) return own[d.id]
    }
    return this.config().language
  }

  /** Words the card as a spoken question, in the language of the deck being studied. */
  async question(cardId: number, deckId: number, history: DialogExchange[] = []): Promise<DialogQuestion> {
    const language = this.languageFor(deckId)
    const hint = language === 'auto' ? '' : `\n\nAsk in ${LANGUAGE_NAMES[language]}, whatever the card's language.`
    // the last few cards, oldest first, for the transition
    const earlier = history
      .slice(-6)
      .map((h, i) => `${i + 1}. Asked: ${h.question}\n   Student: ${h.answer || '(no answer)'}\n   Grade ${h.rating}/4. Your feedback: ${h.feedback}`)
      .join('\n')
    const context = earlier ? `Earlier cards of this session:\n${earlier}\n\nThe next card:\n` : ''
    const card = this.service.getCard(cardId)
    const r = await this.ask<Partial<DialogQuestion>>(
      QUESTION_PROMPT,
      context + this.cardText(cardId) + this.imageNote(cardId) + hint,
      [...this.imageUrls(card.front), ...this.imageUrls(card.back)]
    )
    if (!r.question) throw new Error('The model gave no question')
    return { question: r.question, language: language === 'auto' ? (r.language ?? 'en').slice(0, 2).toLowerCase() : language }
  }

  async grade(cardId: number, question: string, answer: string): Promise<DialogGrade> {
    const card = this.service.getCard(cardId)
    const r = await this.ask<Partial<DialogGrade>>(
      GRADE_PROMPT,
      `${this.cardText(cardId)}${this.imageNote(cardId)}\n\nQuestion asked: ${question}\n\nStudent's answer: ${answer.trim() || '(no answer)'}`,
      [...this.imageUrls(card.front), ...this.imageUrls(card.back)]
    )
    const rating = Math.min(4, Math.max(1, Math.round(Number(r.rating) || 1))) as DialogGrade['rating']
    return { rating, feedback: r.feedback ?? '' }
  }

  /** Speech from OpenAI's text to speech, as MP3. */
  async voice(text: string): Promise<Uint8Array> {
    const key = this.key()
    if (!key) throw new Error('Add your OpenAI API key in Settings › Dialog mode first')
    const res = await fetch('https://api.openai.com/v1/audio/speech', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'gpt-4o-mini-tts',
        voice: this.config().openaiVoice,
        input: text,
        instructions: 'You are a warm, encouraging tutor quizzing a student. Speak naturally and clearly, at a relaxed pace.',
        response_format: 'mp3'
      }),
      signal: AbortSignal.timeout(30_000)
    })
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { error?: { message?: string } }
      throw new Error(`OpenAI: ${data.error?.message ?? res.statusText}`)
    }
    return new Uint8Array(await res.arrayBuffer())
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
   * Listens until the student pauses, and resolves to what was said ('' for nothing). `onEvent` gets
   * the partial text while they speak. A second call, or `stopListening`, ends the first.
   */
  listen(locale: string, onEvent: (e: ListenEvent) => void): Promise<string> {
    this.stopListening()
    if (!existsSync(helperPath())) return Promise.reject(new Error('Speech recognition is not built (run pnpm speech)'))
    return new Promise((resolve, reject) => {
      const child = spawn(helperPath(), [locale, '40'], { stdio: ['pipe', 'pipe', 'inherit'] })
      this.listening = child
      let text = ''
      let failed: string | null = null
      let buffer = ''
      child.stdout!.setEncoding('utf8')
      child.stdout!.on('data', (chunk: string) => {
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
