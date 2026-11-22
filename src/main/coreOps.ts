import type { Rating } from '../shared/scheduler'
import type { AnswerEvent, AnswerOutcome, PluginExport, PluginImport } from '../shared/plugins'
import { VARIANT_TYPES, parseJudgement, parseSuggestions, readCardTypeSettings, CARD_TYPE_SETTING, type TypedJudgement, type Variant, type VariantType } from '../shared/cardTypes'
import type { ImportResult } from '../shared/api'
import type { Hooks } from './hooks'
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
  rating: Rating,
  takenMs: number
): Promise<{ leech: boolean; suspended: boolean }> {
  const before = service.getCard(cardId)
  const event: AnswerEvent = { cardId, deckId: before.deckId, rating, takenMs }
  await hooks.notify('study.beforeAnswer', event)
  const result = service.answer(cardId, rating, takenMs)
  const card = service.getCard(cardId)
  const decided: AnswerOutcome = { cardId, due: card.due, intervalDays: card.kind === 'review' ? Math.max(0, Math.round((card.due - Date.now()) / DAY)) : null }
  const adjusted = await hooks.filter('study.outcome', decided, (answer, now) => acceptOutcome(answer, now))
  if (adjusted.due !== decided.due) service.adjustDue(cardId, adjusted.due)
  await hooks.notify('study.afterAnswer', { ...event, ...result, due: adjusted.due })
  return result
}

/** A plug-in may move the due date, within what makes sense: not into the past of a review, not beyond the maximum. */
export function acceptOutcome(answer: unknown, before: AnswerOutcome, now = Date.now()): AnswerOutcome | null {
  if (!answer || typeof answer !== 'object') return null
  const due = (answer as { due?: unknown }).due
  if (typeof due !== 'number' || !Number.isFinite(due)) return null
  if (due < now - DAY || due > now + MAX_INTERVAL_DAYS * DAY) return null
  return { ...before, due: Math.round(due) }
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

/** What a plug-in's import answered, checked: a list of cards with a front and a back. */
export function parsePluginImport(answer: unknown): PluginImport {
  const a = answer as Partial<PluginImport> | null
  if (!a || !Array.isArray(a.cards)) throw new Error('The plug-in did not answer with cards')
  const cards = a.cards.map((c, i) => {
    if (!c || !text(c.front) || !text(c.back) || !c.front.trim() || !c.back.trim()) throw new Error(`Card ${i + 1} of the plug-in’s import has no front or back`)
    return { front: c.front, back: c.back, tags: text(c.tags) ? c.tags : '' }
  })
  return { deck: text(a.deck) && a.deck.trim() ? a.deck.trim() : null, cards }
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
  return service.importRows(read.cards.map((c) => ({ front: c.front, back: c.back, tags: c.tags ?? '', deck: null })), target)
}

/** What a plug-in's export format made of the cards. */
export async function exportWithPlugin(service: Service, hooks: Hooks, pluginId: string, format: string, deckId: number | null): Promise<{ content: Uint8Array; count: number }> {
  const cards = service.cardsForExport(deckId)
  const answer = (await hooks.callPlugin(pluginId, 'export.format', format, cards)) as Partial<PluginExport> | null
  if (!answer || !text(answer.content)) throw new Error('The plug-in did not answer with a file')
  const bytes = answer.base64 ? Buffer.from(answer.content, 'base64') : Buffer.from(answer.content, 'utf8')
  return { content: new Uint8Array(bytes), count: cards.length }
}
