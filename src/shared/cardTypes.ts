import { CARD_TYPE_ID, PLUGIN_ID } from './plugins'
import type { Rating } from './scheduler'

// Card types (see specs/card-types.md). A card keeps one schedule; besides its front and back it can have variants,
// other ways to ask the same knowledge. While studying, one of them is chosen at random. Variant fields are plain
// text. No Electrobun or DOM here: the main process, the window, the MCP server and the tests share it.

export type VariantType = 'choice' | 'trueFalse' | 'matching' | 'cloze' | 'ordering' | 'typed' | 'reversed'
/** What an icon or a label can be for: the basic card, a built-in type, or any card type of a plug-in. */
export type CardType = 'basic' | VariantType | 'plugin'

export const VARIANT_TYPES: readonly VariantType[] = ['choice', 'trueFalse', 'matching', 'cloze', 'ordering', 'typed', 'reversed']

export const TYPE_LABELS: Record<CardType, string> = {
  basic: 'Basic',
  choice: 'Multiple choice',
  trueFalse: 'True or false',
  matching: 'Matching',
  cloze: 'Cloze',
  ordering: 'Ordering',
  typed: 'Typed answer',
  reversed: 'Reversed',
  plugin: 'Plug-in'
}

export interface ChoiceOption {
  text: string
  correct: boolean
}

/** Pick the right options; one or several may be right. */
export interface ChoiceVariant {
  type: 'choice'
  question: string
  options: ChoiceOption[]
}

/** Decide whether a statement is right. */
export interface TrueFalseVariant {
  type: 'trueFalse'
  statement: string
  correct: boolean
}

/** Connect each left item with its right one. */
export interface MatchingVariant {
  type: 'matching'
  prompt: string
  pairs: { left: string; right: string }[]
}

/** Fill in the gaps; a gap is written `{{answer}}`. */
export interface ClozeVariant {
  type: 'cloze'
  text: string
}

/** Put the steps into order; `steps` holds them in the right order. */
export interface OrderingVariant {
  type: 'ordering'
  prompt: string
  steps: string[]
}

/** Type the answer. An empty question asks the card's front. */
export interface TypedVariant {
  type: 'typed'
  question: string
  answer: string
}

/** Front and back swapped: the back is asked, the front is the answer. It has no fields of its own. */
export interface ReversedVariant {
  type: 'reversed'
}

/**
 * A card type of a plug-in (manifest `cardTypes`): `kind` is its id, `data` what the plug-in's own editor or import
 * made, JSON of at most 16 KB. It is kept when the plug-in is off or removed, but only asked while it is running.
 */
export interface PluginVariant {
  type: 'plugin'
  plugin: string
  kind: string
  data: unknown
}

export type BuiltinVariant = ChoiceVariant | TrueFalseVariant | MatchingVariant | ClozeVariant | OrderingVariant | TypedVariant | ReversedVariant
export type Variant = BuiltinVariant | PluginVariant

export const MAX_PLUGIN_DATA_BYTES = 16 * 1024

/** The key a card type of a plug-in goes by in the set of the ones that can be asked. */
export const pluginTypeKey = (plugin: string, kind: string): string => `${plugin}/${kind}`

/** What the user decides in Settings › Card types. */
export interface CardTypeSettings {
  /** The whole feature: off, cards are studied as front and back, and the editors and the PDF quiz are hidden. */
  on: boolean
  /** The variant types that come up while studying. */
  enabled: VariantType[]
  /** Ask any card as a typed answer, its back being the expected answer. */
  typeAnyCard: boolean
  /** Let an AI plug-in judge typed answers that are not an exact match. */
  claudeChecks: boolean
  /** Ask the card types that plug-ins offer (`PluginVariant`); a single switch for all of them. */
  pluginTypes: boolean
  /** AI makes card types for every card added in the app ("Automatically add other card types" in Add cards). */
  autoAi: boolean
  /** The types there were when the settings were saved: a type added later starts enabled. */
  known: VariantType[]
}

export const CARD_TYPE_SETTING = 'cardTypes'

/** The types the learner studies with, or all when none is chosen: what AI makes. */
export const typesToGenerate = (enabled: readonly VariantType[]): VariantType[] => (enabled.length ? [...enabled] : [...VARIANT_TYPES])

