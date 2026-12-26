import type { Rating } from '../shared/scheduler'
import type { AnswerEvent, AnsweredEvent, AnswerOutcome, PluginExport, PluginImport, PluginProgress } from '../shared/plugins'
import { VARIANT_TYPES, parseJudgement, parseSuggestions, parseVariant, parseVariants, readCardTypeSettings, CARD_TYPE_SETTING, type TypedJudgement, type Variant, type VariantType } from '../shared/cardTypes'
import type { AnswerResult, ImportResult } from '../shared/api'
import type { ImportedProgress, ImportRow } from '../shared/csv'
import { progressFromAnki, type AnkiCard } from './ankiSchedule'
import type { Hooks } from './hooks'
import { renameMediaRefs, safeMediaName, type MediaStore } from './media'
import type { Service } from './service'

// The core operations that plug-ins can take part in. The handlers (handlers.ts) and the plug-in checks
// (pluginChecks.ts) run these same functions, so a check exercises what the app does. No Electrobun import.

const MAX_INTERVAL_DAYS = 36500
const DAY = 86_400_000

/** Records an answer, with the study hooks around it. */
export async function answerCard(
  service: Service,
  hooks: Hooks,
  cardId: number,
  given: Rating,
  takenMs: number
): Promise<AnswerResult> {
  const timedOut = new Set<string>()
  const before = service.getCard(cardId)
  const asked: AnswerEvent = { cardId, deckId: before.deckId, rating: given, takenMs }
  const event = await hooks.filter('study.rating', asked, acceptRating, timedOut)
  const rating = event.rating as Rating
  await hooks.notify('study.beforeAnswer', event, undefined, timedOut)
  const result = service.answer(cardId, rating, takenMs)
  const { leech, suspended } = result
  const card = service.getCard(cardId)
  const decided: AnswerOutcome = { cardId, due: card.due, intervalDays: card.kind === 'review' ? Math.max(0, Math.round((card.due - Date.now()) / DAY)) : null }
  const adjusted = await hooks.filter('study.outcome', decided, acceptOutcome, timedOut)
  if (adjusted.due !== decided.due) service.adjustDue(cardId, adjusted.due)
  const suspendedByPlugin = adjusted.suspend === true && service.suspendIfPresent(cardId)
  const answered: AnsweredEvent = { ...event, ...(rating === given ? {} : { originalRating: given }), leech, suspended: suspended || suspendedByPlugin, due: adjusted.due }
  await hooks.notify('study.afterAnswer', answered, undefined, timedOut)
  return result
}

const onlyKnownKeys = (answer: object, before: object, ...more: string[]): boolean => Object.keys(answer).every((key) => key in before || more.includes(key))

/** A plug-in may change the rating of an answer to another of the four: a whole number from 1 to 4. */
export function acceptRating(answer: unknown, before: AnswerEvent): AnswerEvent | null {
  if (!answer || typeof answer !== 'object') return null
  const rating = (answer as { rating?: unknown }).rating
  if (rating === undefined || rating === null) return onlyKnownKeys(answer, before) ? { ...before } : null
  if (typeof rating !== 'number' || !Number.isInteger(rating) || rating < 1 || rating > 4) return null
  return { ...before, rating }
}

/**
 * A plug-in may move the due date, within what makes sense: not into the past of a review, not beyond the maximum.
 * It may name the days from now instead (`due` wins; a value that is the one it was given counts as not named), and
 * ask to suspend the card. Days are cut to the maximum.
 */
export function acceptOutcome(answer: unknown, before: AnswerOutcome, now = Date.now()): AnswerOutcome | null {
  if (!answer || typeof answer !== 'object') return null
  const { due, intervalDays, suspend } = answer as { due?: unknown; intervalDays?: unknown; suspend?: unknown }
  const named = (value: unknown, was: unknown): boolean => value !== undefined && value !== null && value !== was
  const suspended = suspend === true ? { suspend: true as const } : {}
  if (named(due, before.due)) {
    if (typeof due !== 'number' || !Number.isFinite(due) || due < now - DAY || due > now + MAX_INTERVAL_DAYS * DAY) return null
    return { ...before, ...suspended, due: Math.round(due) }
  }
  if (named(intervalDays, before.intervalDays)) {
    if (typeof intervalDays !== 'number' || !Number.isFinite(intervalDays) || intervalDays < 0) return null
    const days = Math.min(Math.round(intervalDays), MAX_INTERVAL_DAYS)
    return { ...before, ...suspended, due: now + days * DAY, intervalDays: days }
  }
  return suspend === true || due === before.due || onlyKnownKeys(answer, before, 'suspend') ? { ...before, ...suspended } : null
}

