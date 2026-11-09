import { imageRefs } from './cardHtml'

/**
 * The dialog mode: the app asks each card aloud, listens to the answer and grades it with the learner's own Claude
 * Code, as the study assistant does.
 */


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
 * Where the spoken voice comes from: the macOS system voice through `say` (a Siri voice when one is chosen as the
 * system voice), or the voices apps may use directly.
 */
export type VoiceEngine = 'system' | 'browser'

export const VOICE_ENGINES: [VoiceEngine, string][] = [
  ['system', 'System voice (Siri)'],
  ['browser', 'macOS voices']
]

export interface DialogConfig {
  /**
   * A model of the learner's Claude Code, from the same list the study assistant offers; "default" is Claude Code's
   * own. Haiku unless chosen otherwise: a spoken quiz needs quick turns.
   */
  model: string
  engine: VoiceEngine
  /** The language to ask in, for decks without their own. */
  language: DialogLanguage
  /** For the macOS voices: a voice's name, or null for the best one for the language. */
  voice: string | null
  /** Speaking rate, 1 is normal. */
  rate: number
  /**
   * Send the cards' images to Claude, so it can ask and grade with them. Off: answers about an image on the back
   * are graded by the student.
   */
  sendImages: boolean
}

/** The image files in a card field, however their src is written. */
export const imagesIn = imageRefs

export interface DialogStatus extends DialogConfig {
  /** Whether Claude Code is installed and new enough (signing in shows on the first question). */
  claudeReady: boolean
  /** Why it is not, in words. */
  claudeProblem: string | null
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
