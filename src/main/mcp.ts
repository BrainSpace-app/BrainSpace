import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { basename, extname } from 'node:path'
import { z } from 'zod'
import type { CardRecord, DeckInfo, ExternalChange } from '../shared/api'
import { MCP_SETTING, MCP_TOOLS, type McpConfig, type McpStatus, type McpToolName } from '../shared/mcpTools'
import { wellKnownShare } from '../shared/progress'
import type { Rating } from '../shared/scheduler'
import { heicToJpeg, isHeic } from './heic'
import type { McpEndpoint } from './pluginHostApi'
import { downloadImage } from './imageDownload'
import { IMAGE_EXTENSIONS, escapeAttr, type MediaStore } from './media'
import { toEditorHtml } from '../shared/cardHtml'
import { CARD_TYPE_SETTING, VARIANT_GUIDE, cardTypesStatus, normalizeVariant, plainText, readCardTypeSettings, type Variant } from '../shared/cardTypes'
import { NO_PLUGIN_TOOLS, registerPluginTools, type PluginTools } from './pluginTools'
import { registerCalendarTools } from './mcpCalendar'
import { registerSpaceTools, type NotesAccess } from './mcpSpaces'
import { registerDataTools, type DataAccess } from './mcpData'
import { mcpQuestions, type ToolQuestion } from './mcpQuestions'
import { PluginQuestions, shortened } from './pluginQuestions'
import type { Service } from './service'

// An MCP server (https://modelcontextprotocol.io) for AI assistants such as Claude: they can read and
// add cards, look things up, and quiz the user. It listens on 127.0.0.1 only, while the app runs and the
// user has switched it on in Settings, and every request needs the token shown there.

export const DEFAULT_MCP: McpConfig = { enabled: false, port: 3917, token: '' }
const PATH = '/mcp'

export const newToken = (): string => randomBytes(24).toString('base64url')

const description = (name: McpToolName): string => MCP_TOOLS.find((t) => t.name === name)!.description
/**
 * A tool's answer: as text for every client, and as structured content for clients that read fields (an object;
 * a list comes as `{ items }`).
 */
const text = (value: unknown) => ({
  content: [{ type: 'text' as const, text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }],
  ...(typeof value === 'object' && value !== null && { structuredContent: (Array.isArray(value) ? { items: value } : value) as Record<string, unknown> })
})

const deckSummary = (d: DeckInfo) => ({
  id: d.id,
  path: d.path,
  parent_id: d.parentId,
  ...(d.icon ? { icon: d.icon } : {}),
  ...(d.description ? { description: d.description } : {}),
  cards: d.total,
  due_today: d.counts,
  well_known_percent: wellKnownShare(d.progress)
})

/** The card id of a batch entry that did not pass, when it has one. */
const idOf = (raw: unknown): number | null => {
  const id = raw && typeof raw === 'object' ? (raw as { id?: unknown }).id : undefined
  return typeof id === 'number' ? id : null
}

const zodMessage = (error: z.ZodError): string =>
  error.issues.map((issue) => `${issue.path.length ? `${issue.path.join('.')}: ` : ''}${issue.message}`).join('; ')

/** A card's front as a short line of text, for messages. */
const shortText = (html: string): string => {
  const t = plainText(html)
  return t.length > 40 ? `${t.slice(0, 39)}…` : t
}

const cardSummary = (c: CardRecord) => ({
  id: c.id,
  deck: c.deckName,
  front: c.front,
  back: c.back,
  tags: c.tags,
  status: c.suspended ? 'suspended' : c.kind,
  bookmarked: c.bookmarked,
  due: c.kind === 'new' || c.suspended ? null : new Date(c.due).toISOString(),
  reviews: c.reps,
  lapses: c.lapses,
  ...(c.variants.length && { variants: c.variants })
})

/**
 * How cards can look; told to the assistant when it connects, and in the tools that write cards. It should feel
 * free to design them: a well-made card is easier to remember.
 */
