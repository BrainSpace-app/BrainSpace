import { statSync } from 'node:fs'
import type { CardRecord, DeckInfo } from '../shared/api'
import { CALENDAR_SETTING, readCalendarEvents, repeats, toLocalDate } from '../shared/calendar'
import { toEditorHtml } from '../shared/cardHtml'
import { normalizeVariant, parseVariants, plainText } from '../shared/cardTypes'
import { shownExam } from '../shared/exam'
import { webAddress } from '../shared/links'
import { allNotes, isWithin } from '../shared/notes'
import type { Space, SpaceModule } from '../shared/spaces'
import { decksInScope, existingItem, spaceIn, type NotesAccess } from './mcpSpaces'
import { quoted } from './pluginQuestions'
import type { Service } from './service'

export interface ToolQuestion {
  wants: string
  text: string
  action: string
}

type Ask = (args: never) => ToolQuestion | null

interface CardFields {
  front?: unknown
  back?: unknown
  variants?: unknown
}

interface ModuleFields {
  html?: string
  url?: string
  items?: { text: string }[]
  image?: string | null
  date?: string | null
}

const NAMES_SHOWN = 3

const counted = (count: number, word: string): string => `${count} ${word}${count === 1 ? '' : 's'}`

const joined = (parts: string[]): string => (parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`)

function decksNamed(paths: string[]): string {
  const names = [...new Set(paths)]
  if (names.length === 1) return `the deck ${quoted(names[0])}`
  if (names.length <= NAMES_SHOWN) return `the decks ${joined(names.map(quoted))}`
  return `${names.length} decks, among them ${joined(names.slice(0, NAMES_SHOWN).map(quoted))}`
}

function cardsNamed(cards: CardRecord[]): string {
  const decks = decksNamed(cards.map((card) => card.deckName))
  if (cards.length > 1) return `${cards.length} cards of ${decks}`
  const front = plainText(cards[0].front)
  return front ? `the card ${quoted(front)} of ${decks}` : `a card without text of ${decks}`
}

function losesVariants(card: CardRecord, given: unknown): boolean {
  if (given === undefined || card.variants.length === 0) return false
  if (!Array.isArray(given)) return true
  try {
    const next = new Set(parseVariants(given.map(normalizeVariant)).map((variant) => JSON.stringify(variant)))
    return card.variants.some((variant) => !next.has(JSON.stringify(variant)))
  } catch {
    return true
  }
}

function replacedParts(card: CardRecord, { front, back, variants }: CardFields): string[] {
  const differs = (now: string, given: unknown): boolean => typeof given === 'string' && now !== '' && toEditorHtml(given) !== now
  return [
    ...(differs(card.front, front) ? ['front'] : []),
    ...(differs(card.back, back) ? ['back'] : []),
    ...(losesVariants(card, variants) ? ['card types'] : [])
  ]
}

const MODULE_NAMES: Partial<Record<SpaceModule['kind'], string>> = { text: 'text', todo: 'to-do list', link: 'link', image: 'image', exam: 'exam countdown' }

function holdsContent(module: SpaceModule): boolean {
  if (module.kind === 'text') return module.html.trim() !== ''
  if (module.kind === 'todo') return module.items.length > 0
  if (module.kind === 'image') return module.image !== null
  return module.kind === 'link'
}

function losesContent(module: SpaceModule, given: ModuleFields): boolean {
  if (!holdsContent(module)) return false
  if (module.kind === 'text') return given.html !== undefined && given.html !== module.html
  if (module.kind === 'todo') return given.items !== undefined && module.items.some((item) => !given.items!.some((next) => next.text === item.text))
  if (module.kind === 'image') return given.image !== undefined && given.image !== module.image
  return module.kind === 'link' && given.url !== undefined && webAddress(given.url)?.href !== module.url
}

const moduleOf = (space: Space, id: string): SpaceModule | undefined => space.groups.flatMap((group) => group.modules).find((module) => module.id === id)

function cardQuestions(service: Service): Record<string, Ask> {
  const cardsWith = (ids: number[]): CardRecord[] => {
    const wanted = new Set(ids)
    return service.cardsForExport(null).filter((card) => wanted.has(card.id))
  }
  const forgetting = (cards: CardRecord[]): ToolQuestion | null =>
    cards.length === 0
      ? null
      : {
          wants: 'reset your progress',
          text: `This makes ${cardsNamed(cards)} new again, as if you had never studied ${cards.length === 1 ? 'it' : 'them'}.`,
          action: 'Reset'
        }
  const forgettingDecks = (decks: DeckInfo[]): ToolQuestion | null => forgetting(cardsWith(decks.flatMap((deck) => service.cardsForExport(deck.id).map((card) => card.id))))
  const takingBack = (): ToolQuestion => ({
    wants: 'take back an earlier change',
    text: 'This takes back an earlier change. What was changed there since then can be lost.',
    action: 'Take back'
  })

  return {
    delete_deck: ({ deck_id }: { deck_id: number }) => {
      const deck = service.decks().find((d) => d.id === deck_id)
      return deck ? { wants: 'delete a deck', text: `This deletes ${decksNamed([deck.path])} with its ${counted(deck.total, 'card')}.`, action: 'Delete' } : null
    },
    update_deck: ({ deck_id, description }: { deck_id: number; description?: string }) => {
      const deck = service.decks().find((d) => d.id === deck_id)
      if (!deck?.description || description === undefined || description === deck.description) return null
      return { wants: 'replace the description of a deck', text: `This replaces the description of ${decksNamed([deck.path])}. BrainSpace does not keep the old one.`, action: 'Replace' }
    },
    delete_cards: ({ ids }: { ids: number[] }) => {
      const cards = cardsWith(ids)
      return cards.length === 0 ? null : { wants: cards.length === 1 ? 'delete a card' : 'delete cards', text: `This deletes ${cardsNamed(cards)}.`, action: 'Delete' }
    },
    update_card: ({ id, ...given }: CardFields & { id: number }) => {
      const card = service.getCard(id)
      const parts = replacedParts(card, given)
      if (parts.length === 0) return null
      return { wants: 'change a card', text: `This replaces the ${joined(parts)} of ${cardsNamed([card])}. BrainSpace does not keep what was there.`, action: 'Replace' }
    },
    update_cards: ({ cards: entries }: { cards: unknown[] }) => {
      const given = entries.filter((entry): entry is CardFields & { id: number } => typeof (entry as { id?: unknown } | null)?.id === 'number')
      const cards = new Map(cardsWith(given.map((entry) => entry.id)).map((card) => [card.id, card]))
      const replaced = new Set(given.filter((entry) => cards.has(entry.id) && replacedParts(cards.get(entry.id)!, entry).length > 0).map((entry) => entry.id))
      if (replaced.size === 0) return null
      return { wants: 'change cards', text: `This replaces what is written on ${cardsNamed([...replaced].map((id) => cards.get(id)!))}.`, action: 'Replace' }
    },
    forget_cards: ({ card_ids }: { card_ids: number[] }) => forgetting(cardsWith(card_ids)),
    forget_decks: ({ deck_ids }: { deck_ids: number[] }) => forgettingDecks(service.decks().filter((deck) => deck_ids.includes(deck.id))),
    delete_calendar_event: ({ id, only_date }: { id: string; only_date?: string }) => {
      const event = readCalendarEvents(service.settings()[CALENDAR_SETTING]).find((e) => e.id === id)
      if (!event) return null
      const weekly = repeats(event)
      const which = weekly && only_date ? `the day ${quoted(only_date)} of the weekly event ${quoted(event.title)}` : weekly ? `every week of ${quoted(event.title)}` : `${quoted(event.title)} on ${event.date}`
      return { wants: 'delete a calendar event', text: `This deletes ${which} from the calendar.`, action: 'Delete' }
    },
    undo_change: takingBack,
    undo_calendar_change: takingBack
  }
}

function spaceQuestions(service: Service, access: NotesAccess, undo: Ask, forgetDecks: (ids: number[]) => ToolQuestion | null): Record<string, Ask> {
  return {
    write_note: ({ path, text }: { path: string; text: string }) => {
      const notes = access.notes()
      const note = existingItem(notes, path)
      const now = notes.read(note)
      if (now.trim() === '' || text.includes(now)) return null
      return { wants: 'replace the text of a note', text: `This replaces the text of the note ${quoted(note)} (${counted(now.length, 'character')}). BrainSpace does not keep the old text.`, action: 'Replace' }
    },
    delete_item: ({ path }: { path: string }) => {
      const notes = access.notes()
      const item = existingItem(notes, path)
      if (!statSync(notes.absolute(item)).isDirectory()) return { wants: 'delete a file', text: `This moves ${quoted(item)} to the Trash.`, action: 'Delete' }
      const inside = allNotes(notes.tree()).filter((note) => isWithin(note.path, item)).length
      return { wants: 'delete a folder', text: `This moves the folder ${quoted(item)} with everything in it (${counted(inside, 'note')}) to the Trash.`, action: 'Delete' }
    },
    delete_space: ({ path }: { path: string }) => {
      const widgets = spaceIn(service, path).groups.flatMap((group) => group.modules).length
      return { wants: 'delete the page of a space', text: `This deletes the page of the space ${quoted(path)} with its ${counted(widgets, 'widget')}. The folder and what is in it stay.`, action: 'Delete' }
    },
    delete_space_group: ({ path, group_id }: { path: string; group_id: string }) => {
      const group = spaceIn(service, path).groups.find((g) => g.id === group_id)
      if (!group || group.modules.length === 0) return null
      return {
        wants: 'remove a group from a space',
        text: `This removes the group ${quoted(group.title)} with its ${counted(group.modules.length, 'widget')} from the space ${quoted(path)}. Decks, notes and files it shows stay.`,
        action: 'Remove'
      }
    },
    remove_space_module: ({ path, module_id }: { path: string; module_id: string }) => {
      const module = moduleOf(spaceIn(service, path), module_id)
      if (!module || !holdsContent(module)) return null
      return { wants: 'remove a widget from a space', text: `This removes the ${MODULE_NAMES[module.kind]} widget with what is in it from the space ${quoted(path)}.`, action: 'Remove' }
    },
    update_space_module: ({ path, module_id, ...given }: ModuleFields & { path: string; module_id: string }) => {
      const module = moduleOf(spaceIn(service, path), module_id)
      if (!module) return null
      if (module.kind === 'exam' && given.date === null) {
        const exam = shownExam(module, path, readCalendarEvents(service.settings()[CALENDAR_SETTING]), toLocalDate(new Date()))
        return exam?.inCalendar ? { wants: 'delete an exam', text: `This deletes the exam ${quoted(exam.event.title)} on ${exam.event.date} from the calendar.`, action: 'Delete' } : null
      }
      if (!losesContent(module, given)) return null
      return { wants: 'change a widget of a space', text: `This replaces what is in the ${MODULE_NAMES[module.kind]} widget of the space ${quoted(path)}.`, action: 'Replace' }
    },
    forget_in_space: ({ path, group_id }: { path: string; group_id?: string }) => forgetDecks(decksInScope(service, access.notes(), path, group_id).map((deck) => deck.id)),
    undo_space_change: undo
  }
}

export function mcpQuestions(service: Service, access?: NotesAccess): Record<string, Ask> {
  const cards = cardQuestions(service)
  if (!access) return cards
  return { ...cards, ...spaceQuestions(service, access, cards.undo_change, (deck_ids) => cards.forget_decks({ deck_ids } as never)) }
}
