import type { DeckInfo } from '../../shared/api'
import { isNewLibrary } from './decks'

export const ONBOARDING_SETTING = 'onboardingSeen'

export const readOnboardingSeen = (stored: unknown): boolean => stored === true

/** Shown once, over a library without cards: whoever already has cards knows the app. */
export const showsOnboarding = (seen: boolean, decks: DeckInfo[]): boolean => !seen && isNewLibrary(decks)

export type SceneKind = 'hello' | 'study' | 'spaces' | 'notes' | 'devices'

export interface Scene {
  kind: SceneKind
  title: string
  text: string
}

export const SCENES: readonly Scene[] = [
  { kind: 'hello', title: 'Welcome to BrainSpace', text: 'A calm place for everything you want to remember.' },
  { kind: 'study', title: 'Cards come back at the right time', text: 'Rate how well you knew a card, and BrainSpace shows it again just before you would forget it.' },
  { kind: 'spaces', title: 'A space for each subject', text: 'Gather decks, notes and widgets for one subject on a board of their own.' },
  { kind: 'notes', title: 'Notes and PDFs next to your cards', text: 'Write notes, read PDFs and turn what matters into cards without leaving the page.' },
  { kind: 'devices', title: 'Your library, wherever you are', text: 'Keep it on this computer, or sync it encrypted through a folder or a server of your own.' }
]

export const SCENE_MS = 4500