export const CARD_GUIDE = `BrainSpace cards are yours to design. Front and back are HTML, shown centered on a card in light or dark mode.
Make each card clear and memorable: one idea per card, the question short, the answer structured. You can use all
the formatting the user has in the card editor, and nothing beyond it (anything else is removed):

- Text: <b>, <i>, <u>, <s>, <sub>, <sup>, and <mark> to highlight the key word.
- Colors: <span style="color: …"> for text and <span style="background-color: …"> behind it. The editor's colors,
  readable in light and dark mode: red #e5484d, orange #f76b15, amber #f5a524, green #30a46c, teal #12a594,
  blue #0090ff, purple #8e4ec6, pink #d6409f, grey #8b8d98 (as backgrounds with 33 appended, e.g. #30a46c33).
- Blocks: <p>, <br>, <h3> heading, <h4> subheading, <blockquote>, <ul>/<ol> with <li>.
- Alignment: style="text-align: left|center|right|justify" on p, h3, h4, li, blockquote, td, th. Text is centered
  by default; left-align longer explanations and lists.
- Tables: <table><tr><th>…</th></tr><tr><td>…</td></tr></table>, e.g. to compare things.
- Formulas (MathJax): \\( inline \\) and \\[ display \\], LaTeX inside.
- Code: <pre data-language="python"><code>…</code></pre> (escape < > & inside); highlighted, language optional.
- Images: store one with add_image, then put the <img> it returns into the card, e.g. on the back to show a diagram,
  or on the front to ask about a picture. width="…" (pixels) sizes it; several images are fine.

When asked to make a deck, cards, notes or a folder, make them with the tools (create_deck, add_cards,
create_note, create_items, ...), never only write them out as text: the user wants them in the app. Say afterwards what
you made.

Decks are yours to shape too: there are no subdecks, so group decks in folders (create_deck_in_folder, file_deck,
create_folder), update_deck renames a deck, give each deck an emoji icon and a background image (add_image, then
update_deck), set its study options, and move cards where they belong (move_cards).
Look at the existing decks first (list_decks, get_deck) and keep to their style and language.

Where the user is matters: get_current_view says whether they look at a deck, a folder or a space. What you make while
they are in a space goes into that space's folder (create_deck_in_folder, create_items with space), and at the end of
your answer you offer to show it there (a module in a group of the space, add_space_module), or say that you did.

Spaces are folders made into pages: groups with a heading, holding modules (decks, folders, notes, files, texts,
images, to-do lists, statistics, plug-in blocks). list_spaces and get_space show them; create_space, update_space and
the add/update/remove tools for groups and modules shape them, and create_folder, create_note, create_items (many
folders and notes with texts in one call, shown in a space), write_note, move_item, rename_item and file_deck manage
what is in them. For the decks of a space, a group of it or a folder there are get_space_stats, study_next_in_space (not for
plug-ins' assistants) and forget_in_space (ask the user before forgetting); a space change can be taken back with undo_space_change and the undo
token it returned; list_plugin_blocks tells which plug-in blocks a space can show.
Data in and out: export_csv, import_csv, and (not for plug-ins' assistants) export_deck_file, import_deck_file, import_anki and
backup_database; ask before importing or overwriting. forget_cards and reschedule_card change single cards; list_tags and
card_topics show how cards are tagged and what they are about; get_sync_status, list_plugins and, not for plug-ins'
assistants, sync_now and set_plugin_enabled (ask first) cover sync and plug-ins. Read a space with get_space before changing it.

${VARIANT_GUIDE}

Using them through the tools:
- New cards: give the fitting types right away, in the same add_cards call ("variants" on each card).
- Existing cards: find them with search_cards or list_cards, which show a card's current "variants"; then give each
  card its full list, as it replaces all of them ([] removes them). Keep the types a card has unless they are wrong.
- More than a few cards: change them with update_cards, up to 200 in one call (the learner approves them together),
  not with update_card one by one. It saves the cards that are fine and lists the others with what is wrong: fix
  only those and send them again.
- When asked to improve a deck, adding fitting types to its cards is one of the most useful things to do.
- Quizzing (not for plug-ins' assistants): study_next says in "shown_as" how the app would ask the card now; ask it that way, and grade as the app
  would (right → 3 Good, partly → 2 Hard, wrong → 1 Again) when recording a rating with answer_card.`

/** The card guide with the learner's current card type settings, as the server's instructions. */
export const cardGuide = (service: Service): string =>
  `${CARD_GUIDE}\n\n${cardTypesStatus(readCardTypeSettings(service.settings()[CARD_TYPE_SETTING]))}`

type ToolCallback = (...args: unknown[]) => unknown

/** Notes each tool call in `calls` while it runs, so stopping the server can wait for it (#203). */
function noteCalls(server: McpServer, calls: Set<Promise<unknown>>): McpServer {
  const register = server.registerTool.bind(server) as (name: string, config: unknown, callback: ToolCallback) => unknown
  const noted = (name: string, config: unknown, callback: ToolCallback) =>
    register(name, config, (...args: unknown[]) => {
      const call = Promise.resolve().then(() => callback(...args))
      calls.add(call)
      void call.catch(() => {}).finally(() => calls.delete(call))
      return call
    })
  server.registerTool = noted as unknown as McpServer['registerTool']
  return server
}

function leaveOut(server: McpServer, names: ReadonlySet<string>): McpServer {
  const register = server.registerTool.bind(server) as (name: string, config: unknown, callback: ToolCallback) => unknown
  const registerPrompt = server.registerPrompt.bind(server) as (name: string, config: unknown, callback: ToolCallback) => unknown
  const kept = (name: string, config: unknown, callback: ToolCallback) => (names.has(name) ? undefined : register(name, config, callback))
  const keptPrompt = (name: string, config: unknown, callback: ToolCallback) => (names.has(name) ? undefined : registerPrompt(name, config, callback))
  server.registerTool = kept as unknown as McpServer['registerTool']
  server.registerPrompt = keptPrompt as unknown as McpServer['registerPrompt']
  return server
}

type Confirm = (question: ToolQuestion, signal: AbortSignal) => Promise<boolean>

const NOT_ALLOWED = 'The user did not allow this, so nothing was changed. Do not try it again unless the user asks for it.'
const CHANGED_MEANWHILE = 'What this would change was changed while the user was asked, so nothing was done. Look at it again first.'

function askFirst(server: McpServer, questions: ReturnType<typeof mcpQuestions>, confirm: Confirm): McpServer {
  const register = server.registerTool.bind(server) as (name: string, config: unknown, callback: ToolCallback) => unknown
  const asking = (name: string, config: { annotations?: { destructiveHint?: boolean } }, callback: ToolCallback) => {
    if (config.annotations?.destructiveHint !== true) return register(name, config, callback)
    return register(name, config, async (args: unknown, extra: unknown) => {
      const question = questions[name](args as never)
      if (question) {
        if (!(await confirm(question, (extra as { signal: AbortSignal }).signal))) throw new Error(NOT_ALLOWED)
        if (questions[name](args as never)?.text !== question.text) throw new Error(CHANGED_MEANWHILE)
      }
      return callback(args, extra)
    })
  }
  server.registerTool = asking as unknown as McpServer['registerTool']
  return server
}

const PLUGIN_LEFT_OUT: ReadonlySet<string> = new Set(['answer_card', 'study_next', 'study_next_in_space', 'quiz_deck'])

