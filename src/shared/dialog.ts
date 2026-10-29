/** The dialog mode: the app asks each card aloud, listens to the answer and grades it with an OpenAI model. */

/** Offered in Settings; any other model id can be entered there too. */
export const DIALOG_MODELS: [id: string, label: string][] = [
  ['gpt-5.4-nano', 'gpt-5.4-nano · fastest, cheapest'],
  ['gpt-5.4-mini', 'gpt-5.4-mini · better grading'],
  ['gpt-5-nano', 'gpt-5-nano'],
  ['gpt-5-mini', 'gpt-5-mini'],
  ['gpt-4.1-mini', 'gpt-4.1-mini'],
  ['gpt-4o-mini', 'gpt-4o-mini']
]

/** One card of the session so far, so the next question can follow on from it. */
export interface DialogExchange {
  question: string
  answer: string
  feedback: string
  rating: number
}

/** "auto" follows each card's language; the others are ISO 639-1 codes. */
export type DialogLanguage = 'auto' | 'de' | 'en' | 'fr' | 'es' | 'it' | 'nl'

export const DIALOG_LANGUAGES: [DialogLanguage, string][] = [
  ['auto', 'Language of the card'],
  ['de', 'Deutsch'],
  ['en', 'English'],
  ['fr', 'Français'],
  ['es', 'Español'],
  ['it', 'Italiano'],
  ['nl', 'Nederlands']
]

/** The English name, to tell the model. */
export const LANGUAGE_NAMES: Record<string, string> = {
  de: 'German', en: 'English', fr: 'French', es: 'Spanish', it: 'Italian', nl: 'Dutch'
}

/**
 * Where the spoken voice comes from: OpenAI's text to speech (natural, any language), the macOS system voice
 * through `say` (a Siri voice when one is chosen as the system voice), or the voices apps may use directly.
 */
export type VoiceEngine = 'openai' | 'system' | 'browser'

export const VOICE_ENGINES: [VoiceEngine, string][] = [
  ['openai', 'OpenAI voice'],
  ['system', 'System voice (Siri)'],
  ['browser', 'macOS voices']
]

/** OpenAI's voices for gpt-4o-mini-tts. */
export const OPENAI_VOICES: [id: string, label: string][] = [
  ['coral', 'Coral (warm)'],
  ['marin', 'Marin (natural)'],
  ['cedar', 'Cedar (natural, deeper)'],
  ['nova', 'Nova (bright)'],
  ['sage', 'Sage (calm)'],
  ['ash', 'Ash (clear)'],
  ['ballad', 'Ballad (soft)'],
  ['verse', 'Verse (lively)']
]

export interface DialogConfig {
  model: string
  engine: VoiceEngine
  /** For the OpenAI engine. */
  openaiVoice: string
  /** The language to ask in, for decks without their own. */
  language: DialogLanguage
  /** For the macOS voices: a voice's name, or null for the best one for the language. */
  voice: string | null
  /** Speaking rate, 1 is normal. */
  rate: number
  /**
   * Send the cards' images to OpenAI, so the model can ask and grade with them. Off: answers about an image on
   * the back are graded by the student.
   */
  sendImages: boolean
}

/** The image files in a card field. */
export const imagesIn = (html: string): string[] => [...html.matchAll(/<img[^>]*\ssrc="([^"]+)"/gi)].map((m) => m[1])

/** What the UI sees: never the key itself. */
export interface DialogStatus extends DialogConfig {
  hasKey: boolean
  /** The key's last four characters, to recognize it. */
  keyEnd: string | null
  /** Whether macOS speech recognition is available (the helper was built). */
  speechAvailable: boolean
}

export interface DialogQuestion {
  /** The question as it is spoken. */
  question: string
  /** ISO 639-1, e.g. "de". */
  language: string
}

export interface DialogGrade {
  /** 1 Again, 2 Hard, 3 Good, 4 Easy. */
  rating: 1 | 2 | 3 | 4
  /** Spoken feedback: right or not, and what was missing. */
  feedback: string
}

/** Sent while listening. */
export type ListenEvent = { type: 'ready' } | { type: 'partial'; text: string }