export const DEFAULT_CARD_TYPE_SETTINGS: CardTypeSettings = {
  on: true,
  enabled: [...VARIANT_TYPES],
  typeAnyCard: false,
  claudeChecks: true,
  pluginTypes: true,
  autoAi: false,
  known: [...VARIANT_TYPES]
}

/** The types before `known` was saved with the settings. */
const FIRST_TYPES: readonly VariantType[] = ['choice', 'trueFalse', 'matching', 'cloze', 'ordering', 'typed']

export function readCardTypeSettings(stored: unknown): CardTypeSettings {
  const s = (stored && typeof stored === 'object' ? stored : {}) as Partial<CardTypeSettings>
  const bool = (key: 'on' | 'typeAnyCard' | 'claudeChecks' | 'autoAi' | 'pluginTypes'): boolean =>
    typeof s[key] === 'boolean' ? s[key] : DEFAULT_CARD_TYPE_SETTINGS[key]
  return {
    on: bool('on'),
    autoAi: bool('autoAi'),
    enabled: Array.isArray(s.enabled)
      ? VARIANT_TYPES.filter((t) => s.enabled!.includes(t) || !(Array.isArray(s.known) ? s.known : FIRST_TYPES).includes(t))
      : DEFAULT_CARD_TYPE_SETTINGS.enabled,
    known: [...VARIANT_TYPES],
    typeAnyCard: bool('typeAnyCard'),
    claudeChecks: bool('claudeChecks'),
    pluginTypes: bool('pluginTypes')
  }
}

// --- validating ---

const MAX_TEXT = 2000
const MAX_ITEMS = 12

/** The gaps of a cloze text, in order. */
export const clozeGaps = (text: string): string[] => [...text.matchAll(/\{\{(.+?)\}\}/g)].map((m) => m[1].trim())

function str(value: unknown, what: string, optional = false): string {
  if (value === undefined && optional) return ''
  if (typeof value !== 'string') throw new Error(`${what} must be text`)
  const text = value.trim()
  if (!text && !optional) throw new Error(`${what} cannot be empty`)
  if (text.length > MAX_TEXT) throw new Error(`${what} is too long`)
  return text
}

function list<T>(value: unknown, what: string, min: number, item: (v: unknown, i: number) => T): T[] {
  if (!Array.isArray(value)) throw new Error(`${what} must be a list`)
  if (value.length < min) throw new Error(`${what} needs at least ${min}`)
  if (value.length > MAX_ITEMS) throw new Error(`${what} can have at most ${MAX_ITEMS}`)
  return value.map(item)
}

/**
 * Common other ways AI assistants write a variant, turned into BrainSpace's: multiple choice options as plain texts
 * with `correct` as their indexes or texts, and true/false with `answer` or `value` instead of `correct`.
 */
/** Type names assistants write instead of the exact ones. */
const TYPE_ALIASES: Record<string, VariantType> = {
  choice: 'choice', multiplechoice: 'choice', mc: 'choice', quiz: 'choice',
  truefalse: 'trueFalse', tf: 'trueFalse', boolean: 'trueFalse',
  matching: 'matching', match: 'matching', pairs: 'matching',
  cloze: 'cloze', gap: 'cloze', gaps: 'cloze', fillin: 'cloze', fillintheblank: 'cloze',
  ordering: 'ordering', order: 'ordering', sequence: 'ordering', sort: 'ordering',
  typed: 'typed', typedanswer: 'typed', text: 'typed', input: 'typed', shortanswer: 'typed',
  reversed: 'reversed', reverse: 'reversed', backtofront: 'reversed', flipped: 'reversed', swapped: 'reversed'
}

/** The first of these fields that is set. */
const first = (v: Record<string, unknown>, keys: string[]): unknown => keys.map((k) => v[k]).find((x) => x !== undefined)

/**
 * Accepts the forms assistants commonly write instead of the exact one: type names like "multiple_choice", options as
 * strings with `correct` indexes or texts, `answer` for true/false, `items` for ordering steps, pairs as `[left, right]`.
 * Anything else is returned as given, for the checks to explain.
 */