/** The tools, on a fresh server per request (the HTTP transport runs stateless). */
function buildServer(calls: Set<Promise<unknown>>, service: Service, media: MediaStore, changed: (change: ExternalChange) => void, plugins: PluginTools, addImage: boolean, notes?: NotesAccess, data?: DataAccess, confirm?: Confirm): McpServer {
  const server = noteCalls(new McpServer({ name: 'brainspace', version: '1.0.0' }, { instructions: cardGuide(service) }), calls)
  if (!addImage) leaveOut(server, PLUGIN_LEFT_OUT)
  if (confirm) askFirst(server, mcpQuestions(service, notes), confirm)
  registerTools(server, service, media, changed, { addImage })
  if (notes) registerSpaceTools(server, service, notes, changed, { readFiles: addImage })
  registerCalendarTools(server, service, changed)
  registerDataTools(server, service, media, data, changed, { files: addImage })
  registerPluginTools(server, plugins, new Set(MCP_TOOLS.map((t) => t.name)))
  registerResourcesAndPrompts(server, service)
  return server
}

/**
 * For clients that attach resources or offer prompts (the study assistant uses the tools only): the decks and a
 * deck's cards as resources, and prompts for what learners ask most.
 */
export function registerResourcesAndPrompts(server: Pick<McpServer, 'registerResource' | 'registerPrompt'>, service: Service): void {
  const json = (uri: URL, value: unknown) => ({ contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify(value, null, 2) }] })
  server.registerResource(
    'decks',
    'brainspace://decks',
    { title: 'All decks', description: 'The decks as a tree, with what is due today', mimeType: 'application/json' },
    (uri) => json(uri, service.decks().map(deckSummary))
  )
  server.registerResource(
    'deck',
    new ResourceTemplate('brainspace://deck/{id}', {
      list: () => ({
        resources: service.decks().map((d) => ({ uri: `brainspace://deck/${d.id}`, name: d.path, mimeType: 'application/json' }))
      })
    }),
    { title: 'A deck with its cards', description: 'A deck and the cards in it and its subdecks (at most 500)', mimeType: 'application/json' },
    (uri, { id }) => {
      const deck = service.decks().find((d) => d.id === Number(id))
      if (!deck) throw new Error(`There is no deck ${String(id)}`)
      const { cards, total } = service.listCards(deck.id, 0, 500)
      return json(uri, { deck: deckSummary(deck), total, cards: cards.map(cardSummary) })
    }
  )

  const prompt = (text: string) => ({ messages: [{ role: 'user' as const, content: { type: 'text' as const, text } }] })
  const deckArg = { deck: z.string().describe('The deck, by its path or id') }
  server.registerPrompt(
    'improve_deck',
    { title: 'Improve a deck', description: 'Find weak, duplicate and unclear cards and improve them, adding fitting card types', argsSchema: deckArg },
    ({ deck }) =>
      prompt(`Improve my BrainSpace deck "${deck}". Read it first (list_decks, list_cards). Then:
- find cards that say the same (find_duplicates) and suggest which to merge or delete;
- look at the cards I forget most (problem_cards) and make them clearer or split them;
- add fitting card types where they help, many cards at once with update_cards.
Tell me what you plan before changing many cards, and afterwards what changed.`)
  )
  server.registerPrompt(
    'quiz_deck',
    { title: 'Quiz me on a deck', description: 'Ask the due cards one by one, the way the app would, and record the answers', argsSchema: deckArg },
    ({ deck }) =>
      prompt(`Quiz me on my BrainSpace deck "${deck}". Take the next card with study_next and ask it the way "shown_as"
says, one card at a time. Wait for my answer, tell me briefly whether it was right and what was missing, and record
the rating with answer_card (right → 3, partly → 2, wrong → 1). Go on until I stop or nothing is due.`)
  )
  server.registerPrompt(
    'cards_from_text',
    {
      title: 'Make cards from a text',
      description: 'Turn a text (notes, a script, an article) into flashcards in a deck',
      argsSchema: { deck: z.string().describe('The deck to add to, by its path; it is created if needed'), text: z.string().describe('The material') }
    },
    ({ deck, text }) =>
      prompt(`Make flashcards for my BrainSpace deck "${deck}" from the text below. Look at similar decks first and keep to
their style and language. Make focused questions with short answers, give the cards fitting card types, check with
similar_cards that they are not there already, and add them in one add_cards call.

<text>
${text}
</text>`)
  )
}

/**
 * Registers BrainSpace's tools on an MCP server: the external HTTP server's, or the internal one that plug-ins can ask
 * for, which leaves out add_image because it reads files and the web.
 */