const cardTypesOn = (service: Service): void => {
  if (!readCardTypeSettings(service.settings()[CARD_TYPE_SETTING]).on) throw new Error('Card types are switched off in Settings')
}

/** Card types suggested by a plug-in; only valid ones of the asked types get through. */
export async function suggestVariants(service: Service, hooks: Hooks, front: string, back: string, types: VariantType[]): Promise<Variant[]> {
  cardTypesOn(service)
  const asked = VARIANT_TYPES.filter((t) => types.includes(t))
  if (!asked.length) throw new Error('Choose at least one card type')
  if (!hooks.has('cards.suggestVariants')) throw new Error('No plug-in suggests card types. Install one in the plug-in manager.')
  const variants = parseSuggestions(await hooks.provide('cards.suggestVariants', front, back, asked), asked)
  if (!variants.length) throw new Error('The plug-in found no card type that suits this card')
  return variants
}

/** A plug-in's judgement of a typed answer. */
export async function judgeTypedAnswer(service: Service, hooks: Hooks, question: string, expected: string, given: string): Promise<TypedJudgement> {
  cardTypesOn(service)
  if (!hooks.has('study.judgeTypedAnswer')) throw new Error('No plug-in judges typed answers. Install one in the plug-in manager.')
  return parseJudgement(await hooks.provide('study.judgeTypedAnswer', question, expected, given))
}

const text = (v: unknown): v is string => typeof v === 'string'

const MIN_DATE = Date.UTC(2000, 0, 1)
const MAX_COUNT = 100_000
const MAX_IMAGES = 200
const MAX_IMAGE_BYTES = 10 * 1024 * 1024
const MAX_IMAGES_BYTES = 100 * 1024 * 1024