export function normalizeVariant(value: unknown): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value
  const v = { ...(value as Record<string, unknown>) }
  if (typeof v.type === 'string') v.type = TYPE_ALIASES[v.type.replace(/[^a-z]/gi, '').toLowerCase()] ?? v.type
  switch (v.type) {
    case 'choice': {
      if (v.options === undefined) v.options = first(v, ['choices', 'answers', 'items'])
      const options: unknown[] = Array.isArray(v.options) ? v.options : []
      if (options.some((o) => typeof o === 'string')) {
        const given = first(v, ['correct', 'answer', 'answers_correct'])
        const right = new Set((Array.isArray(given) ? given : given === undefined ? [] : [given]).map(String))
        v.options = options.map((o, i) => (typeof o === 'string' ? { text: o, correct: right.has(String(i)) || right.has(o) } : o))
        delete v.correct
      } else
        v.options = options.map((o) =>
          o && typeof o === 'object' && !('text' in o) ? { ...o, text: first(o as Record<string, unknown>, ['option', 'label', 'value']) } : o
        )
      if (v.question === undefined) v.question = first(v, ['prompt', 'front'])
      break
    }
    case 'trueFalse':
      if (typeof v.correct !== 'boolean') {
        const given = first(v, ['answer', 'value', 'isTrue', 'true'])
        if (typeof given === 'boolean') v.correct = given
        else if (given === 'true' || given === 'false') v.correct = given === 'true'
      }
      if (v.statement === undefined) v.statement = first(v, ['question', 'text', 'prompt'])
      break
    case 'matching': {
      const pairs = v.pairs ?? first(v, ['items', 'matches'])
      const asPair = (p: unknown): unknown => (Array.isArray(p) && p.length === 2 ? { left: p[0] as unknown, right: p[1] as unknown } : p)
      v.pairs = Array.isArray(pairs)
        ? (pairs as unknown[]).map(asPair)
        : pairs && typeof pairs === 'object'
          ? Object.entries(pairs as Record<string, unknown>).map(([left, right]) => ({ left, right }))
          : pairs
      break
    }
    case 'cloze':
      if (v.text === undefined) v.text = first(v, ['cloze', 'sentence', 'statement'])
      break
    case 'ordering':
      if (v.steps === undefined) v.steps = first(v, ['items', 'order', 'sequence', 'elements'])
      break
    case 'typed':
      if (v.answer === undefined) v.answer = first(v, ['expected', 'expectedAnswer', 'solution'])
      if (v.question === undefined) v.question = first(v, ['prompt'])
      break
  }
  return v
}

/** Whether `value` is JSON (no undefined, functions, NaN or cycles), copied; throws otherwise. */
function jsonValue(value: unknown, depth = 0): unknown {
  if (depth > 20) throw new Error('The data of a plug-in card type is nested too deeply')
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (Array.isArray(value)) return value.map((v) => jsonValue(v, depth + 1))
  if (typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype)
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, jsonValue(v, depth + 1)]))
  throw new Error('The data of a plug-in card type must be JSON')
}

function pluginVariant(v: Record<string, unknown>): PluginVariant {
  if (typeof v.plugin !== 'string' || !PLUGIN_ID.test(v.plugin)) throw new Error('A plug-in card type needs the id of its plug-in')
  if (typeof v.kind !== 'string' || !CARD_TYPE_ID.test(v.kind)) throw new Error('A plug-in card type needs the id of its kind')
  if (v.data === undefined) throw new Error('A plug-in card type needs data')
  const data = jsonValue(v.data)
  if (new TextEncoder().encode(JSON.stringify(data)).length > MAX_PLUGIN_DATA_BYTES) throw new Error('The data of a plug-in card type is too big (at most 16 KB)')
  return { type: 'plugin', plugin: v.plugin, kind: v.kind, data }
}

/** How each type is written, for error messages. */
const SHAPES: Record<VariantType, string> = {
  choice: '{"type":"choice","question":"…","options":[{"text":"…","correct":true},{"text":"…","correct":false}]}',
  trueFalse: '{"type":"trueFalse","statement":"…","correct":true}',
  matching: '{"type":"matching","prompt":"…","pairs":[{"left":"…","right":"…"}]}',
  cloze: '{"type":"cloze","text":"The {{answer}} …"}',
  ordering: '{"type":"ordering","prompt":"…","steps":["first","second","third"]}',
  typed: '{"type":"typed","question":"…","answer":"…"}',
  reversed: '{"type":"reversed"}'
}