export function registerTools(
  server: Pick<McpServer, 'registerTool'>,
  service: Service,
  media: MediaStore,
  changed: (change: ExternalChange) => void,
  { addImage }: { addImage: boolean }
): void {
  const deckId = z.number().int().describe('A deck id, from list_decks')
  // the exact form of each card type, so an assistant writes them right the first time; the service checks the rest
  const plain = z.string().describe('Plain text, not HTML')
  const optionalQuestion = z.string().optional().describe("Leave out or empty to ask the card's front")
  // common slips (items for steps, options as strings, …) are put right before they are checked
  const variant = z.preprocess(normalizeVariant, z.discriminatedUnion('type', [
    z.object({
      type: z.literal('choice'),
      question: optionalQuestion,
      options: z.array(z.object({ text: plain, correct: z.boolean() })).min(2).max(12).describe('One or several with correct: true')
    }),
    z.object({ type: z.literal('trueFalse'), statement: plain, correct: z.boolean().describe('Whether the statement is true') }),
    z.object({
      type: z.literal('matching'),
      prompt: z.string().optional(),
      pairs: z.array(z.object({ left: plain, right: plain })).min(2).max(12)
    }),
    z.object({ type: z.literal('cloze'), text: z.string().describe('Each gap written {{answer}}') }),
    z.object({ type: z.literal('ordering'), prompt: z.string().optional(), steps: z.array(plain).min(3).max(12).describe('In the right order') }),
    z.object({ type: z.literal('typed'), question: optionalQuestion, answer: plain }),
    z.object({ type: z.literal('reversed') }).describe("The card asked back to front: its back is shown, its front is the answer; at most one"),
    z.object({ type: z.literal('plugin'), plugin: z.string(), kind: z.string(), data: z.unknown().describe('JSON, at most 16 KB') }).describe("A card type of a plug-in, as another plug-in or an import wrote it; kept as is, asked only while that plug-in is running")
  ]))
  const variants = z.array(variant).max(20).describe('Card types: other ways to ask the card while studying; see the card guide')
  const ids = z.array(z.number().int()).min(1).max(1000).describe('Card ids, from search_cards')
  const batchEntry = z.object({
    id: z.number().int(),
    front: z.string().min(1).optional(),
    back: z.string().min(1).optional(),
    tags: z.string().optional(),
    deck_id: deckId.optional(),
    variants: variants.optional().describe("Replaces all of the card's variants; [] removes them; leave out to keep them")
  })
  const { $schema: _schema, ...batchEntryShape } = z.toJSONSchema(batchEntry, { io: 'input' })
  // each change is shown in the app right away, with what it was
  const changing = <T>(fn: () => T, describe: (result: T) => ExternalChange): T => {
    const result = fn()
    changed(describe(result))
    return result
  }
  const cardWord = (n: number): string => `${n} card${n === 1 ? '' : 's'}`

  server.registerTool('list_decks', { description: description('list_decks'), annotations: { readOnlyHint: true } }, () =>
    text(service.decks().map(deckSummary))
  )

  const deckById = (id: number): DeckInfo => {
    const deck = service.decks().find((d) => d.id === id)
    if (!deck) throw new Error(`There is no deck ${id}`)
    return deck
  }
  const deckDetails = (id: number) => {
    const deck = deckById(id)
    const o = service.getDeckOptions(id)
    return {
      ...deckSummary(deck),
      icon: deck.icon,
      description: deck.description,
      background_image: deck.cover,
      options: {
        new_per_day: o.newPerDay,
        reviews_per_day: o.reviewsPerDay,
        learn_steps_minutes: o.learnSteps,
        relearn_steps_minutes: o.relearnSteps,
        fsrs: o.fsrs,
        desired_retention: o.desiredRetention,
        show_question_with_answer: o.showQuestionWithAnswer,
        leech_action: o.leechAction
      },
      subdecks: service
        .decks()
        .filter((d) => d.parentId === id)
        .map((d) => ({ id: d.id, name: d.name, cards: d.total }))
    }
  }
  const look = {
    description: z.string().max(5000).optional().describe('What the deck is about, shown on its dashboard; plain text, line breaks kept'),
    icon: z.string().nullable().optional().describe('One emoji, e.g. "🧬"; null removes it')
  }

  server.registerTool(
    'create_deck',
    {
      description: description('create_deck'),
      inputSchema: { name: z.string().min(1).describe('Name of the deck; there are no subdecks, so put it in a folder with create_deck_in_folder or file_deck'), parent_id: deckId.optional(), ...look },
      annotations: { destructiveHint: false }
    },
    ({ name, parent_id, description: about, icon }) =>
      text(
        deckSummary(
          changing(() => {
            const deck = service.createDeck(name, parent_id ?? null)
            if (about !== undefined || icon !== undefined)
              service.setDeckLook(deck.id, { icon: icon ?? null, cover: null, description: about ?? '' })
            return deckById(deck.id)
          }, (d) => ({ summary: `Created the deck ${d.path}` }))
        )
      )
  )

  server.registerTool('get_deck', { description: description('get_deck'), inputSchema: { deck_id: deckId }, annotations: { readOnlyHint: true } }, ({ deck_id }) =>
    text(deckDetails(deck_id))
  )

  server.registerTool(
    'update_deck',
    {
      description: `${description('update_deck')} Only what you give is changed. To build up a deck's structure, combine it with create_deck (subdecks), move_cards and update_card.`,
      inputSchema: {
        deck_id: deckId,
        name: z.string().min(1).optional().describe('New name for this level (no "::")'),
        parent_id: deckId.nullable().optional().describe('Move the deck, with its subdecks and cards, below this deck; null for the top level'),
        ...look,
        background_image: z.string().nullable().optional().describe("An image file name from add_image, shown behind the deck's dashboard; null removes it"),
        options: z
          .object({
            new_per_day: z.number().int().min(0).optional(),
            reviews_per_day: z.number().int().min(0).optional(),
            learn_steps_minutes: z.array(z.number().positive()).optional().describe('e.g. [1, 10]'),
            relearn_steps_minutes: z.array(z.number().positive()).optional().describe('e.g. [10]'),
            fsrs: z.boolean().optional().describe('FSRS when true, SM-2 when false'),
            desired_retention: z.number().min(0.7).max(0.99).optional(),
            show_question_with_answer: z.boolean().optional(),
            leech_action: z.enum(['tag', 'suspend']).optional()
          })
          .optional()
          .describe('Study options; only the ones given change')
      },
      annotations: { destructiveHint: true, idempotentHint: true }
    },
    ({ deck_id, name, parent_id, description: about, icon, background_image, options }) => {
      const deck = deckById(deck_id)
      changing(() => {
        if (name !== undefined && name !== deck.name) service.renameDeck(deck_id, name)
        if (parent_id !== undefined && parent_id !== deck.parentId) service.moveDeck(deck_id, parent_id)
        if (about !== undefined || icon !== undefined || background_image !== undefined)
          service.setDeckLook(deck_id, {
            icon: icon === undefined ? deck.icon : icon,
            cover: background_image === undefined ? deck.cover : background_image,
            description: about ?? deck.description
          })
        if (options) {
          const o = service.getDeckOptions(deck_id)
          service.setDeckOptions(deck_id, {
            newPerDay: options.new_per_day ?? o.newPerDay,
            reviewsPerDay: options.reviews_per_day ?? o.reviewsPerDay,
            learnSteps: options.learn_steps_minutes ?? o.learnSteps,
            relearnSteps: options.relearn_steps_minutes ?? o.relearnSteps,
            fsrs: options.fsrs ?? o.fsrs,
            desiredRetention: options.desired_retention ?? o.desiredRetention,
            showQuestionWithAnswer: options.show_question_with_answer ?? o.showQuestionWithAnswer,
            leechAction: options.leech_action ?? o.leechAction
          })
        }
      }, () => ({ summary: `Changed the deck ${deck.path}` }))
      return text(deckDetails(deck_id))
    }
  )

  server.registerTool(
    'delete_deck',
    { description: description('delete_deck'), inputSchema: { deck_id: deckId }, annotations: { destructiveHint: true } },
    ({ deck_id }) => {
      const deck = service.decks().find((d) => d.id === deck_id)
      if (!deck) throw new Error(`There is no deck ${deck_id}`)
      const token = changing(
        () => service.deleteDeck(deck_id),
        (undoToken) => ({ summary: `Deleted the deck ${deck.path} with ${cardWord(deck.total)}`, undoToken })
      )
      return text({ deleted: deck.path, cards: deck.total, undo_token: token })
    }
  )

  server.registerTool(
    'list_cards',
    {
      description: description('list_cards'),
      inputSchema: {
        deck_id: deckId.optional().describe('Leave out for all decks'),
        offset: z.number().int().min(0).default(0).describe('Cards to skip; the next page starts at offset + limit'),
        limit: z.number().int().min(1).max(500).default(100)
      },
      annotations: { readOnlyHint: true }
    },
    ({ deck_id, offset, limit }) => {
      const { total, cards } = service.listCards(deck_id ?? null, offset, limit)
      const next = offset + cards.length
      return text({ total, offset, cards: cards.map(cardSummary), next_offset: next < total ? next : null })
    }
  )

  server.registerTool(
    'search_cards',
    {
      description: description('search_cards'),
      inputSchema: {
        query: z.string().default('').describe('Text in the front, back or tags; empty for all. Add is:bookmarked to keep only bookmarked cards'),
        deck_id: deckId.optional().describe('Only this deck and its subdecks'),
        limit: z.number().int().min(1).max(500).default(50)
      },
      annotations: { readOnlyHint: true }
    },
    ({ query, deck_id, limit }) => text(service.searchCards(query, deck_id ?? null, limit).map(cardSummary))
  )

  server.registerTool(
    'add_cards',
    {
      description: `${description('add_cards')}\n\n${CARD_GUIDE}`,
      inputSchema: {
        deck: z.string().min(1).describe('Deck path like "Semester 1::Math"; missing levels are created'),
        cards: z
          .array(
            z.object({
              front: z.string().min(1),
              back: z.string().min(1),
              tags: z.string().optional().describe('Space-separated'),
              variants: variants.optional()
            })
          )
          .min(1)
          .max(500)
      },
      annotations: { destructiveHint: false }
    },
    ({ deck, cards }) =>
      text(
        changing(
          () =>
            service.addCards(
              deck,
              cards.map((c) => ({ ...c, front: toEditorHtml(c.front), back: toEditorHtml(c.back), variants: c.variants as Variant[] | undefined }))
            ),
          (r) => ({ summary: `Added ${cardWord(r.added)} to ${deck}` })
        )
      )
  )

  if (addImage) server.registerTool(
    'add_image',
    {
      description: `${description('add_image')} Returns the file name and the <img> tag to put into a card's front or back with add_cards or update_card.`,
      inputSchema: {
        url: z.string().url().optional().describe('An http(s) address of an image to download'),
        path: z.string().optional().describe('An image file on this Mac, e.g. /Users/me/Desktop/diagram.png'),
        data: z.string().optional().describe('The image as base64 (no data: prefix); needs file_name'),
        file_name: z.string().optional().describe('Name to store it under, with extension, e.g. "krebs-zyklus.png"'),
        width: z.number().int().min(16).max(2000).optional().describe('Display width in pixels for the returned <img>')
      },
      annotations: { destructiveHint: false }
    },
    async ({ url, path, data, file_name, width }) => {
      if ([url, path, data].filter(Boolean).length !== 1) throw new Error('Give exactly one of url, path or data')
      let name = file_name
      let bytes: Uint8Array
      if (url) {
        const download = await downloadImage(url)
        bytes = download.bytes
        const type = /^image\/([a-z+]+)/.exec(download.type)?.[1]?.replace('svg+xml', 'svg').replace('jpeg', 'jpg')
        name ??= basename(download.url.pathname) || 'image'
        if (!extname(name) && type) name += `.${type}`
      } else if (path) {
        if (!IMAGE_EXTENSIONS.includes(extname(path).slice(1).toLowerCase()) && !isHeic(path))
          throw new Error(`Not an image file: ${path}`)
        if (statSync(path).size > 50 * 1024 * 1024) throw new Error('The image is larger than 50 MB')
        bytes = readFileSync(path)
        name ??= basename(path)
      } else {
        if (!name) throw new Error('file_name is needed with data')
        bytes = Buffer.from(data!, 'base64')
      }
      if (isHeic(name)) ({ name, data: bytes } = await heicToJpeg(name, bytes))
      const stored = media.saveImage(name, bytes)
      const img = `<img src="${escapeAttr(stored)}"${width ? ` width="${width}"` : ''} alt="">`
      return text({ file_name: stored, img })
    }
  )

  server.registerTool(
    'update_card',
    {
      description: `${description('update_card')} Front and back take the same HTML as add_cards: formatting, colors, tables, formulas, code and images (see add_cards).`,
      inputSchema: {
        id: z.number().int(),
        front: z.string().min(1).optional(),
        back: z.string().min(1).optional(),
        tags: z.string().optional(),
        deck_id: deckId.optional(),
        variants: variants.optional().describe('Replaces all of the card\'s variants; [] removes them; leave out to keep them')
      },
      annotations: { destructiveHint: true }
    },
    ({ id, front, back, tags, deck_id, variants: given }) => {
      const card = service.getCard(id)
      changing(
        () =>
          service.updateCard(id, {
            deckId: deck_id ?? card.deckId,
            front: front === undefined ? card.front : toEditorHtml(front),
            back: back === undefined ? card.back : toEditorHtml(back),
            tags: tags ?? card.tags,
            variants: given as Variant[] | undefined
          }),
        () => ({ summary: `Changed the card “${shortText(card.front)}” in ${card.deckName}` })
      )
      return text(cardSummary(service.getCard(id)))
    }
  )

  server.registerTool(
    'update_cards',
    {
      description: `${description('update_cards')} Each entry changes one card like update_card; fields left out stay.`,
      // each entry is checked on its own in the handler, so one wrong entry does not refuse the others; the
      // assistant still sees the entry's fields
      inputSchema: { cards: z.array(z.unknown().meta(batchEntryShape)).min(1).max(200) },
      annotations: { destructiveHint: true }
    },
    ({ cards }) => {
      const checked = cards.map((raw) => ({ raw, entry: batchEntry.safeParse(raw) }))
      const invalid = checked.flatMap(({ raw, entry }) => (entry.success ? [] : [{ id: idOf(raw), error: zodMessage(entry.error) }]))
      const valid = checked.flatMap(({ entry }) => (entry.success ? [entry.data] : []))
      const result = changing(
        () =>
          service.updateCards(
            valid.map((c) => ({
              id: c.id,
              front: c.front === undefined ? undefined : toEditorHtml(c.front),
              back: c.back === undefined ? undefined : toEditorHtml(c.back),
              tags: c.tags,
              deckId: c.deck_id,
              variants: c.variants as Variant[] | undefined
            }))
          ),
        (r) => ({
          summary: `Changed ${cardWord(r.updated.length)}${r.failed.length + invalid.length ? `; ${cardWord(r.failed.length + invalid.length)} not` : ''}`,
          ...(r.token !== null && { undoToken: r.token })
        })
      )
      // the ones that failed, with why: fix only those and send them again
      return text({ updated: result.updated.length, failed: [...invalid, ...result.failed], undo_token: result.token })
    }
  )

  server.registerTool(
    'get_card',
    { description: description('get_card'), inputSchema: { id: z.number().int() }, annotations: { readOnlyHint: true } },
    ({ id }) => text(cardSummary(service.getCard(id)))
  )

  server.registerTool(
    'similar_cards',
    {
      description: description('similar_cards'),
      inputSchema: {
        card_id: z.number().int().optional().describe('Compare with this card'),
        text: z.string().optional().describe('Or compare with this text, e.g. a card you are about to add'),
        deck_id: deckId.optional().describe('Search in this deck with its subdecks; leave out for all decks'),
        limit: z.number().int().min(1).max(50).default(10)
      },
      annotations: { readOnlyHint: true }
    },
    ({ card_id, text: given, deck_id, limit }) => {
      if (card_id === undefined && !given?.trim()) throw new Error('Give card_id or text')
      const query = card_id !== undefined ? { cardId: card_id } : { text: given! }
      return text(service.similarCards(query, deck_id ?? null, limit).map((c) => ({ ...cardSummary(c), similarity: c.similarity })))
    }
  )

  server.registerTool(
    'find_duplicates',
    {
      description: description('find_duplicates'),
      inputSchema: {
        deck_id: deckId.optional().describe('A deck with its subdecks; leave out for all decks'),
        min_similarity: z.number().min(0.3).max(1).default(0.8).describe('1 is the same words; 0.8 says almost the same'),
        limit: z.number().int().min(1).max(200).default(50)
      },
      annotations: { readOnlyHint: true }
    },
    async ({ deck_id, min_similarity, limit }) =>
      text(
        (await service.duplicateCards(deck_id ?? null, min_similarity, limit)).map(({ a, b, similarity }) => ({
          similarity,
          cards: [cardSummary(a), cardSummary(b)]
        }))
      )
  )

  server.registerTool(
    'tag_cards',
    {
      description: description('tag_cards'),
      inputSchema: {
        ids,
        add: z.array(z.string().min(1)).default([]).describe('Tags to add; a card keeps its others'),
        remove: z.array(z.string().min(1)).default([]).describe('Tags to remove')
      },
      annotations: { destructiveHint: false }
    },
    ({ ids: cardIds, add, remove }) => {
      if (!add.length && !remove.length) throw new Error('Give tags to add or remove')
      const result = changing(
        () => service.tagCards(cardIds, add, remove),
        (r) => ({
          summary: `Changed the tags of ${cardWord(r.changed)}`,
          ...(r.token !== null && { undoToken: r.token })
        })
      )
      return text({ changed: result.changed, undo_token: result.token })
    }
  )

  server.registerTool(
    'problem_cards',
    {
      description: description('problem_cards'),
      inputSchema: { deck_id: deckId.optional().describe('A deck with its subdecks; leave out for all decks'), limit: z.number().int().min(1).max(200).default(20) },
      annotations: { readOnlyHint: true }
    },
    ({ deck_id, limit }) => text(service.problemCards(deck_id ?? null, limit).map(cardSummary))
  )

  server.registerTool(
    'card_history',
    { description: description('card_history'), inputSchema: { id: z.number().int() }, annotations: { readOnlyHint: true } },
    ({ id }) =>
      text({
        card: cardSummary(service.getCard(id)),
        answers: service.cardHistory(id).map(({ rating, at }) => ({ rating: ['again', 'hard', 'good', 'easy'][rating - 1], at: new Date(at).toISOString() }))
      })
  )

  server.registerTool(
    'suspend_cards',
    { description: description('suspend_cards'), inputSchema: { ids, suspended: z.boolean().default(true) }, annotations: { destructiveHint: false } },
    ({ ids: cardIds, suspended }) =>
      text({
        undo_token: changing(
          () => service.setSuspended(cardIds, suspended),
          (undoToken) => ({ summary: `${suspended ? 'Suspended' : 'Unsuspended'} ${cardWord(cardIds.length)}`, undoToken })
        )
      })
  )

  server.registerTool(
    'bookmark_cards',
    { description: description('bookmark_cards'), inputSchema: { ids, bookmarked: z.boolean().default(true) }, annotations: { destructiveHint: false } },
    ({ ids: cardIds, bookmarked }) =>
      text({
        undo_token: changing(
          () => service.setBookmarked(cardIds, bookmarked),
          (undoToken) => ({ summary: `${bookmarked ? 'Bookmarked' : 'Removed the bookmark from'} ${cardWord(cardIds.length)}`, undoToken })
        )
      })
  )

  server.registerTool(
    'move_cards',
    { description: description('move_cards'), inputSchema: { ids, deck_id: deckId }, annotations: { destructiveHint: false } },
    ({ ids: cardIds, deck_id }) => {
      const target = deckById(deck_id)
      const undoToken = changing(
        () => service.moveCards(cardIds, deck_id),
        (token) => ({ summary: `Moved ${cardWord(cardIds.length)} to ${target.path}`, undoToken: token })
      )
      return text({ moved: cardIds.length, to: target.path, undo_token: undoToken })
    }
  )

  server.registerTool(
    'delete_cards',
    { description: description('delete_cards'), inputSchema: { ids }, annotations: { destructiveHint: true } },
    ({ ids: cardIds }) =>
      text({
        deleted: cardIds.length,
        undo_token: changing(
          () => service.deleteCards(cardIds),
          (undoToken) => ({ summary: `Deleted ${cardWord(cardIds.length)}`, undoToken })
        )
      })
  )

  server.registerTool(
    'undo_change',
    { description: description('undo_change'), inputSchema: { token: z.number().int() }, annotations: { destructiveHint: true } },
    ({ token }) => {
      const { relocated } = changing(
        () => service.undoChange(token),
        () => ({ summary: 'Undid an earlier change' })
      )
      return text(
        relocated
          ? `Undone, except that ${relocated} card${relocated === 1 ? '' : 's'} could not go back to a deck that was deleted meanwhile; they are in a deck that exists.`
          : 'Undone.'
      )
    }
  )

  server.registerTool(
    'get_stats',
    {
      description: description('get_stats'),
      inputSchema: { deck_id: deckId.optional().describe('Leave out for all decks') },
      annotations: { readOnlyHint: true }
    },
    ({ deck_id }) => {
      const { history: _history, forecast, ...stats } = service.stats(deck_id ?? null)
      const { days: _days, ...heatmap } = service.heatmap(deck_id ?? null)
      return text({ ...stats, reviews_next_7_days: forecast.slice(0, 7), ...heatmap })
    }
  )

  server.registerTool(
    'study_next',
    { description: description('study_next'), inputSchema: { deck_id: deckId }, annotations: { readOnlyHint: true } },
    ({ deck_id }) => {
      const session = service.study(deck_id)
      if (!session.item) return text({ done: true, left_today: session.counts, next_learning_card_at: session.nextLearningAt })
      const [again, hard, good, easy] = session.item.intervals
      return text({
        card_id: session.item.card.id,
        front: session.item.card.front,
        back: session.item.card.back,
        queue: session.item.queue,
        // how the app would show it now; ask it that way when quizzing
        shown_as: session.item.presentation,
        next_interval_if: { again, hard, good, easy },
        left_today: session.counts
      })
    }
  )

  server.registerTool(
    'answer_card',
    {
      description: description('answer_card'),
      inputSchema: { card_id: z.number().int(), rating: z.number().int().min(1).max(4) },
      annotations: { destructiveHint: false }
    },
    ({ card_id, rating }) => {
      const { leech } = changing(
        () => service.answer(card_id, rating as Rating),
        () => ({ summary: `Rated a card ${['Again', 'Hard', 'Good', 'Easy'][rating - 1]}` })
      )
      return text(leech ? 'Answered. The card is now a leech (forgotten again and again) and was tagged "leech".' : 'Answered.')
    }
  )
}

