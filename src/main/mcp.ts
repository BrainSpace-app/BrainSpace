import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import { z } from 'zod'
import type { CardRecord, DeckInfo } from '../shared/api'
import { MCP_TOOLS, type McpConfig, type McpStatus, type McpToolName } from '../shared/mcpTools'
import type { Rating } from '../shared/scheduler'
import type { Service } from './service'

// An MCP server (https://modelcontextprotocol.io) for AI assistants such as Claude: they can read and
// add cards, look things up, and quiz the user. It listens on 127.0.0.1 only, while the app runs and the
// user has switched it on in Settings, and every request needs the token shown there.

export const DEFAULT_MCP: McpConfig = { enabled: false, port: 3917, token: '' }
const SETTING = 'mcp'
const PATH = '/mcp'

export const newToken = (): string => randomBytes(24).toString('base64url')

const description = (name: McpToolName): string => MCP_TOOLS.find((t) => t.name === name)!.description
const text = (value: unknown) => ({
  content: [{ type: 'text' as const, text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }]
})

const deckSummary = (d: DeckInfo) => ({
  id: d.id,
  path: d.path,
  cards: d.total,
  due_today: d.counts,
  learned_percent: d.total ? Math.round(((d.progress.young + d.progress.mature) / d.total) * 100) : 0
})

const cardSummary = (c: CardRecord) => ({
  id: c.id,
  deck: c.deckName,
  front: c.front,
  back: c.back,
  tags: c.tags,
  status: c.suspended ? 'suspended' : c.kind,
  due: c.kind === 'new' || c.suspended ? null : new Date(c.due).toISOString(),
  reviews: c.reps,
  lapses: c.lapses
})

const HTML_HINT =
  'Plain text or simple HTML (<b>, <i>, <u>, <ul>/<li>, <br>). Formulas as \\( inline \\) or \\[ display \\]; ' +
  'code as <pre data-language="python"><code>…</code></pre>.'

/** The tools, on a fresh server per request (the HTTP transport runs stateless). */
function buildServer(service: Service, changed: () => void): McpServer {
  const server = new McpServer({ name: 'brainspace', version: '1.0.0' })
  const deckId = z.number().int().describe('A deck id, from list_decks')
  const ids = z.array(z.number().int()).min(1).max(1000).describe('Card ids, from search_cards')
  // each change is shown in the app right away
  const changing = <T>(fn: () => T): T => {
    const result = fn()
    changed()
    return result
  }

  server.registerTool('list_decks', { description: description('list_decks'), annotations: { readOnlyHint: true } }, () =>
    text(service.decks().map(deckSummary))
  )

  server.registerTool(
    'create_deck',
    {
      description: description('create_deck'),
      inputSchema: { name: z.string().min(1).describe('Name, or a path like "Parent::Child"'), parent_id: deckId.optional() }
    },
    ({ name, parent_id }) => text(deckSummary(changing(() => service.createDeck(name, parent_id ?? null))))
  )

  server.registerTool(
    'delete_deck',
    { description: description('delete_deck'), inputSchema: { deck_id: deckId }, annotations: { destructiveHint: true } },
    ({ deck_id }) => {
      const deck = service.decks().find((d) => d.id === deck_id)
      if (!deck) throw new Error(`There is no deck ${deck_id}`)
      const token = changing(() => service.deleteDeck(deck_id))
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
        query: z.string().default('').describe('Text in the front, back or tags; empty for all'),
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
      description: `${description('add_cards')} ${HTML_HINT}`,
      inputSchema: {
        deck: z.string().min(1).describe('Deck path like "Semester 1::Math"; missing levels are created'),
        cards: z
          .array(z.object({ front: z.string().min(1), back: z.string().min(1), tags: z.string().optional().describe('Space-separated') }))
          .min(1)
          .max(500)
      }
    },
    ({ deck, cards }) => text(changing(() => service.addCards(deck, cards)))
  )

  server.registerTool(
    'update_card',
    {
      description: `${description('update_card')} ${HTML_HINT}`,
      inputSchema: {
        id: z.number().int(),
        front: z.string().min(1).optional(),
        back: z.string().min(1).optional(),
        tags: z.string().optional(),
        deck_id: deckId.optional()
      }
    },
    ({ id, front, back, tags, deck_id }) => {
      const card = service.getCard(id)
      changing(() =>
        service.updateCard(id, {
          deckId: deck_id ?? card.deckId,
          front: front ?? card.front,
          back: back ?? card.back,
          tags: tags ?? card.tags
        })
      )
      return text(cardSummary(service.getCard(id)))
    }
  )

  server.registerTool(
    'suspend_cards',
    { description: description('suspend_cards'), inputSchema: { ids, suspended: z.boolean().default(true) } },
    ({ ids: cardIds, suspended }) => text({ undo_token: changing(() => service.setSuspended(cardIds, suspended)) })
  )

  server.registerTool(
    'delete_cards',
    { description: description('delete_cards'), inputSchema: { ids }, annotations: { destructiveHint: true } },
    ({ ids: cardIds }) => text({ deleted: cardIds.length, undo_token: changing(() => service.deleteCards(cardIds)) })
  )

  server.registerTool(
    'undo_change',
    { description: description('undo_change'), inputSchema: { token: z.number().int() } },
    ({ token }) => {
      changing(() => service.undoChange(token))
      return text('Undone.')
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
      return text({ ...stats, due_next_7_days: forecast.slice(0, 7), ...heatmap })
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
        next_interval_if: { again, hard, good, easy },
        left_today: session.counts
      })
    }
  )

  server.registerTool(
    'answer_card',
    {
      description: description('answer_card'),
      inputSchema: { card_id: z.number().int(), rating: z.number().int().min(1).max(4) }
    },
    ({ card_id, rating }) => {
      const { leech } = changing(() => service.answer(card_id, rating as Rating))
      return text(leech ? 'Answered. The card is now a leech (forgotten again and again) and was tagged "leech".' : 'Answered.')
    }
  )

  return server
}