/** Checks one variant and returns it cleaned up; throws a message for the user when it cannot be studied. */
export function parseVariant(value: unknown): Variant {
  const given = normalizeVariant(value)
  const v = (given && typeof given === 'object' ? given : {}) as Record<string, unknown>
  switch (v.type) {
    case 'choice': {
      const options = list(v.options, 'Multiple choice options', 2, (o, i) => {
        const option = (o && typeof o === 'object' ? o : {}) as Record<string, unknown>
        return { text: str(option.text, `Option ${i + 1}`), correct: option.correct === true }
      })
      if (!options.some((o) => o.correct)) throw new Error('Multiple choice needs at least one right option')
      if (new Set(options.map((o) => o.text)).size !== options.length) throw new Error('Multiple choice options must differ')
      return { type: 'choice', question: str(v.question, 'The multiple choice question', true), options }
    }
    case 'trueFalse':
      if (typeof v.correct !== 'boolean') throw new Error('Say whether the statement is true or false')
      return { type: 'trueFalse', statement: str(v.statement, 'The statement'), correct: v.correct }
    case 'matching': {
      const pairs = list(v.pairs, 'Matching pairs', 2, (p, i) => {
        const pair = (p && typeof p === 'object' ? p : {}) as Record<string, unknown>
        return { left: str(pair.left, `Pair ${i + 1}, left`), right: str(pair.right, `Pair ${i + 1}, right`) }
      })
      // the right side may repeat ("il libro", "il gatto": both "il"); the left side names the pairs
      if (new Set(pairs.map((p) => p.left)).size !== pairs.length) throw new Error('Matching items on the left must differ')
      // as with ordering: when every right item is the same, any connection would count as right
      if (new Set(pairs.map((p) => p.right)).size < 2) throw new Error('Matching needs at least two different items on the right')
      return { type: 'matching', prompt: str(v.prompt, 'The matching task', true), pairs }
    }
    case 'cloze': {
      const text = str(v.text, 'The cloze text')
      if (!clozeGaps(text).filter(Boolean).length) throw new Error('Mark at least one gap in the cloze text as {{answer}}')
      return { type: 'cloze', text }
    }
    case 'ordering': {
      const steps = list(v.steps, 'Ordering steps', 3, (s, i) => str(s, `Step ${i + 1}`))
      // a step can come again ("esse, emme, esse" spells SMS), but not all of them be the same
      if (new Set(steps).size < 2) throw new Error('Ordering needs at least two different steps')
      return { type: 'ordering', prompt: str(v.prompt, 'The ordering task', true), steps }
    }
    case 'typed':
      return { type: 'typed', question: str(v.question, 'The question', true), answer: str(v.answer, 'The expected answer') }
    case 'reversed':
      return { type: 'reversed' }
    case 'plugin':
      return pluginVariant(v)
    default:
      throw new Error(`Unknown card type ${JSON.stringify(v.type)}`)
  }
}

export const MAX_VARIANTS = 20

/** Adds the types a card does not have yet, as many as fit; the ones it has all stay. */
export function joinVariants(has: Variant[], more: Variant[]): Variant[] {
  const known = new Set(has.map((v) => JSON.stringify(v)))
  const added = more.filter((v) => !known.has(JSON.stringify(v)))
  return [...has, ...added.slice(0, Math.max(0, MAX_VARIANTS - has.length))]
}

/**
 * The variants of a stored or imported list that this version can read, and the entries of a type it does not
 * know (another version's, e.g. a plug-in's), which a write must leave in place. An entry of a known type that
 * does not parse is damaged: it is dropped.
 */
export function splitVariants(value: unknown): { known: Variant[]; unread: unknown[] } {
  const known: Variant[] = []
  const unread: unknown[] = []
  for (const entry of Array.isArray(value) ? value : []) {
    try {
      known.push(parseVariant(entry))
    } catch {
      const type = (entry as { type?: unknown } | null)?.type
      if (typeof type === 'string' && !VARIANT_TYPES.includes(type as VariantType)) unread.push(entry)
    }
  }
  return { known, unread }
}

export function parseVariants(value: unknown): Variant[] {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) throw new Error('Variants must be a list')
  if (value.length > MAX_VARIANTS) throw new Error(`A card can have at most ${MAX_VARIANTS} variants`)
  const parsed = value.map((v, i) => {
    try {
      return parseVariant(v)
    } catch (e) {
      // say which one, and how it is written: an AI assistant fixes it in one go
      const type = (v as { type?: unknown } | null)?.type
      const shape = VARIANT_TYPES.includes(type as VariantType) ? ` Write it as ${SHAPES[type as VariantType]}.` : ''
      throw new Error(`Card type ${i + 1}${shape ? ` (${String(type)})` : ''}: ${e instanceof Error ? e.message : String(e)}.${shape}`, { cause: e })
    }
  })
  // a card is reversed once: further ones would only be asked more often
  return parsed.filter((v, i) => v.type !== 'reversed' || parsed.findIndex((w) => w.type === 'reversed') === i)
}