/** Same length and content, without leaking where it differs. */
function tokenMatches(request: IncomingMessage, token: string): boolean {
  const sent = Buffer.from((request.headers.authorization ?? '').replace(/^Bearer\s+/i, ''))
  const expected = Buffer.from(token)
  return token.length > 0 && sent.length === expected.length && timingSafeEqual(sent, expected)
}

type Admit = (request: IncomingMessage) => ((calls: Set<Promise<unknown>>) => McpServer) | null

/** The tool calls each server is still running. */
const callsOf = new WeakMap<Server, Set<Promise<unknown>>>()

/** An HTTP server for an MCP server on 127.0.0.1, one fresh MCP server per request (the transport runs stateless). */
function listenMcp(port: number, admit: Admit): Promise<{ http: Server; port: number } | { error: string }> {
  let actual = port
  const calls = new Set<Promise<unknown>>()
  // catches its own errors, so its promise never rejects
  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (!req.url?.startsWith(PATH)) return void res.writeHead(404).end()
    const build = admit(req)
    if (!build) return void res.writeHead(401, { 'WWW-Authenticate': 'Bearer' }).end('Missing or wrong token')
    try {
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
        // refuses requests from web pages that pretend to be localhost (DNS rebinding)
        enableDnsRebindingProtection: true,
        allowedHosts: [`127.0.0.1:${actual}`, `localhost:${actual}`]
      })
      const mcp = build(calls)
      res.on('close', () => {
        void transport.close()
        void mcp.close()
      })
      await mcp.connect(transport)
      await transport.handleRequest(req, res)
    } catch (e) {
      console.error('MCP request failed', e)
      if (!res.headersSent) res.writeHead(500).end()
    }
  }
  const http = createServer((req, res) => void handle(req, res))
  callsOf.set(http, calls)
  return new Promise((resolve) => {
    http.once('error', (e: NodeJS.ErrnoException) => resolve({ error: e.code === 'EADDRINUSE' ? `Port ${port} is in use by another program` : e.message }))
    http.listen(port, '127.0.0.1', () => {
      actual = (http.address() as AddressInfo).port
      resolve({ http, port: actual })
    })
  })
}