/** Same length and content, without leaking where it differs. */
function tokenMatches(request: IncomingMessage, token: string): boolean {
  const sent = Buffer.from((request.headers.authorization ?? '').replace(/^Bearer\s+/i, ''))
  const expected = Buffer.from(token)
  return token.length > 0 && sent.length === expected.length && timingSafeEqual(sent, expected)
}

/** Starts, stops and reconfigures the MCP server; the configuration is kept in the settings table. */
export class McpController {
  private server: Server | null = null
  private error: string | null = null

  constructor(
    private readonly service: Service,
    private readonly onChange: () => void
  ) {}

  config(): McpConfig {
    const stored = this.service.settings()[SETTING] as Partial<McpConfig> | undefined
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
    this.service.setSetting(SETTING, next)
    await this.stop()
    if (next.enabled) await this.start()
    return this.status()
  }

  async start(): Promise<void> {
    const { port, token } = this.config()
    this.error = null
    const http = createServer(async (req, res) => {
      if (!req.url?.startsWith(PATH)) return void res.writeHead(404).end()
      if (!tokenMatches(req, token)) return void res.writeHead(401, { 'WWW-Authenticate': 'Bearer' }).end('Missing or wrong token')
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
        // refuses requests from web pages that pretend to be localhost (DNS rebinding)
        enableDnsRebindingProtection: true,
        allowedHosts: [`127.0.0.1:${port}`, `localhost:${port}`]
      })
      const mcp = buildServer(this.service, this.onChange)
      res.on('close', () => {
        void transport.close()
        void mcp.close()
      })
      try {
        await mcp.connect(transport)
        await transport.handleRequest(req, res)
      } catch (e) {
        console.error('MCP request failed', e)
        if (!res.headersSent) res.writeHead(500).end()
      }
    })
    await new Promise<void>((resolve) => {
      http.once('error', (e: NodeJS.ErrnoException) => {
        this.error = e.code === 'EADDRINUSE' ? `Port ${port} is in use by another program` : e.message
        resolve()
      })
      http.listen(port, '127.0.0.1', () => {
        this.server = http
        resolve()
      })
    })
  }

  async stop(): Promise<void> {
    const server = this.server
    this.server = null
    if (!server) return
    // also drop open keep-alive connections, so clients reconnect to whatever runs on the port next
    const closed = new Promise((resolve) => server.close(resolve))
    server.closeAllConnections()
    await closed
  }
}