/** The items of a pasted list, one per line, without bullets or numbers ("- ", "1. ", "a) "). */
export const listLines = (text: string): string[] =>
  text
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)]|[a-z][.)])\s+/i, '').trim())
    .filter(Boolean)

/** "term – definition", "term: definition", "term = definition" or "term<tab>definition" as a matching pair. */
export function pairFromLine(line: string): { left: string; right: string } {
  const [left, ...rest] = line.split(/\s+[–—-]\s+|\t|:\s+|\s*=\s*/)
  return { left: left.trim(), right: rest.join(' ').trim() }
}

// --- choosing ---

/** How a card is shown while studying: as itself, or as one of its variants. */
export type Presentation =
  | { type: 'basic' }
  | (Variant & {
      /** The variant's index in the card's variants; null for the typed answer every card offers (`typeAnyCard`). */
      index: number | null
    })

/** A number in [0, 1) that depends only on `seed`. */
function unit(seed: string): number {
  let h = 2166136261
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619)
  h = Math.imul(h ^ (h >>> 15), 2246822507)
  h = Math.imul(h ^ (h >>> 13), 3266489909)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

/**
 * Whether a variant may be asked: a built-in one when its type is enabled; a plug-in's when the learner allows them
 * and the plug-in is running and offers that kind (`offered` holds `pluginTypeKey`s).
 */
export const isAskable = (variant: Variant, settings: CardTypeSettings, offered: ReadonlySet<string>): boolean =>
  variant.type === 'plugin' ? settings.pluginTypes && offered.has(pluginTypeKey(variant.plugin, variant.kind)) : settings.enabled.includes(variant.type)

/**
 * Chooses at random how the card is shown: the basic card or one of its variants that is askable. The choice
 * depends on the card and its number of reviews, so it stays while the card is on screen and changes on the next
 * review. With `typeAnyCard`, a typed answer of the card's back is one more choice.
 */
export function presentationFor(
  card: { id: number; reps: number; back: string; variants: Variant[] },
  settings: CardTypeSettings,
  offered: ReadonlySet<string> = new Set()
): Presentation {
  if (!settings.on) return { type: 'basic' }
  const choices: Presentation[] = [{ type: 'basic' }]
  card.variants.forEach((variant, index) => {
    if (isAskable(variant, settings, offered)) choices.push({ ...variant, index })
  })
  const typed = settings.enabled.includes('typed')
  if (settings.typeAnyCard && typed && !card.variants.some((v) => v.type === 'typed'))
    choices.push({ type: 'typed', question: '', answer: plainText(card.back), index: null })
  return choices[Math.floor(unit(`${card.id}:${card.reps}`) * choices.length)]
}