async function closeMcp(server: Server): Promise<void> {
  // also drop open keep-alive connections, so clients reconnect to whatever runs on the port next
  const closed = new Promise((resolve) => server.close(resolve))
  server.closeAllConnections()
  await closed
  // a tool call still running would reach the database after quitting has closed it
  await Promise.allSettled([...(callsOf.get(server) ?? new Set<Promise<unknown>>())])
}

/** Starts, stops and reconfigures the MCP server; the configuration is kept in the settings table. */
export class McpController {
  private server: Server | null = null
  // a second stop, quitting while the settings restart the server, waits for the same tool calls (#203)
  private stopping: Promise<void> = Promise.resolve()
  private error: string | null = null

  constructor(
    private readonly service: Service,
    private readonly media: MediaStore,
    private readonly onChange: (change: ExternalChange) => void,
    private readonly plugins: PluginTools = NO_PLUGIN_TOOLS,
    private readonly notes?: NotesAccess,
    private readonly data?: DataAccess
  ) {}

  config(): McpConfig {
    const stored = this.service.settings()[MCP_SETTING] as Partial<McpConfig> | undefined
    return { ...DEFAULT_MCP, ...stored }
  }

  status(): McpStatus {
    const c = this.config()
    return { ...c, running: this.server !== null, url: `http://127.0.0.1:${c.port}${PATH}`, error: this.error }
  }