const whole = (v: unknown, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= max
const date = (v: unknown, now: number, ahead: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= MIN_DATE && v <= now + ahead

/** A plug-in's progress for a card if every field of it is valid, otherwise null. */
export function parsePluginProgress(value: unknown, now = Date.now()): PluginProgress | null {
  if (!value || typeof value !== 'object') return null
  const p = value as Record<string, unknown>
  if (p.state !== 'new' && p.state !== 'learning' && p.state !== 'review') return null
  const given = (key: string): boolean => p[key] !== undefined && p[key] !== null
  if (given('due') && !date(p.due, now, MAX_INTERVAL_DAYS * DAY)) return null
  if (given('lastReview') && !date(p.lastReview, now, DAY)) return null
  if (given('reps') && !whole(p.reps, MAX_COUNT)) return null
  if (given('lapses') && !whole(p.lapses, MAX_COUNT)) return null
  if (given('intervalDays') && !whole(p.intervalDays, MAX_INTERVAL_DAYS)) return null
  if (given('suspended') && typeof p.suspended !== 'boolean') return null
  return {
    state: p.state,
    ...(given('due') && { due: p.due as number }),
    ...(given('reps') && { reps: p.reps as number }),
    ...(given('lapses') && { lapses: p.lapses as number }),
    ...(given('intervalDays') && { intervalDays: p.intervalDays as number }),
    ...(given('lastReview') && { lastReview: p.lastReview as number }),
    ...(p.suspended === true && { suspended: true })
  }
}

/** The app's progress for a plug-in's: null for a card that stays new. Built like an Anki card's, without answers. */
export function progressFromPlugin(p: PluginProgress, now: number): ImportedProgress | null {
  const interval = p.intervalDays ?? 0
  const due = p.due ?? (p.state === 'review' ? now + Math.max(interval, 1) * DAY : now)
  const card: AnkiCard = {
    type: p.state === 'new' ? 0 : p.state === 'learning' ? 1 : 2,
    queue: p.suspended ? -1 : 0,
    due: 0,
    ivl: interval,
    factor: 0,
    reps: p.reps ?? 1,
    lapses: p.lapses ?? 0,
    left: 1,
    odue: 0,
    odid: 0
  }
  const progress = progressFromAnki(card, [], 0)
  if (!progress || p.state === 'new') return progress
  return { ...progress, due, lastReview: p.lastReview ?? (p.state === 'review' ? due - Math.max(interval, 1) * DAY : null) }
}

/** The valid ones of a card's variants; at most 20. */
function validVariants(value: unknown): Variant[] {
  if (!Array.isArray(value)) return []
  const valid = value.filter((v) => {
    try {
      parseVariant(v)
      return true
    } catch {
      return false
    }
  })
  return parseVariants(valid.slice(0, 20))
}

export type ParsedPluginImport = {
  deck: string | null
  cards: { front: string; back: string; tags: string; variants?: Variant[]; progress?: PluginProgress }[]
  images?: unknown[]
}

/**
 * What a plug-in's import answered, checked: a list of cards with a front and a back. A card's variants that are
 * not valid are left out of it, and so is its progress when any field of it is not valid; the card is still added.
 */
export function parsePluginImport(answer: unknown, now = Date.now()): ParsedPluginImport {
  const a = answer as Partial<PluginImport> | null
  if (!a || !Array.isArray(a.cards)) throw new Error('The plug-in did not answer with cards')
  const cards = a.cards.map((c, i) => {
    if (!c || !text(c.front) || !text(c.back) || !c.front.trim() || !c.back.trim()) throw new Error(`Card ${i + 1} of the plug-in’s import has no front or back`)
    const variants = validVariants(c.variants)
    const progress = parsePluginProgress(c.progress, now)
    return { front: c.front, back: c.back, tags: text(c.tags) ? c.tags : '', ...(variants.length && { variants }), ...(progress && { progress }) }
  })
  return { deck: text(a.deck) && a.deck.trim() ? a.deck.trim() : null, cards, ...(Array.isArray(a.images) && { images: a.images }) }
}

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/

/** The bytes of a base64 text, or null when it is not base64, empty or longer than `max` bytes. */
function decodeBase64(value: string, max: number): Buffer | null {
  const clean = value.replace(/\s/g, '')
  if (!clean || clean.length % 4 === 1 || !BASE64.test(clean)) return null
  const bytes = Buffer.from(clean, 'base64')
  return bytes.length > max ? null : bytes
}

/**
 * Stores the images of a plug-in's import in the media folder: at most 200, each up to 10 MB and 100 MB together.
 * An image that cannot be stored is skipped, and so are the ones that follow a limit. Returns the names that the
 * store gave other than the ones asked for, and how many were skipped.
 */
export function storePluginImages(media: MediaStore, images: readonly unknown[]): { renamed: Map<string, string>; skipped: number } {
  const renamed = new Map<string, string>()
  let skipped = Math.max(images.length - MAX_IMAGES, 0)
  let total = 0
  for (const image of images.slice(0, MAX_IMAGES)) {
    const { name, base64 } = (image ?? {}) as { name?: unknown; base64?: unknown }
    const bytes = text(name) && text(base64) && safeMediaName(name) ? decodeBase64(base64, Math.min(MAX_IMAGE_BYTES, MAX_IMAGES_BYTES - total)) : null
    if (!bytes) {
      skipped++
      continue
    }
    try {
      const stored = media.saveImage(name as string, bytes)
      total += bytes.length
      if (stored !== name) renamed.set(name as string, stored)
    } catch {
      skipped++
    }
  }
  return { renamed, skipped }
}

/** Adds the cards a plug-in's import format read from a file, with their card types, progress and images. */
export async function importWithPlugin(service: Service, hooks: Hooks, media: MediaStore, pluginId: string, format: string, fileName: string, base64: string, deckId: number): Promise<ImportResult> {
  const now = Date.now()
  const read = parsePluginImport(await hooks.callPlugin(pluginId, 'import.format', format, fileName, base64), now)
  let target = deckId
  if (read.deck) target = (service.decks().find((d) => d.path === read.deck) ?? service.createDeck(read.deck, null)).id
  const { renamed, skipped } = storePluginImages(media, read.images ?? [])
  const rename = (html: string): string => (renamed.size ? renameMediaRefs(html, renamed) : html)
  const rows = read.cards.map((c): ImportRow => {
    const progress = c.progress && progressFromPlugin(c.progress, now)
    return { front: rename(c.front), back: rename(c.back), tags: c.tags, deck: null, ...(c.variants && { variants: c.variants }), ...(progress && { progress }) }
  })
  return { ...service.importRows(rows, target), imagesSkipped: skipped }
}

/** What a plug-in's export format made of the cards. */
export async function exportWithPlugin(service: Service, hooks: Hooks, pluginId: string, format: string, deckId: number | null): Promise<{ content: Uint8Array; count: number }> {
  const cards = service.cardsForExport(deckId)
  const answer = (await hooks.callPlugin(pluginId, 'export.format', format, cards)) as Partial<PluginExport> | null
  if (!answer || !text(answer.content)) throw new Error('The plug-in did not answer with a file')
  const bytes = answer.base64 ? Buffer.from(answer.content, 'base64') : Buffer.from(answer.content, 'utf8')
  return { content: new Uint8Array(bytes), count: cards.length }
}