/** The text of a card's HTML, for comparing typed answers: tags dropped, entities and spacing simplified. */
export function plainText(html: string): string {
  return html
    .replace(/<(br|\/p|\/div|\/li|\/h\d|\/tr)\b[^>]*>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim()
}

/** The same order for everyone looking at the same card and review: shuffled, but stable. */
export function shuffled<T>(items: readonly T[], seed: string): T[] {
  const out = [...items]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(unit(`${seed}:${i}`) * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

// --- other apps ---

const ANKI_CLOZE = /\{\{c\d+::([\s\S]*?)(?:::([\s\S]*?))?\}\}/g

/**
 * An Anki cloze note (its Text field `front`, its Back Extra field `back`) as a BrainSpace card: the gaps shown as
 * […] (or Anki's hint) on the front, the whole text with the answers in bold on the back, and a cloze variant to fill
 * in while studying. Null when `front` has no cloze.
 */
export function fromAnkiCloze(front: string, back: string): { front: string; back: string; variants: Variant[] } | null {
  if (!/\{\{c\d+::/.test(front)) return null
  const shown = front.replace(ANKI_CLOZE, (_, _answer: string, hint?: string) => `[${hint?.trim() || '…'}]`)
  const solved = front.replace(ANKI_CLOZE, (_, answer: string) => `<b>${answer}</b>`)
  let variants: Variant[] = []
  try {
    variants = [parseVariant({ type: 'cloze', text: plainText(front).replace(ANKI_CLOZE, (_, answer: string) => `{{${answer.trim()}}}`) })]
  } catch {
    // a gap Anki allows that a cloze here does not, e.g. an empty one: the card stays front and back
  }
  return { front: shown, back: back.trim() ? `${solved}<br><br>${back}` : solved, variants }
}

// --- printing ---

/** Which of a card's types a printed quiz uses: the first that is ticked on paper most easily. */
const PRINT_ORDER: readonly VariantType[] = ['choice', 'trueFalse', 'matching', 'ordering', 'cloze', 'typed']

export const printedVariant = (variants: readonly Variant[]): Variant | null =>
  PRINT_ORDER.map((type) => variants.find((v) => v.type === type)).find((v) => v !== undefined) ?? null

export const LETTERS = 'ABCDEFGHIJKL'

/**
 * How a printed quiz lays out its items, shuffled by `seed` as on screen: for matching the order of the right
 * column, for ordering the order of the steps, as indexes into the variant's own list.
 */
export function printOrder(variant: Variant, seed: string): number[] {
  if (variant.type === 'choice') return shuffled(variant.options.map((_, i) => i), seed)
  if (variant.type === 'matching') return shuffled(variant.pairs.map((_, i) => i), seed)
  if (variant.type === 'ordering') return shuffled(variant.steps.map((_, i) => i), seed)
  return []
}

/** The answer to a printed quiz, in the letters and numbers it was printed with. */
export function printedAnswer(variant: Variant, seed: string): string {
  const order = printOrder(variant, seed)
  switch (variant.type) {
    case 'choice':
      return variant.options.filter((o) => o.correct).map((o) => o.text).join(' · ')
    case 'trueFalse':
      return variant.correct ? 'True' : 'False'
    case 'matching':
      // a right item that comes more than once fits each of its pairs
      return variant.pairs
        .map((pair, i) => `${i + 1} → ${order.flatMap((k, at) => (variant.pairs[k].right === pair.right ? [LETTERS[at]] : [])).join('/')}`)
        .join(', ')
    case 'ordering':
      return variant.steps.map((_, step) => LETTERS[order.indexOf(step)]).join(' → ')
    case 'cloze':
      return clozeGaps(variant.text).join(' · ')
    case 'typed':
      return variant.answer
    case 'reversed':
    case 'plugin':
      return ''
  }
}

// --- checking ---

export type Verdict = 'right' | 'partly' | 'wrong'

export const SUGGESTED_RATING: Record<Verdict, Rating> = { right: 3, partly: 2, wrong: 1 }

/** Lower case, accents and punctuation at the ends dropped, spaces simplified, typographic quotes as plain ones. */
export const normalizeAnswer = (s: string): string =>
  s
    // a keyboard types l'amica, a card often says l’amica
    .replace(/[‘’‚‛ʼ´`]/g, "'")
    .replace(/[“”„‟«»]/g, '"')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/^[\s.,;:!?"'()]+|[\s.,;:!?"'()]+$/g, '')

function editDistance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const row = [i]
    for (let j = 1; j <= b.length; j++) row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    prev = row
  }
  return prev[b.length]
}

/**
 * Compares a typed answer to the expected one without AI: `right` when they are the same apart from case, spacing,
 * accents and punctuation at the ends, or one typo in an answer of five or more characters; else null, for the user
 * or an AI to judge.
 */
export function compareTyped(given: string, expected: string): Verdict | null {
  const a = normalizeAnswer(given)
  const b = normalizeAnswer(expected)
  if (!a) return 'wrong'
  if (a === b) return 'right'
  if (b.length >= 5 && editDistance(a, b) <= 1) return 'right'
  return null
}

/** What the user answered, per type. */
export type GivenAnswer =
  | { type: 'choice'; chosen: number[] }
  | { type: 'trueFalse'; value: boolean }
  /** For each left item (in the variant's order), the index of the right item chosen, or null. */
  | { type: 'matching'; chosen: (number | null)[] }
  | { type: 'cloze'; gaps: string[] }
  /** The steps' indexes in the variant, in the order the user put them. */
  | { type: 'ordering'; order: number[] }
  | { type: 'typed'; text: string }

/** Whether the left item `left` is connected rightly to the right item of pair `right`: equal right items count alike. */
export const matches = (variant: Extract<Variant, { type: 'matching' }>, left: number, right: number | null): boolean =>
  right !== null && variant.pairs[right]?.right === variant.pairs[left].right

/**
 * For each left item not connected rightly, the right item to show as its pair: one with the right text that neither a
 * right connection nor another of these lines uses yet, so a repeated item ("il", "il") gets one line each.
 */
export function missedPairs(variant: Extract<Variant, { type: 'matching' }>, chosen: readonly (number | null)[]): { left: number; right: number }[] {
  const used = new Set(chosen.flatMap((right, left) => (right !== null && matches(variant, left, right) ? [right] : [])))
  return variant.pairs.flatMap((pair, left) => {
    if (matches(variant, left, chosen[left] ?? null)) return []
    const free = variant.pairs.findIndex((other, k) => other.right === pair.right && !used.has(k))
    const right = free === -1 ? left : free
    used.add(right)
    return [{ left, right }]
  })
}

/**
 * Checks an answer: right, partly right (more than half of the parts), or wrong. A typed answer that is not a clear
 * match returns null: the user or an AI judges it.
 */
export function checkAnswer(variant: Variant, given: GivenAnswer): Verdict | null {
  const share = (right: number, total: number): Verdict => (right === total ? 'right' : right * 2 > total ? 'partly' : 'wrong')
  switch (variant.type) {
    case 'choice': {
      if (given.type !== 'choice') break
      const chosen = new Set(given.chosen)
      if (chosen.size === 0) return 'wrong'
      const right = variant.options.filter((o, i) => o.correct === chosen.has(i)).length
      return share(right, variant.options.length)
    }
    case 'trueFalse':
      if (given.type !== 'trueFalse') break
      return given.value === variant.correct ? 'right' : 'wrong'
    case 'matching':
      if (given.type !== 'matching') break
      return share(variant.pairs.filter((_, i) => matches(variant, i, given.chosen[i])).length, variant.pairs.length)
    case 'cloze': {
      if (given.type !== 'cloze') break
      const gaps = clozeGaps(variant.text)
      return share(gaps.filter((gap, i) => compareTyped(given.gaps[i] ?? '', gap) === 'right').length, gaps.length)
    }
    case 'ordering': {
      if (given.type !== 'ordering') break
      // steps in the right place, so one step moved costs little; equal steps can take each other's place
      return share(given.order.filter((step, place) => variant.steps[step] === variant.steps[place]).length, variant.steps.length)
    }
    case 'typed':
      if (given.type !== 'typed') break
      return compareTyped(given.text, variant.answer)
    case 'reversed':
    case 'plugin':
      // recalled and rated by the learner, like the basic card; a plug-in's type reports its own verdict
      break
  }
  throw new Error('The answer does not fit the card type')
}

// --- AI plug-ins ---

/** An AI's judgement of a typed answer. */
export interface TypedJudgement {
  verdict: Verdict
  /** One or two sentences for the learner, in the card's language. */
  feedback: string
}

export function parseJudgement(value: unknown): TypedJudgement {
  const v = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>
  if (v.verdict !== 'right' && v.verdict !== 'partly' && v.verdict !== 'wrong') throw new Error('The AI gave no verdict')
  return { verdict: v.verdict, feedback: typeof v.feedback === 'string' ? v.feedback.trim() : '' }
}

/** Why card types help learning; for AI assistants (MCP card guide, study assistant). */
export const VARIANT_BENEFITS = `Card types: a card can also be asked in other ways than front and back: multiple choice, true/false, matching,
cloze, ordering, typed answer and reversed (back to front). They are worth adding because:
- Variety: the same knowledge asked in different forms is remembered more firmly and is not learned as the wording
  of one card. Recognition (choice, true/false), connecting (matching, ordering) and free recall (cloze, typed) train
  different things.
- No extra cards: the types belong to the card and share its one schedule, so the deck does not grow, there are no
  duplicates, and the learner's progress stays in one place. While studying, BrainSpace picks one of the card's types
  at random (or the plain card).
- Checked answers: BrainSpace checks the answer of every type itself and suggests the rating (right → Good, partly →
  Hard, wrong → Again); typed answers that are not an exact match can be judged by AI. The learner does not have to
  grade themselves.`

/** Which type suits which knowledge; for AI that writes card types. */
export const VARIANT_WHEN = `Which type suits which knowledge (give a card only the types that really fit, usually one or two, none is fine):
- choice: a fact with clear, plausible wrong alternatives, e.g. "Which organelle makes ATP?" with neighbouring
  organelles as distractors; several right options for "Which of these …" questions. Wrong options must be
  believable, never silly, and of the same kind as the right one.
- trueFalse: a statement that is clearly true or false, best one that checks a typical misconception. Avoid vague or
  "it depends" statements.
- matching: two kinds of things that belong together, 3–6 pairs: terms and definitions, enzymes and steps, authors and
  works, vocabulary and translations.
- ordering: a sequence with one right order, 3–8 steps: phases of a process, steps of an algorithm, historical events.
- cloze: a sentence or definition in which one to three key terms matter; the gaps must be short and unambiguous.
- typed: a short exact answer (a term, a name, a number, a formula symbol), where recalling it freely is the goal.
- reversed: the card asked the other way round, back to front, when both directions are worth knowing and the back is
  short enough to be a question: vocabulary (Italian → German and German → Italian), terms and their short
  definitions, symbols and their names, countries and capitals. Not for explanations or long backs.
Plain front/back stays best for explanations, reasons and long answers: leave those without types.`

/** How the variant types are written; for AI in the app and the MCP card guide. */
export const VARIANT_FORMATS = `Card types are given as "variants" (a list); their fields are plain text, not HTML:
- {"type":"choice","question":"…","options":[{"text":"…","correct":true},{"text":"…","correct":false}]}: 2–12 options,
  one or several right. An empty question asks the card's front.
- {"type":"trueFalse","statement":"…","correct":false}
- {"type":"matching","prompt":"…","pairs":[{"left":"term","right":"definition"}]}: 2–12 pairs.
- {"type":"cloze","text":"The {{mitochondrion}} makes {{ATP}}."}: each gap in {{ }}.
- {"type":"ordering","prompt":"…","steps":["first","second","third"]}: 3–12 steps, in the right order (shuffled when studied);
  a step may come more than once, e.g. spelling "SMS" as ["esse","emme","esse"].
- {"type":"typed","question":"…","answer":"…"}: an empty question asks the card's front.
- {"type":"reversed"}: no fields; the card's back is asked and its front is the answer. At most one per card.`

/** Everything an AI assistant should know about card types. */
export const VARIANT_GUIDE = `${VARIANT_BENEFITS}

${VARIANT_WHEN}

${VARIANT_FORMATS}`

/** The learner's card type settings in a sentence, for AI assistants. */
export function cardTypesStatus(settings: CardTypeSettings): string {
  if (!settings.on)
    return 'The learner has switched card types off: cards are studied as front and back only. Do not add card types unless asked; types already on cards are kept.'
  const studied = settings.enabled.map((t) => TYPE_LABELS[t].toLowerCase())
  return `Card types are on. Types that come up while studying: ${studied.length ? studied.join(', ') : 'none'}${
    settings.autoAi ? '; the app also adds types automatically to cards added in it' : ''
  }. Prefer those types; others are stored but not asked.`
}

/** An AI's suggestions, keeping those that are valid and of an asked type. */
export function parseSuggestions(value: unknown, types: readonly VariantType[]): Variant[] {
  const raw = (value && typeof value === 'object' ? (value as { variants?: unknown }).variants : null) ?? []
  if (!Array.isArray(raw)) return []
  return raw.flatMap((v) => {
    try {
      const variant = parseVariant(v)
      return variant.type !== 'plugin' && types.includes(variant.type) ? [variant] : []
    } catch {
      return []
    }
  })
}

/** A short description of a variant, for lists. */
export function variantSummary(v: Variant): string {
  switch (v.type) {
    case 'choice':
      return `${v.question || 'Front'} · ${v.options.length} options`
    case 'trueFalse':
      return `${v.statement} (${v.correct ? 'true' : 'false'})`
    case 'matching':
      return `${v.prompt || 'Match'} · ${v.pairs.length} pairs`
    case 'cloze':
      return v.text.replace(/\{\{(.+?)\}\}/g, '[…]')
    case 'ordering':
      return `${v.prompt || 'Order'} · ${v.steps.length} steps`
    case 'typed':
      return `${v.question || 'Front'} → ${v.answer}`
    case 'reversed':
      return 'Back → front'
    case 'plugin':
      return `${v.plugin} · ${v.kind}`
  }
}