  /** Applies and stores a change (switching on creates a token if there is none), then restarts. */
  async configure(change: Partial<McpConfig>): Promise<McpStatus> {
    const next = { ...this.config(), ...change }
    if (!Number.isInteger(next.port) || next.port < 1024 || next.port > 65535) throw new Error('Choose a port from 1024 to 65535')
    if (next.enabled && !next.token) next.token = newToken()
    this.service.setSetting(MCP_SETTING, next)
    await this.stop()
    if (next.enabled) await this.start()
    return this.status()
  }

  async start(): Promise<void> {
    const { port, token } = this.config()
    this.error = null
    const started = await listenMcp(port, (request) => (tokenMatches(request, token) ? (calls) => buildServer(calls, this.service, this.media, this.onChange, this.plugins, true, this.notes, this.data) : null))
    if ('error' in started) this.error = started.error
    else this.server = started.http
  }

  async stop(): Promise<void> {
    const server = this.server
    this.server = null
    if (server) this.stopping = closeMcp(server)
    await this.stopping
  }
}

/**
 * A second MCP server for plug-ins that let an AI use BrainSpace (the study assistant): on a free port with a token
 * of its own, started when a plug-in first asks for it and independent of the user's switch for the external one. It
 * leaves out add_image, which reads files and the web.
 */
export class InternalMcp {
  private started: Promise<string | null> | null = null
  private readonly tokens = new Map<string, string>()
  private server: Server | null = null
  // a second stop, quitting while the settings restart the server, waits for the same tool calls (#203)
  private stopping: Promise<void> = Promise.resolve()

  constructor(
    private readonly service: Service,
    private readonly media: MediaStore,
    private readonly onChange: (change: ExternalChange) => void,
    private readonly plugins: PluginTools = NO_PLUGIN_TOOLS,
    private readonly notes?: NotesAccess,
    private readonly data?: DataAccess,
    private readonly questions: PluginQuestions = new PluginQuestions(() => false)
  ) {}

  async endpoint(pluginId: string): Promise<McpEndpoint | null> {
    let token = this.tokens.get(pluginId)
    if (token === undefined) {
      token = newToken()
      this.tokens.set(pluginId, token)
    }
    this.started ??= this.start()
    const url = await this.started
    return url ? { url, token } : null
  }

  revoke(pluginId: string): void {
    this.tokens.delete(pluginId)
    this.questions.denyPlugin(pluginId)
  }

  private callerOf(request: IncomingMessage): { pluginId: string; token: string } | null {
    const caller = [...this.tokens].find(([, token]) => tokenMatches(request, token))
    return caller ? { pluginId: caller[0], token: caller[1] } : null
  }

  private async confirm({ pluginId, token }: { pluginId: string; token: string }, { wants, text, action }: ToolQuestion, signal: AbortSignal): Promise<boolean> {
    if (this.tokens.get(pluginId) !== token) return false
    const name = this.data?.plugins.list().find((plugin) => plugin.id === pluginId)?.name ?? pluginId
    return this.questions.ask(pluginId, { title: `${shortened(name)} wants to ${wants}`, text, action }, signal)
  }

  private async start(): Promise<string | null> {
    const started = await listenMcp(0, (request) => {
      const caller = this.callerOf(request)
      if (!caller) return null
      const confirm: Confirm = (question, signal) => this.confirm(caller, question, signal)
      return (calls) => buildServer(calls, this.service, this.media, this.onChange, this.plugins, false, this.notes, this.data, confirm)
    })
    if ('error' in started) {
      console.error('The internal MCP server did not start:', started.error)
      this.started = null
      return null
    }
    this.server = started.http
    return `http://127.0.0.1:${started.port}${PATH}`
  }

  async stop(): Promise<void> {
    const server = this.server
    this.server = null
    this.started = null
    this.tokens.clear()
    this.questions.denyAll()
    if (server) this.stopping = closeMcp(server)
    await this.stopping
  }
}
